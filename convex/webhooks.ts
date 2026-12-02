import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, signPayload } from "./lib/signing";

/** Retry schedule for Convex -> n8n deliveries (ms). After the last one: failed. */
const BACKOFF_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000];
const MAX_ATTEMPTS = BACKOFF_MS.length + 1;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Builds the data-minimized payload: only what the notification needs.
 * Exactly one email (the recipient's) leaves the system; the other party
 * is referenced by display name only. No descriptions, no internal user ids.
 */
export const buildPayload = internalQuery({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const delivery = await ctx.db.get(deliveryId);
    if (!delivery || delivery.status !== "pending") return null;
    const loan = await ctx.db.get(delivery.loanId);
    if (!loan) return null;

    const recipientId = delivery.recipient === "owner" ? loan.ownerId : loan.borrowerId;
    const counterpartId = delivery.recipient === "owner" ? loan.borrowerId : loan.ownerId;
    const [recipient, counterpart] = await Promise.all([
      ctx.db.get(recipientId),
      ctx.db.get(counterpartId),
    ]);
    if (!recipient) return null;

    return {
      eventId: delivery.eventId,
      eventType: delivery.eventType,
      occurredAt: new Date(delivery._creationTime).toISOString(),
      loan: {
        id: loan._id,
        toolName: loan.toolName,
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
      },
      recipient: {
        role: delivery.recipient,
        name: recipient.name,
        email: recipient.email ?? null,
      },
      counterpartName: counterpart?.name ?? "A neighbor",
    };
  },
});

export const deliver = internalAction({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const payload = await ctx.runQuery(internal.webhooks.buildPayload, { deliveryId });
    if (!payload) return; // already delivered, or loan/user gone

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.LENDLOOP_TO_N8N_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.webhooks.recordFailure, {
        deliveryId,
        error: "N8N_REQUEST_WEBHOOK_URL / LENDLOOP_TO_N8N_SECRET not configured",
      });
      return;
    }

    const rawBody = JSON.stringify(payload);
    const { timestamp, signature } = await signPayload(secret, rawBody);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signature,
          // n8n can de-duplicate on this if Convex retries after a lost response.
          "Idempotency-Key": payload.eventId,
        },
        body: rawBody,
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        await ctx.runMutation(internal.webhooks.markDelivered, { deliveryId });
      } else {
        const text = (await res.text()).slice(0, 200);
        await ctx.runMutation(internal.webhooks.recordFailure, {
          deliveryId,
          error: `HTTP ${res.status}: ${text}`,
        });
      }
    } catch (err) {
      clearTimeout(timer);
      await ctx.runMutation(internal.webhooks.recordFailure, {
        deliveryId,
        error: err instanceof Error ? err.message.slice(0, 200) : "network error",
      });
    }
  },
});

export const markDelivered = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const d = await ctx.db.get(deliveryId);
    if (!d || d.status !== "pending") return;
    await ctx.db.patch(deliveryId, {
      status: "delivered",
      attempts: d.attempts + 1,
      deliveredAt: Date.now(),
      lastError: undefined,
    });
  },
});

export const recordFailure = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries"), error: v.string() },
  handler: async (ctx, { deliveryId, error }) => {
    const d = await ctx.db.get(deliveryId);
    if (!d || d.status !== "pending") return;
    const attempts = d.attempts + 1;
    if (attempts >= MAX_ATTEMPTS) {
      // Visible in the admin "Failed deliveries" panel; never silent.
      await ctx.db.patch(deliveryId, { status: "failed", attempts, lastError: error });
      console.error(`webhook delivery ${d.eventId} failed permanently: ${error}`);
      return;
    }
    await ctx.db.patch(deliveryId, { attempts, lastError: error });
    await ctx.scheduler.runAfter(BACKOFF_MS[attempts - 1], internal.webhooks.deliver, {
      deliveryId,
    });
  },
});
