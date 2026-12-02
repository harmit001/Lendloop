import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { automationKind, daysBetween, todayUtc } from "./lib/validators";

/** A claim older than this is considered abandoned and may be re-claimed. */
const CLAIM_TTL_MS = 10 * 60_000;
const KEY_RE = /^(notify:[0-9a-f-]{36}|overdue:[a-z0-9]{10,64}:\d{4}-\d{2}-\d{2})$/;

/**
 * Overdue loans for today's reminder run, excluding loans already reminded
 * today. Returns only the fields the reminder needs.
 */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_endDate", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(500);

    const items = [];
    for (const loan of loans) {
      const reminderKey = `overdue:${loan._id}:${today}`;
      const existing = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", reminderKey))
        .unique();
      if (existing?.status === "sent") continue;

      const [borrower, owner] = await Promise.all([
        ctx.db.get(loan.borrowerId),
        ctx.db.get(loan.ownerId),
      ]);
      if (!borrower?.email) continue;
      items.push({
        loanId: loan._id,
        reminderKey,
        toolName: loan.toolName,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: { name: borrower.name, email: borrower.email },
        lenderName: owner?.name ?? "your neighbor",
      });
    }
    return { runDate: today, count: items.length, items };
  },
});

/**
 * Step 1 of claim -> act -> complete. Atomic (Convex mutations are
 * serializable), so two concurrent runs can never both get proceed=true.
 */
export const claim = internalMutation({
  args: { idempotencyKey: v.string(), loanId: v.string(), kind: automationKind },
  handler: async (ctx, { idempotencyKey, loanId, kind }) => {
    if (!KEY_RE.test(idempotencyKey)) return { proceed: false, reason: "invalid key" };
    const expectedPrefix = kind === "overdue_reminder" ? "overdue:" : "notify:";
    if (!idempotencyKey.startsWith(expectedPrefix)) {
      return { proceed: false, reason: "key/kind mismatch" };
    }
    const id = ctx.db.normalizeId("loans", loanId);
    if (!id || !(await ctx.db.get(id))) return { proceed: false, reason: "unknown loan" };

    const now = Date.now();
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();

    if (!existing) {
      await ctx.db.insert("automationEvents", {
        idempotencyKey,
        loanId: id,
        kind,
        status: "pending",
        attempts: 1,
        claimedAt: now,
      });
      return { proceed: true };
    }
    if (existing.status === "sent") return { proceed: false, reason: "already sent" };
    if (existing.status === "pending" && now - existing.claimedAt < CLAIM_TTL_MS) {
      return { proceed: false, reason: "in progress" };
    }
    // failed, or a stale pending claim: allow a retry
    await ctx.db.patch(existing._id, {
      status: "pending",
      attempts: existing.attempts + 1,
      claimedAt: now,
    });
    return { proceed: true };
  },
});

/** Step 3: record the outcome. Idempotent — repeating it is a no-op. */
export const complete = internalMutation({
  args: {
    idempotencyKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { idempotencyKey, status, detail }) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (!existing) return { ok: false, reason: "not claimed" };
    if (existing.status === "sent") return { ok: true, duplicate: true };
    await ctx.db.patch(existing._id, {
      status,
      completedAt: Date.now(),
      detail: detail?.slice(0, 200),
    });
    return { ok: true, duplicate: false };
  },
});
