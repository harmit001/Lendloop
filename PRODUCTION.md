# What I would change to run LendLoop in production

The take-home keeps the right shape (server-side RBAC, outbox, signed and idempotent automation). These are the changes I'd make before real users rely on it, in priority order.

## 1. Identity and access

- **Clerk production instance** with a custom domain, MFA available to all users and required for admins.
- **Admin roles managed through Clerk Organizations or an admin-only Convex mutation**, not an env-var allowlist. Every role grant or revoke is written to an audit table.
- **Audit log** (`auditEvents` table, append-only) for admin actions: listing removed, trust granted or revoked, delivery retried. It records actor, target, timestamp and reason.
- **Account deletion flow** (Clerk `user.deleted` webhook into Convex): anonymize the user row, cancel open requests, keep loan history with a "Deleted user" placeholder.

## 2. Automation and reliability

- **n8n**: self-hosted behind HTTPS with **Postgres** (not SQLite), **queue mode** with Redis and at least 2 workers, `N8N_ENCRYPTION_KEY` stored in a secrets manager, and the editor behind SSO / IP allowlist. Workflows versioned in git and promoted through n8n source control or CI, never edited live in production.
- **Task runners in external mode** so Code nodes run in an isolated sidecar.
- **Secret rotation**: accept two active signing keys (`kid` in the signature header) so both secrets rotate with zero downtime. Rotate quarterly and on any suspected leak.
- **Dead-letter handling**: route permanently failed deliveries to an alert channel (Slack/PagerDuty), not just the admin page, and add a Convex cron that alerts if any `pending` delivery is older than an hour.
- **Email**: a transactional provider (Postmark / SES / Resend) with SPF, DKIM and DMARC, plus unsubscribe and notification preferences per user. Reminders are capped (e.g. day 1, 3 and 7 overdue) instead of daily forever.
- **Timezones**: store each user's timezone and send reminders in their morning. Due dates become timezone-aware.

## 3. Security hardening

- **Rate limiting** on mutations (e.g. `@convex-dev/rate-limiter`): borrow requests per user per hour, listings per day. The Convex HTTP endpoints are rate-limited and restricted to n8n's egress IPs.
- **Content Security Policy** with nonces, HSTS, and a Clerk-compatible CSP allowlist.
- **Moderation**: report-a-listing flow, profanity/abuse filter on listing text, admin review queue.
- **Dependency and secret scanning in CI** (Dependabot, `npm audit`, gitleaks). Pin the n8n image by digest.
- **Penetration test** focused on authorization (IDOR across loans and listings) before launch.

## 4. Data and privacy

- **Retention policy**: purge loan rows older than N months, and `automationEvents` / `webhookDeliveries` after 90 days. n8n execution data is already pruned at 7 days.
- **Privacy policy and data map** listing exactly what leaves Convex (recipient email and display names to n8n and the email provider), with DPAs for each processor.
- **Backups**: Convex snapshot exports on a schedule, with a tested restore.

## 5. Observability

- **Sentry** on Next.js and Convex (actions and HTTP actions) with PII scrubbing.
- **Datadog / log drain** from Convex and n8n with structured logs (`eventId`, `idempotencyKey`, never emails), so one event can be traced end-to-end through Convex, n8n and the email provider.
- **SLO dashboard**: notification latency (state change → email), delivery success rate, overdue reminder coverage.

## 6. Product and scale

- **Pagination** (`usePaginatedQuery`) instead of `take(200)`. Denormalize availability onto `tools` (updated in loan mutations) so listing pages don't fan out per tool.
- **Neighborhood scoping** (communities / invite codes) so listings are visible only to nearby members, which is also a privacy win.
- **In-app messaging** between lender and borrower, so nobody has to share personal contact details.
- **E2E tests** (Playwright) for the RBAC matrix and a staging n8n that runs the workflow contract tests against a real deployment in CI.
