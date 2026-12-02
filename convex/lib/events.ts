import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LoanEventType } from "./validators";

/**
 * Transactional outbox: the delivery row is written in the SAME mutation as
 * the loan state change, so an event can never be lost or emitted for a
 * change that rolled back. Delivery happens asynchronously in an action.
 */
export async function enqueueLoanEvent(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  eventType: LoanEventType,
  recipient: "owner" | "borrower",
) {
  const eventId = crypto.randomUUID();
  const deliveryId = await ctx.db.insert("webhookDeliveries", {
    eventId,
    eventType,
    loanId,
    recipient,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.webhooks.deliver, { deliveryId });
  return eventId;
}
