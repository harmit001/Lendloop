import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation } from "./_generated/server";
import { requireAdmin } from "./lib/auth";

/** Re-queue a webhook delivery that exhausted its automatic retries. */
export const retryDelivery = mutation({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    await requireAdmin(ctx);
    const d = await ctx.db.get(deliveryId);
    if (!d) throw new ConvexError("Delivery not found");
    if (d.status !== "failed") throw new ConvexError("Only failed deliveries can be retried");
    // Same eventId: n8n's claim step de-duplicates if the first attempt
    // actually reached it before failing.
    await ctx.db.patch(deliveryId, { status: "pending", attempts: 0, lastError: undefined });
    await ctx.scheduler.runAfter(0, internal.webhooks.deliver, { deliveryId });
  },
});
