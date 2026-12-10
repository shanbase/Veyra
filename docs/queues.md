# Altare Queues (optional)

Veyra can offload background work to Altare Queues, an external job queue,
but **queues are optional and disabled by default**. With no
`ALTARE_QUEUE_URL` configured, every supported operation runs inline
exactly as before — the database remains the source of truth and no
correctness path may depend on the queue being up.

Implementation: `server/services/queues.mjs` (`enqueueJob`) and the
reference worker `scripts/altare-queue-worker.mjs`
(`npm run queue:worker`).

## Contract

One authenticated message queue per URL:

- **Publish:** `POST {queue_url}/messages` with `{ "body": <job> }` and
  `Authorization: Bearer <ALTARE_QUEUE_TOKEN>`.
- **Consume:** `POST {queue_url}/messages/receive` with
  `{ "max_messages": N, "wait_seconds": S }` — a long poll returning
  `{ "messages": [{ "body": <job>, "receipt": "…" }] }`.
- **Settle:** `POST {queue_url}/messages/ack` or `/messages/retry` with
  `{ "receipts": [...] }` (retry accepts `delay_seconds`).

Timeouts: publish/config asserts fail fast on malformed queue config
(`assertQueuesConfig`); individual calls time out via
`ALTARE_QUEUE_TIMEOUT_MS` and fall back inline rather than failing the
request that enqueued the job.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `ALTARE_QUEUE_URL` | for queue mode | — | Queue base URL. Unset = inline execution. |
| `ALTARE_QUEUE_TOKEN` | with URL | — | Bearer token for publish/receive/ack. |
| `ALTARE_QUEUE_TIMEOUT_MS` | no | see `.env.example` | Per-call timeout before inline fallback. |
| `QUEUES_WORKER_SECRET` | worker mode | — | Shared secret the worker sends as `x-queue-worker-secret` to `POST /api/queues/deliver`. |

## How Veyra uses it

- **Publishing** (`enqueueJob(type, payload, { idempotencyKey, fallback })`):
  currently used for `notifications.deliver` jobs (FCM fan-out from
  `server/services/notifications.mjs`) with a random idempotency key. If
  publishing throws or times out, `fallback` runs the same work inline in
  the API process — users never see a difference.
- **Worker:** `scripts/altare-queue-worker.mjs` long-polls the queue,
  forwards each job to `{APP_URL}/api/queues/deliver` with the
  `x-queue-worker-secret` header, acks on success, retries with delay on
  failure. It is deliberately tiny and stateless; run it anywhere with
  outbound network access (a spare sandbox is a fine home).
- **Delivery endpoint:** `POST /api/queues/deliver` is registered before
  the auth gate but only accepts requests carrying the matching
  `QUEUES_WORKER_SECRET` (constant-time compare); it performs the actual
  FCM send via the same code path as inline delivery. It is exempt from
  the session gate only with that secret present — a wrong or missing
  secret falls through to normal authentication and fails.

## Semantics to preserve

- Jobs are **at-least-once**: handlers must be idempotent (notification
  delivery keys off the idempotency key / token set, not exactly-once
  queue guarantees).
- Inline fallback is the correctness path: if you add a new queued job
  type, its inline fallback must be fully correct on its own; the queue
  only moves work off the request path.
- Never enqueue work that must complete before the enqueueing response
  returns (e.g. call ring broadcasts are awaited inline — see
  `docs/calls.md`).
