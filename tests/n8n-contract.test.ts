/**
 * Contract tests: run the real Code-node JavaScript from the exported n8n
 * workflows against the Convex signing implementation, in both directions.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { signPayload, verifySignature } from "../convex/lib/signing";

const require = createRequire(import.meta.url);
type Wf = { nodes: { name: string; type: string; parameters: { jsCode?: string } }[] };
const load = (f: string): Wf => JSON.parse(readFileSync(`n8n/workflows/${f}`, "utf8"));
const codeOf = (wf: Wf, name: string) => wf.nodes.find((n) => n.name === name)!.parameters.jsCode!;

function runCode(js: string, env: Record<string, string>, input: unknown, ctx: unknown = {}) {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const fn = new Function("require", "$env", "$input", `return (async function(){${js}\n})`);
  return fn(require, env, input).call(ctx);
}

const notify = load("lendloop-request-notification.json");

describe("Convex -> n8n (request notification webhook)", () => {
  const secret = "lendloop-to-n8n-test";
  const body = JSON.stringify({
    eventId: "11111111-2222-3333-4444-555555555555",
    eventType: "loan.approved",
    occurredAt: "2026-12-02T10:00:00.000Z",
    loan: { id: "jd7abc", toolName: "Ladder", startDate: "2026-12-05", endDate: "2026-12-07", status: "approved" },
    recipient: { role: "borrower", name: "Ben", email: "ben@example.com" },
    counterpartName: "Ana",
  });
  const verify = async (headers: Record<string, string>, raw = body) => {
    const input = { first: () => ({ json: { headers, body: JSON.parse(body) } }) };
    const ctx = { helpers: { getBinaryDataBuffer: async () => Buffer.from(raw) } };
    const [out] = await runCode(codeOf(notify, "Verify signature"), { LENDLOOP_TO_N8N_SECRET: secret }, input, ctx);
    return out.json;
  };

  it("accepts a payload signed by Convex and strips it to needed fields", async () => {
    const { timestamp, signature } = await signPayload(secret, body);
    const out = await verify({ "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature });
    expect(out.valid).toBe(true);
    expect(out.recipientEmail).toBe("ben@example.com");
    expect(out).not.toHaveProperty("headers");
  });

  it("rejects tampered or unsigned payloads", async () => {
    const { timestamp, signature } = await signPayload(secret, body);
    const tampered = await verify({ "x-lendloop-timestamp": timestamp, "x-lendloop-signature": signature }, body.replace("Ladder", "Car"));
    expect(tampered.valid).toBe(false);
    expect((await verify({})).valid).toBe(false);
  });
});

describe("n8n -> Convex (write-backs)", () => {
  it("claim requests signed in n8n verify in Convex", async () => {
    const secret = "n8n-to-lendloop-test";
    const input = { first: () => ({ json: { eventId: "abc", loanId: "jd7abc" } }) };
    const [out] = await runCode(codeOf(notify, "Sign claim"), { N8N_TO_LENDLOOP_SECRET: secret }, input);
    const { body, timestamp, signature } = out.json.signed;
    expect(JSON.parse(body)).toEqual({ idempotencyKey: "notify:abc", loanId: "jd7abc", kind: "request_notification" });
    expect(await verifySignature({ secret, rawBody: body, timestamp, signature })).toEqual({ ok: true });
    expect((await verifySignature({ secret: "wrong", rawBody: body, timestamp, signature })).ok).toBe(false);
  });
});

describe("exported workflows contain no secrets", () => {
  it("only reference secrets via $env / credentials", () => {
    for (const f of ["lendloop-request-notification.json", "lendloop-overdue-reminders.json", "lendloop-error-handler.json"]) {
      const raw = readFileSync(`n8n/workflows/${f}`, "utf8");
      expect(raw).not.toMatch(/"password"\s*:/i);
      expect(raw).not.toMatch(/[0-9a-f]{64}/); // no hex secrets / keys
      expect(raw).toMatch(/\$env\./);
    }
  });
});
