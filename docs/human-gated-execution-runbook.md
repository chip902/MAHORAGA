# Human-Gated Execution: Integration Runbook

Branch: `feature/human-gated-execution`

This runbook walks through the full end-to-end flow for the human-gated order execution
feature: one-time setup, requesting a gated trade, confirming the hard gate, simulating
Telegram approval, testing negative paths, and registering the deployed webhook.  Every
command is copy-pasteable with clearly marked placeholders in angle brackets.

---

## 1. One-Time Setup

### 1.1 Create a Telegram bot

1. Open Telegram and message `@BotFather`.
2. Send `/newbot` and follow the prompts.  Copy the bot token shown at the end.
3. Message your new bot (any text works) to create a chat history.
4. Open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser.
   Copy the value at `result[0].message.chat.id` — that is your chat ID.

### 1.2 Generate the webhook secret

```bash
openssl rand -hex 16
```

Copy the output for use as `TELEGRAM_WEBHOOK_SECRET`.

### 1.3 Populate `.dev.vars`

Add or update these keys in `.dev.vars` (never commit this file):

```
TELEGRAM_BOT_TOKEN=<your-bot-token>
TELEGRAM_CHAT_ID=<your-chat-id>
TELEGRAM_WEBHOOK_SECRET=<hex-string-from-1.2>
HUMAN_GATE_MODE=always
HUMAN_APPROVAL_TTL_SECONDS=3600
REVALIDATION_BAND_EQUITY=0.0075
REVALIDATION_BAND_CRYPTO=0.015
STALE_BEHAVIOR=renotify-once
```

Setting `HUMAN_GATE_MODE=always` gates paper trades too, which is what you want for this
test run.  In production, `live-only` gates only live orders and lets paper run autonomously.

### 1.4 Apply the migration

```bash
npm run db:migrate
```

This applies migration `0005_human_gated_execution.sql`, which adds eight columns
(`status`, `requires_human`, `human_approved`, `approved_by`, `decided_at`,
`rationale_json`, `notified_at`, `submitted_order_id`) and a covering index to the
`order_approvals` table.

### 1.5 Start the dev server

```bash
npm run dev
```

The Worker binds at `http://localhost:8787`.  Keep this terminal open for the steps below.

---

## 2. Request a Gated Paper Trade

In a second terminal, launch the execution agent:

```bash
bash agents/execution/poc-trade.sh
```

When the agent prompts for an instruction, ask it to call `orders-request` for a small
paper trade with a rationale, for example:

> Call orders-request for a $20 notional BTC/USD market buy.  Rationale: testing the
> human-gated execution path.

The tool should respond with an `approval_id` (a UUID) and a message indicating the order
is pending human approval.  Telegram should deliver a message to your chat with Approve /
Reject buttons.  Copy the `approval_id` for the checks below.

### SQL check — row is pending

```bash
wrangler d1 execute mahoraga-db --local \
  --command "SELECT id, status, requires_human, notified_at \
             FROM order_approvals \
             WHERE id='<approval_id>';"
```

Expected: `status=pending`, `requires_human=1`, `notified_at` set to an ISO timestamp.

---

## 3. Confirm the Hard Gate

In the same agent session (or a new one with the same `approval_id`), ask the agent to
submit the order:

> Call orders-submit for the order with id <approval_id>.

Expected response from the agent (no Alpaca order is created):

```
This order is human-gated.  Approve it via Telegram; orders-submit cannot execute it.
```

The hard gate in `orders-submit` checks `requires_human` on the approval row and returns
this refusal before touching Alpaca.

---

## 4. Simulate the Telegram Approve Callback

Run this curl command, substituting the three placeholders:

```bash
curl -s -X POST http://localhost:8787/telegram/webhook \
  -H "Content-Type: application/json" \
  -H "X-Telegram-Bot-Api-Secret-Token: <TELEGRAM_WEBHOOK_SECRET>" \
  -d '{"callback_query":{"id":"cq1","data":"<approval_id>:approve","from":{"id":<TELEGRAM_CHAT_ID>}}}'
```

Expected response body: `ok`

### SQL check — row is executed

```bash
wrangler d1 execute mahoraga-db --local \
  --command "SELECT status, human_approved, submitted_order_id \
             FROM order_approvals \
             WHERE id='<approval_id>';"
```

Expected: `status=executed`, `human_approved=1`, `submitted_order_id` set to the Alpaca
order ID.

A follow-up Telegram message should arrive reporting the executed status.  You can also
ask the agent to call `orders-list` to confirm the paper order appears.

---

## 5. Negative Paths

### 5.1 Wrong chat ID

Use a fresh `approval_id` from a new `orders-request` call.  Send the approve callback
with a different `from.id`:

