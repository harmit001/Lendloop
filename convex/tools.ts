import { ConvexError, v } from "convex/values";
import { mutation, query, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { canManageTool, getCurrentUser, requireUser } from "./lib/auth";
import { enqueueLoanEvent } from "./lib/events";
import { LIMITS, cleanText, todayUtc, toolCategory, toolCondition } from "./lib/validators";

type Availability = "available" | "on_loan";

async function availabilityOf(ctx: QueryCtx, toolId: Id<"tools">, today: string) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  const active = approved.find((l) => l.startDate <= today);
  const upcoming = approved
    .filter((l) => l.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .map((l) => ({ startDate: l.startDate, endDate: l.endDate }));
  return {
    availability: (active ? "on_loan" : "available") as Availability,
    dueBack: active?.endDate,
    upcoming,
  };
}

/**
 * PUBLIC (no auth). Data-minimized on purpose: name + category only,
 * no ids, owners, descriptions or dates.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const tools = await ctx.db.query("tools").order("desc").take(200);
    const out: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const t of tools) {
      const { availability } = await availabilityOf(ctx, t._id, today);
      if (availability === "available") out.push({ name: t.name, category: t.category });
    }
    return out;
  },
});

/** Signed-in board: all tools with availability, optional category filter. */
export const listAll = query({
  args: { category: v.optional(toolCategory) },
  handler: async (ctx, { category }) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const today = todayUtc();
    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .order("desc")
          .take(200)
      : await ctx.db.query("tools").order("desc").take(200);

    return Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          // Only the display name is shared with other neighbors — never email.
          ownerName: owner?.name ?? "Unknown",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === me._id,
          ...(await availabilityOf(ctx, t._id, today)),
        };
      }),
    );
  },
});

export const myListings = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return [];
    const today = todayUtc();
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return Promise.all(
      tools.map(async (t) => {
        const pending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "pending"))
          .collect();
        return {
          ...t,
          pendingRequests: pending.length,
          ...(await availabilityOf(ctx, t._id, today)),
        };
      }),
    );
  },
});

const toolInput = {
  name: v.string(),
  category: toolCategory,
  condition: toolCondition,
  description: v.string(),
};

export const create = mutation({
  args: toolInput,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id, // owner is always the caller — never a client argument
      name: cleanText(args.name, LIMITS.nameMax, "Name"),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, LIMITS.descriptionMax, "Description"),
      updatedAt: Date.now(),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolInput },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Listing not found");
    // Editing is owner-only (admins moderate by removing, not rewriting).
    if (tool.ownerId !== me._id) throw new ConvexError("Forbidden: not your listing");
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, LIMITS.nameMax, "Name"),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, LIMITS.descriptionMax, "Description"),
      updatedAt: Date.now(),
    });
  },
});

/**
 * Owner deletes own listing, or admin removes any listing.
 * Open requests are cancelled (and both parties notified via the outbox).
 * Loan history is kept via the toolName snapshot.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Listing not found");
    if (!canManageTool(me, tool)) throw new ConvexError("Forbidden: not your listing");

    const today = todayUtc();
    const approved = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
      .collect();
    const outNow = approved.some((l) => l.startDate <= today);
    if (outNow && me.role !== "admin") {
      throw new ConvexError("This tool is currently on loan. Mark it returned before deleting.");
    }

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .collect();
    const futureApproved = approved.filter((l) => l.startDate > today);
    for (const loan of [...pending, ...futureApproved]) {
      await ctx.db.patch(loan._id, { status: "cancelled", decidedAt: Date.now() });
      await enqueueLoanEvent(ctx, loan._id, "loan.cancelled", "borrower");
    }
    await ctx.db.delete(toolId);
  },
});
