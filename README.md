# Outlook Auto-Responder

A 24/7 service that watches Microsoft 365 inboxes via the Microsoft Graph API and
auto-responds to incoming mail using Claude, behind a safety layer. Built in
Node + TypeScript.

> ⚠️ **Auto-send is on by design in this build** — AI-written replies can go to
> real contacts with no human review. Safety is enforced *by construction*: a
> sender/domain allowlist, a confidence gate (shaky AI replies are held as
> drafts, only high-confidence template matches auto-send), loop/bounce guards, a
> global kill switch, per-thread and per-sender reply caps, and a full audit log.
> **Start with a narrow allowlist and a high confidence threshold.**

## How it works

```
M365 mailbox ──(new mail)──▶ Graph webhook ──▶ this service
                                                  │ guardrails (kill switch, allowlist, loop, caps)
                                                  │ classify → template | AI | skip
                                                  │ decide → auto_send | draft | skip
                                                  │ Graph createReply → send or leave in Drafts
                                                  └ append audit record
```

- **Template match** → deterministic reply, auto-sent (confidence 1).
- **AI reply, confidence ≥ `CONFIDENCE_THRESHOLD`** → auto-sent.
- **AI reply below threshold** → saved to Drafts for a human.
- **Model unsure / guardrail fails / any error** → skipped, and audited.

## Prerequisites (done once, outside the code — needs a Microsoft 365 admin)

1. **Register an app** in Entra ID (Azure portal → App registrations).
2. Add **application** permissions: `Mail.Read`, `Mail.ReadWrite`, `Mail.Send`,
   then **Grant admin consent**.
3. Create a **client secret**.
4. **Scope the app to specific mailboxes** with RBAC for Applications (formerly
   Application Access Policy) so it can only touch the intended mailboxes, not
   the whole tenant.
5. A **public HTTPS URL** for the webhook — a dev tunnel (e.g. `ngrok http 3000`)
   for local testing, a hosted URL (Azure App Service, a small VM, etc.) for
   production, since the service must run continuously.
6. An **Anthropic API key**.

## Configure

```bash
cp .env.example .env
# fill in TENANT_ID, CLIENT_ID, CLIENT_SECRET, WATCHED_MAILBOXES,
# PUBLIC_BASE_URL, CLIENT_STATE_SECRET, ANTHROPIC_API_KEY, ALLOWLIST
npm install
```

Key safety knobs in `.env`:

| Variable | Meaning |
|---|---|
| `DRAFT_ONLY` | **Safest default (`on`).** The bot only ever writes Drafts — never auto-sends. A human reviews and hits Send. Turn `off` only once replies are trusted. |
| `KILL_SWITCH` | `on` = never send or draft anything (still logs). Master off switch. |
| `ALLOWLIST` | Senders/domains the bot may act on. `@domain.com` or `person@domain.com`. Empty = act on nobody. |
| `CONFIDENCE_THRESHOLD` | AI replies at/above this (0–1) auto-send; below → Drafts. |
| `MAX_REPLIES_PER_SENDER_PER_DAY` | Cap per sender per rolling 24h. |
| `MAX_REPLIES_PER_THREAD` | Anti-ping-pong cap within one conversation. |

## Run

```bash
npm run dev            # dev with reload (tsx)
npm run build && npm start   # production

npm run smoke:graph    # Phase 1: read latest inbox message per mailbox (proves auth + scoping)
npm run subs:create    # create/renew a subscription per watched mailbox
npm run subs:list      # list active subscriptions
npm run subs:delete    # delete ALL subscriptions owned by this app
```

The server creates/renews subscriptions automatically on startup and keeps them
alive (mail subscriptions expire ~every 3 days).

## Verify

- `npx tsx src/scripts/verify-offline.ts` — exercises guardrails + templates with
  fake messages (no network). All should PASS.
- `GET /health` — liveness + kill-switch state.
- `GET /status` — active subscriptions, config, and the last 25 audit records.
- **Live loop test:** send a test email *from an allowlisted address* into a
  watched mailbox → watch the log and `/status`; confirm the reply appears in the
  thread (or Drafts) and an audit record is written. Then re-test from a
  non-allowlisted address (expect skip) and with `KILL_SWITCH=on` (expect skip).

## Endpoints

| Route | Purpose |
|---|---|
| `POST /notifications` | Graph webhook (validation handshake + change notifications). |
| `GET /health` | Liveness + kill-switch state. |
| `GET /status` | Subscriptions, config, recent audit activity. |

## Layout

```
src/
  config.ts              env validation (zod)
  logger.ts              structured JSON logging
  types.ts               shared domain types
  dedupe.ts              duplicate-notification guard
  audit.ts               append-only JSONL audit log + reply-cap counters
  guardrails.ts          kill switch, loop/bounce, allowlist, rate caps
  templates.ts           deterministic canned replies
  pipeline.ts            fetch → guard → generate → execute → audit
  server.ts              Express app + webhook + health/status
  graph/
    client.ts            app-only Graph client + message fetch
    subscriptions.ts     create/renew/list subscriptions + mailbox registry
    reply.ts             createReply → set body → send or draft
  reply/
    generate.ts          Claude structured-output reply + send decision
  jobs/
    renew.ts             subscription renewal loop
  scripts/
    smoke-graph.ts       Phase 1 auth smoke test
    subs.ts              subscription CLI
    verify-offline.ts    offline guardrail/template verification
```

## Notes & next steps

- Widen the allowlist and lower the threshold only after reviewing the audit log.
- `data/audit.jsonl` is the source of truth for what was sent — back it up; swap
  the file sink in `audit.ts` for a database when you outgrow a single host.
- The service is stateful only in memory for dedupe; the durable double-send
  backstop is the audit-log-based reply caps.
