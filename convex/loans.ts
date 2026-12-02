import { ConvexError, v } from "convex/values";
import { mutation, query, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, requireAdmin, requireUser } from "./lib/auth";
import { enqueueLoanEvent } from "./lib/events";
import {
  LIMITS,
  daysBetween,
  isValidDate,
  loanStatus,
  rangesOverlap,
  todayUtc,
} from "./lib/validators";

// ---------- helpers ----------

async function approvedLoansFor(ctx: QueryCtx, toolId: Id<"tools">) {
  return ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
}

async function activityFor(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return events.map((e) => ({
    kind: e.kind,
    status: e.status,
    at: e.completedAt ?? e.claimedAt,
  }));
}

async function present(ctx: QueryCtx, loan: Doc<"loans">, viewer: Doc<"users">) {
  const [owner, borrower] = await Promise.all([
    ctx.db.get(loan.ownerId),
    ctx.db.get(loan.borrowerId),
  ]);
  const today = todayUtc();
  return {
    _id: loan._id,
    _creationTime: loan._creationTime,
    toolId: loan.toolId,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.endDate < today,
    ownerName: owner?.name ?? "Unknown",
    ownerTrusted: owner?.trustedLender ?? false,
    borrowerName: borrower?.name ?? "Unknown",
    isLender: loan.ownerId === viewer._id,
    isBorrower: loan.borrowerId === viewer._id,
    activity: await activityFor(ctx, loan._id),
  };
}

// ---------- queries ----------

/** Requests I made as a borrower. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .take(100);
    return Promise.all(loans.map((l) => present(ctx, l, me)));
  },
});

/** Requests on tools I own. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .take(100);
    return Promise.all(loans.map((l) => present(ctx, l, me)));
  },
});

/** Admin: every loan, optionally filtered by status. */
export const adminListAll = query({
  args: { status: v.optional(loanStatus) },
  handler: async (ctx, { status }) => {
    const me = await requireAdmin(ctx);
    const loans = status
      ? await ctx.db
          .query("loans")
          .withIndex("by_status_endDate", (q) => q.eq("status", status))
          .order("desc")
          .take(200)
      : await ctx.db.query("loans").order("desc").take(200);
    return Promise.all(loans.map((l) => present(ctx, l, me)));
  },
});

/** Admin: outbound webhook deliveries that exhausted retries. */
export const adminFailedDeliveries = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const rows = await ctx.db
      .query("webhookDeliveries")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(50);
    return rows.map((r) => ({
      _id: r._id,
      eventType: r.eventType,
      loanId: r.loanId,
      attempts: r.attempts,
      lastError: r.lastError,
      at: r._creationTime,
    }));
  },
});

// ---------- mutations ----------

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Listing not found");
    if (tool.ownerId === me._id) throw new ConvexError("You can't borrow your own tool");

    if (!isValidDate(startDate) || !isValidDate(endDate)) {
      throw new ConvexError("Dates must be YYYY-MM-DD");
    }
    const today = todayUtc();
    if (startDate < today) throw new ConvexError("Start date can't be in the past");
    if (endDate < startDate) throw new ConvexError("End date must be on or after start date");
    if (daysBetween(startDate, endDate) + 1 > LIMITS.maxLoanDays) {
      throw new ConvexError(`Loans are limited to ${LIMITS.maxLoanDays} days`);
    }
    if (daysBetween(today, startDate) > LIMITS.maxAdvanceDays) {
      throw new ConvexError(`Requests can be made up to ${LIMITS.maxAdvanceDays} days ahead`);
    }

    const approved = await approvedLoansFor(ctx, toolId);
    if (approved.some((l) => rangesOverlap(startDate, endDate, l.startDate, l.endDate))) {
      throw new ConvexError("The tool is already booked for some of those dates");
    }
    const myPending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .filter((q) => q.eq(q.field("borrowerId"), me._id))
      .first();
    if (myPending) throw new ConvexError("You already have a pending request for this tool");

    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
    });
    await enqueueLoanEvent(ctx, loanId, "loan.requested", "owner");
    return loanId;
  },
});

async function loadAsLender(ctx: QueryCtx, loanId: Id<"loans">, me: Doc<"users">) {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("Request not found");
  // Strictly the tool owner: admins oversee loans but don't act on others' behalf.
  if (loan.ownerId !== me._id) throw new ConvexError("Forbidden: not your tool");
  return loan;
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadAsLender(ctx, loanId, me);
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be approved");
    if (!(await ctx.db.get(loan.toolId))) throw new ConvexError("Listing no longer exists");

    const approved = await approvedLoansFor(ctx, loan.toolId);
    if (approved.some((l) => rangesOverlap(loan.startDate, loan.endDate, l.startDate, l.endDate))) {
      throw new ConvexError("Overlaps an already approved loan");
    }
    await ctx.db.patch(loanId, { status: "approved", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.approved", "borrower");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadAsLender(ctx, loanId, me);
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be declined");
    await ctx.db.patch(loanId, { status: "declined", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.declined", "borrower");
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await loadAsLender(ctx, loanId, me);
    if (loan.status !== "approved") throw new ConvexError("Only active loans can be marked returned");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.returned", "borrower");
  },
});

/** Borrower withdraws their own pending request. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("Request not found");
    if (loan.borrowerId !== me._id) throw new ConvexError("Forbidden: not your request");
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be cancelled");
    await ctx.db.patch(loanId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.cancelled", "owner");
  },
});
