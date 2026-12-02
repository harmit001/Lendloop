import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { ActionCtx, httpAction } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "./lib/signing";

const MAX_BODY_BYTES = 8 * 1024;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/**
 * Wraps an endpoint called by n8n: enforces size limit, verifies the HMAC
 * signature (N8N_TO_LENDLOOP_SECRET) over the raw body before parsing it,
 * and never leaks verification details to the caller.
 */
function signedEndpoint(
  handler: (ctx: ActionCtx, body: Record<string, unknown>) => Promise<Response>,
) {
  return httpAction(async (ctx, req) => {
    const rawBody = await req.text();
    if (rawBody.length > MAX_BODY_BYTES) return json(413, { error: "payload too large" });

    const result = await verifySignature({
      secret: process.env.N8N_TO_LENDLOOP_SECRET,
      rawBody,
      timestamp: req.headers.get(TIMESTAMP_HEADER),
      signature: req.headers.get(SIGNATURE_HEADER),
    });
    if (!result.ok) {
      console.warn(`rejected n8n request: ${result.reason}`);
      return json(401, { error: "unauthorized" });
    }

    let body: unknown;
    try {
      body = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      return json(400, { error: "invalid json" });
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return json(400, { error: "body must be an object" });
    }
    return handler(ctx, body as Record<string, unknown>);
  });
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

const http = httpRouter();

// Daily reminder run: list overdue loans not yet reminded today.
http.route({
  path: "/automation/overdue-loans",
  method: "POST",
  handler: signedEndpoint(async (ctx) => {
    const result = await ctx.runQuery(internal.automation.overdueLoans, {});
    return json(200, result);
  }),
});

// Claim an action before performing it (prevents duplicate sends on retry).
http.route({
  path: "/automation/claim",
  method: "POST",
  handler: signedEndpoint(async (ctx, body) => {
    const idempotencyKey = str(body.idempotencyKey);
    const loanId = str(body.loanId);
    const kind = str(body.kind);
    if (!idempotencyKey || !loanId || (kind !== "overdue_reminder" && kind !== "request_notification")) {
      return json(400, { error: "idempotencyKey, loanId and kind are required" });
    }
    const result = await ctx.runMutation(internal.automation.claim, {
      idempotencyKey,
      loanId,
      kind,
    });
    return json(200, result);
  }),
});

// Write back the outcome of a claimed action (idempotent).
http.route({
  path: "/automation/complete",
  method: "POST",
  handler: signedEndpoint(async (ctx, body) => {
    const idempotencyKey = str(body.idempotencyKey);
    const status = str(body.status);
    if (!idempotencyKey || (status !== "sent" && status !== "failed")) {
      return json(400, { error: "idempotencyKey and status (sent|failed) are required" });
    }
    const result = await ctx.runMutation(internal.automation.complete, {
      idempotencyKey,
      status,
      detail: str(body.detail),
    });
    return json(result.ok ? 200 : 409, result);
  }),
});

export default http;