```bash
curl -s -X POST http://localhost:8787/telegram/webhook \
  -H "Content-Type: application/json" \
  -H "X-Telegram-Bot-Api-Secret-Token: <TELEGRAM_WEBHOOK_SECRET>" \
  -d '{"callback_query":{"id":"cq2","data":"<approval_id>:approve","from":{"id":1}}}'
```

Expected: response body `ok` (Telegram gets a graceful reply) but the row status stays
`pending` and no Alpaca order is created.

### 5.2 Bad or missing webhook secret

```bash
curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:8787/telegram/webhook \
  -H "Content-Type: application/json" \
  -H "X-Telegram-Bot-Api-Secret-Token: wrong-secret" \
  -d '{"callback_query":{"id":"cq3","data":"<approval_id>:approve","from":{"id":<TELEGRAM_CHAT_ID>}}}'
```

Expected: HTTP `403`.  Missing the header entirely also returns `403`.

### 5.3 Reject

Use a fresh `approval_id`.  Change the action to `reject`:

```bash
curl -s -X POST http://localhost:8787/telegram/webhook \
  -H "Content-Type: application/json" \
  -H "X-Telegram-Bot-Api-Secret-Token: <TELEGRAM_WEBHOOK_SECRET>" \
  -d '{"callback_query":{"id":"cq4","data":"<approval_id>:reject","from":{"id":<TELEGRAM_CHAT_ID>}}}'
```

Expected: `ok`.  SQL check shows `status=rejected`, `submitted_order_id` is null, no
Alpaca order.

### 5.4 Double-tap on an already-executed approval

Resend the Step 4 curl command a second time using the same `approval_id` that is now in
`status=executed`.  The `canDecide` guard (`state.ts`) returns false for any status other
than `pending`, so the server responds `ok` (idempotent) and notes "already decided" in
the detail field.  No second Alpaca order is submitted.

### 5.5 Admin fallback (when Telegram is unavailable)

Use a fresh `approval_id` from a new `orders-request` call.  The admin endpoint is
authenticated by `KILL_SWITCH_SECRET` via the `X-Admin-Secret` header:

```bash
curl -s -X POST http://localhost:8787/v1/approvals/<approval_id>/decision \
  -H "X-Admin-Secret: <KILL_SWITCH_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"action":"approve"}'
```

Expected: JSON response `{"success":true,"data":{...,"status":"executed"}}`.  SQL check
confirms `status=executed`.  To reject instead, pass `"action":"reject"`.

---

## 6. Deployed Webhook Registration

When the Worker is published to a public URL, register the webhook with Telegram once:

```bash
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -d "url=<worker-url>/telegram/webhook" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

Replace `<worker-url>` with the deployed Worker URL (e.g.
`https://mahoraga.<your-subdomain>.workers.dev`).  Telegram will POST all updates to that
URL and include the secret in the `X-Telegram-Bot-Api-Secret-Token` header, matching the
constant-time comparison in `handleTelegramWebhook`.

For local testing, `setWebhook` is not needed — the curl simulation in Step 4 replaces it.

---

## 7. Going Live

Two additional requirements apply before switching to real-money trading:

1. **Paper-to-live gate** — complete the going-live checklist (separate doc) to flip
   `ALPACA_PAPER=false` and promote the Worker to the live Alpaca endpoint.

2. **TOCTOU hardening** — the validate → submit → consume sequence in
   `src/approvals/execute.ts` is not currently transactional.  A concurrent approve (e.g.
   Telegram button tapped twice simultaneously) is mitigated by `client_order_id =
   approvalId` (Alpaca rejects a duplicate fill) and by `requires_human` being immutable
   after row creation, but the sequence should be wrapped in a D1 transaction before live
   trading.  This is noted in a comment in `executeApprovedOrder` and tracked as a
   follow-up.

3. **`STALE_BEHAVIOR=renotify-once`** is config-plumbed but the re-notify loop is not yet
   implemented.  On a stale approval the server marks status as `stale` and reports it;
   the re-notification on stale can be added without a schema change.

---

## Environment Variable Reference

| Variable | Required | Default | Notes |
|---|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Yes (for notify) | — | From BotFather |
| `TELEGRAM_CHAT_ID` | Yes (for notify) | — | From getUpdates |
| `TELEGRAM_WEBHOOK_SECRET` | Yes | — | `openssl rand -hex 16` |
| `HUMAN_GATE_MODE` | No | `live-only` | `off` / `live-only` / `always` |
| `HUMAN_APPROVAL_TTL_SECONDS` | No | `3600` | Seconds until approval expires |
| `REVALIDATION_BAND_EQUITY` | No | `0.0075` | 0.75% price drift tolerance |
| `REVALIDATION_BAND_CRYPTO` | No | `0.015` | 1.5% price drift tolerance |
| `STALE_BEHAVIOR` | No | `renotify-once` | Stale-approval handling mode |
| `KILL_SWITCH_SECRET` | Yes | — | Admin endpoint + kill-switch auth |
