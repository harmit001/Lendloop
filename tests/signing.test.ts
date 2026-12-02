import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hmacHex, signPayload, timingSafeEqual, verifySignature } from "../convex/lib/signing";

const SECRET = "test-secret-0123456789abcdef";

describe("HMAC signing", () => {
  it("matches Node's crypto (what the n8n Code node uses)", async () => {
    const msg = '1700000000.{"a":1}';
    const node = createHmac("sha256", SECRET).update(msg).digest("hex");
    expect(await hmacHex(SECRET, msg)).toBe(node);
  });

  it("round-trips sign -> verify", async () => {
    const body = JSON.stringify({ eventId: "x", loan: { id: "abc" } });
    const now = Date.now();
    const { timestamp, signature } = await signPayload(SECRET, body, now);
    const res = await verifySignature({ secret: SECRET, rawBody: body, timestamp, signature, nowMs: now });
    expect(res.ok).toBe(true);
  });

  it("rejects a tampered body", async () => {
    const now = Date.now();
    const { timestamp, signature } = await signPayload(SECRET, '{"status":"sent"}', now);
    const res = await verifySignature({ secret: SECRET, rawBody: '{"status":"failed"}', timestamp, signature, nowMs: now });
    expect(res).toEqual({ ok: false, reason: "signature mismatch" });
  });

  it("rejects the wrong secret", async () => {
    const now = Date.now();
    const { timestamp, signature } = await signPayload("other-secret", "{}", now);
    const res = await verifySignature({ secret: SECRET, rawBody: "{}", timestamp, signature, nowMs: now });
    expect(res.ok).toBe(false);
  });

  it("rejects replays outside the 5-minute window", async () => {
    const then = Date.now() - 10 * 60_000;
    const { timestamp, signature } = await signPayload(SECRET, "{}", then);
    const res = await verifySignature({ secret: SECRET, rawBody: "{}", timestamp, signature });
    expect(res).toEqual({ ok: false, reason: "timestamp outside tolerance" });
  });

  it("rejects missing headers and an unconfigured secret", async () => {
    expect((await verifySignature({ secret: SECRET, rawBody: "{}", timestamp: null, signature: null })).ok).toBe(false);
    expect((await verifySignature({ secret: undefined, rawBody: "{}", timestamp: "1", signature: "v1=x" })).ok).toBe(false);
  });

  it("timingSafeEqual compares correctly", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});
