# LendLoop

**Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board. Neighbors list tools, request to borrow them for a date range, approve or decline requests, and get automated notifications and overdue reminders through n8n.

| Layer | Choice |
|---|---|
| Web | Next.js 15 (App Router), TypeScript |
| Auth | Clerk (JWT template `convex`) |
| Data + backend logic | Convex (queries, mutations, scheduled actions, HTTP actions) |
| Automation | n8n 2.x (self-hosted via Docker) + Mailpit as a local SMTP inbox |
| Tests | Vitest (signing, validation, n8n ↔ Convex contract) |

---

## Contents

1. [Features](#features)
2. [Architecture](#architecture)
3. [Local setup](#local-setup)
4. [Environment variables](#environment-variables)
5. [Roles and access control](#roles-and-access-control)
6. [n8n integration](#n8n-integration)
7. [Security and data-minimization decisions](#security-and-data-minimization-decisions)
8. [Testing](#testing)
9. [Project layout](#project-layout)
10. [Running in production](#running-in-production) (full note in [`PRODUCTION.md`](./PRODUCTION.md))

---

## Features

**Public page (`/`)**: tagline, a read-only list of *available* tools (name and category only, from a dedicated public Convex query), and a "Sign in to lend or borrow" button wired to Clerk.

**Signed-in app (`/app`)**

- **All tools**: every listing with availability (Available / On loan · back *date*), upcoming bookings, filterable by category. Request to borrow for a date range.
- **My listings**: create, edit and delete your own tools (name, category, condition, short description).
- **My requests**: track requests you've made, cancel pending ones.
- **Incoming requests**: approve or decline requests on your tools, mark loans returned.
- **Automation activity** on every loan card, e.g. *"Reminder sent 2 days ago"*, *"Notification sent just now"* (bonus requirement).
- **Admin**: all loans (filter by status), remove any listing, mark a lender as **Trusted Lender**, and see/retry webhook deliveries that failed after all retries.

Business rules enforced on the server: no borrowing your own tool, no past start dates, end ≥ start, max 30-day loans, max 90 days ahead, no overlap with an approved loan (checked at request *and* at approval), one pending request per borrower per tool, and a tool can't be deleted by its owner while it's out on loan.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[Next.js App Router UI]
  end
  Clerk[(Clerk)]
  subgraph Convex
    Q[Queries / Mutations<br/>RBAC in every function]
    DB[(tables: users, tools, loans,<br/>webhookDeliveries, automationEvents)]
    OUT[Outbox action<br/>sign + POST + retry]
    HTTP[HTTP actions<br/>/automation/*<br/>verify signature]
  end
  subgraph n8n
    W1[Request notification<br/>Webhook]
    W2[Overdue reminders<br/>Schedule daily]
    WE[Error workflow]
  end
  Mail[(Mailpit / SMTP)]

  UI -- sign in --> Clerk
  UI -- JWT --> Q
  Q --> DB
  Q -- same transaction --> OUT
  OUT -- HMAC-signed POST --> W1
  W1 -- signed claim / complete --> HTTP
  W2 -- signed fetch / claim / complete --> HTTP
  HTTP --> DB
  W1 --> Mail
  W2 --> Mail
  W1 -. on failure .-> WE
  W2 -. on failure .-> WE
  WE --> Mail
```

### Request lifecycle

```
pending ──approve──▶ approved ──mark returned──▶ returned
   │                    (overdue when endDate < today)
   ├──decline──▶ declined
   └──cancel (borrower) / listing removed──▶ cancelled
```

Every transition writes a row to `webhookDeliveries` **in the same mutation** (transactional outbox) and schedules a delivery action. That means an event is never lost if the network is down, and never emitted for a change that rolled back.

### Claim → act → complete

n8n never writes "a reminder was sent" blindly. For each notification or reminder it:

1. **Claims** an idempotency key in Convex (`notify:<eventId>` or `overdue:<loanId>:<YYYY-MM-DD>`). The claim is a Convex mutation, so it is atomic: two concurrent runs or a retried webhook can't both get `proceed: true`.
2. **Acts** (sends the email).
3. **Completes** the key with `sent` or `failed`. Repeating a completion is a no-op.

A `sent` key is never sent again. A `failed` key, or a `pending` claim older than 10 minutes (crashed run), can be re-claimed, so retries pick up where the last run stopped.

---

## Local setup

**Prerequisites:** Node 20+, Docker, a free [Clerk](https://clerk.com) app, and a free [Convex](https://convex.dev) account.

### 1. App + Convex

```bash
npm install
npx convex dev          # creates a dev deployment, writes CONVEX_DEPLOYMENT + NEXT_PUBLIC_CONVEX_URL to .env.local
```

Leave `npx convex dev` running (it pushes functions and regenerates `convex/_generated`).

### 2. Clerk

1. Create a Clerk application and copy the keys into `.env.local`:
   ```
   NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   ```
2. In Clerk → **JWT templates** → **New template** → **Convex** (name must stay `convex`). Add the email claim if it isn't there:
   ```json
   { "email": "{{user.primary_email_address}}", "name": "{{user.full_name}}" }
   ```
3. Copy the template's **Issuer** URL.

### 3. Convex environment (server-side secrets)

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-instance>.clerk.accounts.dev
npx convex env set ADMIN_EMAILS you@example.com
npx convex env set LENDLOOP_TO_N8N_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_TO_LENDLOOP_SECRET "$(openssl rand -hex 32)"
npx convex env set N8N_REQUEST_WEBHOOK_URL https://<public-n8n-url>/webhook/lendloop/loan-events
```

### 4. n8n + Mailpit (Docker)

```bash
cp n8n/.env.example n8n/.env
# Fill in: N8N_ENCRYPTION_KEY, both LENDLOOP secrets (same values as above),
# LENDLOOP_CONVEX_SITE_URL = https://<deployment>.convex.site  (note: .site, not .cloud)

docker compose --profile setup run --rm n8n-import   # imports 3 workflows + Mailpit SMTP credential
docker compose up -d                                # n8n on :5678, Mailpit inbox on :8025
```

Open n8n at <http://localhost:5678>, create the owner account, then **activate** *LendLoop – Request notification* and *LendLoop – Overdue reminders*. Both already point at *LendLoop – Error handler* as their error workflow (Settings → Error workflow).

> **Webhook reachability.** A cloud Convex deployment can't call `localhost`. Pick one:
> - **Tunnel (default):** `docker compose --profile tunnel up -d tunnel`, read the `https://*.trycloudflare.com` URL from `docker compose logs tunnel`, set `N8N_PUBLIC_URL` to it, restart n8n, and use `<url>/webhook/lendloop/loan-events` for `N8N_REQUEST_WEBHOOK_URL`.
> - **n8n Cloud:** import the three JSON files, create an SMTP credential, add the same variables in n8n Cloud, and skip Docker.
> - **Local Convex deployment:** run Convex locally (`npx convex deployment select local`). n8n then reaches Convex at `http://host.docker.internal:3211`, and Convex reaches n8n at `http://localhost:5678`.

### 5. Run

```bash
npm run dev     # http://localhost:3000
```

Sign in with the email listed in `ADMIN_EMAILS` to get the admin role. Use a second browser profile for a second neighbor. Watch the emails arrive at <http://localhost:8025>.

**Trying the overdue flow:** approve a loan, then shorten its `endDate` to a past date in the Convex dashboard (Data → loans), and click **Execute workflow** on *Overdue reminders*. Run it again and nothing is re-sent (already reminded today). The loan card shows *"Reminder sent just now"*.

---

## Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_DEPLOYMENT` | `.env.local` | Written by `npx convex dev` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `.env.local` | Clerk frontend key |
| `CLERK_SECRET_KEY` | `.env.local` | Clerk server key (middleware) |
| `CLERK_JWT_ISSUER_DOMAIN` | Convex env | Lets Convex verify Clerk JWTs |
| `ADMIN_EMAILS` | Convex env | Comma-separated bootstrap admins (promoted on sign-in) |
| `N8N_REQUEST_WEBHOOK_URL` | Convex env | n8n production webhook URL for loan events |
| `LENDLOOP_TO_N8N_SECRET` | Convex env **and** `n8n/.env` | HMAC key for Convex → n8n |
| `N8N_TO_LENDLOOP_SECRET` | Convex env **and** `n8n/.env` | HMAC key for n8n → Convex |
| `LENDLOOP_CONVEX_SITE_URL` | `n8n/.env` | Convex HTTP actions base URL (`*.convex.site`) |
| `LENDLOOP_FROM_EMAIL`, `LENDLOOP_ALERT_EMAIL` | `n8n/.env` | Sender and ops alert address |
| `N8N_ENCRYPTION_KEY` | `n8n/.env` | Encrypts n8n's stored credentials |

`.env.local` and `n8n/.env` are git-ignored. The two directions use **separate** secrets, so a leak on one side can't be used to forge traffic in the other direction.

---

## Roles and access control

Roles live in the Convex `users` table (`admin` | `user`). They are never taken from the client or from editable Clerk metadata. The `users.store` mutation builds the profile from the **verified JWT** (name and email can't be spoofed through arguments) and promotes emails listed in `ADMIN_EMAILS`.

All enforcement happens **inside Convex functions** through `convex/lib/auth.ts` (`requireUser`, `requireAdmin`, `canManageTool`). The Next.js middleware and hidden UI buttons only make the app easier to use. They are not the security boundary.

| Action | user | admin | Enforced in |
|---|---|---|---|
| Create listing (owner = caller, never an argument) | ✓ | ✓ | `tools.create` |
| Edit listing | own only | own only | `tools.update` |
| Delete / remove listing | own only (not while on loan) | **any** | `tools.remove` |
| Request to borrow | not own tools | not own tools | `loans.request` |
| Approve / decline / mark returned | own tools only | own tools only | `loans.approve/decline/markReturned` |
| Cancel request | own pending only | own pending only | `loans.cancel` |
| View all loans, failed deliveries | ✗ | ✓ | `loans.adminListAll`, `loans.adminFailedDeliveries` |
| Mark Trusted Lender | ✗ | ✓ | `users.setTrustedLender` |
| Retry failed webhook | ✗ | ✓ | `admin.retryDelivery` |

Admins moderate (remove listings, view everything, grant trust) but **don't act on other people's loans**. Approvals stay with the lender, which keeps accountability clear.

---

## n8n integration

Exported workflows live in [`n8n/workflows/`](./n8n/workflows):

| File | Trigger | What it does |
|---|---|---|
| `lendloop-request-notification.json` | Webhook `POST /webhook/lendloop/loan-events` | Verify HMAC → claim `notify:<eventId>` → email the one relevant person → write back `sent`/`failed` → respond |
| `lendloop-overdue-reminders.json` | Schedule (daily 09:00 UTC) + manual | Signed fetch of overdue loans → per loan: claim `overdue:<loanId>:<date>` → email borrower → write back |
| `lendloop-error-handler.json` | Error Trigger | PII-free alert (workflow, execution link, failing node, message) to `LENDLOOP_ALERT_EMAIL` + log line |

**Who gets notified**

| Event | Recipient |
|---|---|
| `loan.requested` | lender |
| `loan.approved`, `loan.declined`, `loan.returned` | borrower |
| `loan.cancelled` (borrower withdrew) | lender |
| `loan.cancelled` (listing removed) | borrower |

**Convex HTTP endpoints** (all `POST`, all require a valid `N8N_TO_LENDLOOP_SECRET` signature, 8 KB body limit, `401` with no detail on failure):

| Path | Body | Returns |
|---|---|---|
| `/automation/overdue-loans` | `{}` | `{ runDate, count, items[] }`, only loans not yet reminded today |
| `/automation/claim` | `{ idempotencyKey, loanId, kind }` | `{ proceed, reason? }` |
| `/automation/complete` | `{ idempotencyKey, status: "sent" \| "failed", detail? }` | `{ ok, duplicate }` |

**Signature format (both directions)**

```
X-LendLoop-Timestamp: 1764670000
X-LendLoop-Signature: v1=hex( HMAC_SHA256(secret, "<timestamp>.<raw body>") )
```

Verification uses a constant-time compare and rejects timestamps more than 5 minutes off (replay protection). Convex verifies **before** parsing JSON. n8n verifies against the raw request body (the Webhook node's *Raw Body* option).

**Reliability**

| Failure | Handling |
|---|---|
| n8n down / non-2xx (Convex → n8n) | Convex retries with backoff: 10 s, 1 min, 5 min, 30 min. After 5 attempts the delivery is marked `failed`, logged, and shown in **Admin → Failed automation deliveries** with a *Retry* button. |
| Convex endpoint flaky (n8n → Convex) | Every HTTP Request node retries 3× (3 s apart), with a 10 s timeout. |
| Email send fails | Node retries 3×. Then the error branch writes back `failed` and the run errors. The error workflow alerts ops, the webhook returns 5xx so Convex retries, and the `failed` key can be re-claimed. |
| Duplicate webhook / overlapping cron runs | The atomic claim returns `proceed: false`, so nothing is sent twice. |
| Run crashes after claiming | The claim expires after 10 minutes and the next attempt re-claims it. |

---

## Security and data-minimization decisions

1. **Authorization lives server-side.** Every Convex query and mutation resolves the caller from the verified Clerk JWT and checks ownership or role. Object IDs are never trusted alone: e.g. `approve` re-loads the loan and checks `loan.ownerId === caller`.
2. **No mass assignment.** Mutations accept explicit, validated fields (`v.*` validators plus length limits). `ownerId`, `role` and `borrowerId` always come from the server.
3. **Public endpoint is minimal by design.** `tools.listPublic` returns `{ name, category }` only: no IDs, owners, descriptions or dates.
4. **Neighbors see display names, never emails.** Emails are visible only to admins and to the automation that needs them.
5. **Webhook payloads carry exactly one email**, the recipient's. The other party appears by display name only. No descriptions, Clerk IDs or internal user IDs leave Convex. n8n immediately reduces the payload to the fields the message needs and drops request headers.
6. **Signed in both directions, with separate secrets, a timestamp window and constant-time comparison.** HTTP endpoints return a generic `401` and log the reason server-side only.
7. **Secrets live only in env and credentials.** Convex env vars, `n8n/.env` (git-ignored), and n8n's encrypted credential store (SMTP). The exported workflows read secrets via `$env.*` and reference credentials by ID. A test fails the build if a workflow contains a 64-hex-char key or a password field.
8. **Error messages are safe.** User-facing errors are `ConvexError`s with plain messages. Unexpected errors show a generic message in the UI. The n8n error workflow's alert contains no item data.
9. **Retention.** n8n doesn't save successful executions (they'd contain emails), keeps failed ones for debugging, and prunes everything after 7 days. Loans keep a `toolName` snapshot so history survives listing deletion without keeping the listing.
10. **Web hardening.** `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a restrictive `Permissions-Policy`. `poweredByHeader` is off. Ports in docker-compose are bound to `127.0.0.1`.

---

## Testing

```bash
npm test          # 15 Vitest tests
npm run typecheck
npm run build
```

- `tests/signing.test.ts`: HMAC compatibility with Node's `crypto` (what n8n uses), tamper/wrong-key/replay rejection, constant-time compare.
- `tests/validators.test.ts`: calendar validation, inclusive overlap, input limits.
- `tests/n8n-contract.test.ts`: executes the **actual Code-node JavaScript** from the exported workflows against the Convex signing code in both directions, and checks that the workflows contain no secrets.

---

## Project layout

```
app/                      Next.js App Router
  page.tsx                Public page
  app/                    Signed-in area (middleware-protected)
    page.tsx              All tools (filter + borrow)
    listings/ requests/ incoming/ admin/
components/               LoanCard (actions + automation activity), providers, useStoreUser
convex/
  schema.ts               users, tools, loans, webhookDeliveries (outbox), automationEvents
  lib/auth.ts             requireUser / requireAdmin / canManageTool
  lib/signing.ts          HMAC sign/verify (Web Crypto)
  lib/events.ts           Transactional outbox enqueue
  tools.ts loans.ts users.ts admin.ts
  webhooks.ts             Delivery action + retry/backoff
  automation.ts           overdue query, claim, complete
  http.ts                 Signed HTTP endpoints for n8n
n8n/workflows/            Exported workflow JSON (no secrets)
n8n/credentials/          Mailpit SMTP credential (local only, no secret)
docker-compose.yml        n8n + Mailpit (+ optional import / tunnel profiles)
tests/                    Vitest
```

---

## Running in production

See [`PRODUCTION.md`](./PRODUCTION.md). In short: managed n8n behind HTTPS with Postgres and queue mode, a real transactional email provider, Clerk production instance and roles moved to Clerk Organizations, secret rotation that accepts two keys at once, rate limiting, audit log of admin actions, and monitoring (Sentry/Datadog) on both Convex and n8n.
