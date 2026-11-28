# Transaction boundaries

Transactions may perform I/O only through the same database transaction connection. Never call AI providers, HTTP services, filesystem APIs, mail services, or another database connection while a transaction is open. Pure computation and validation are allowed.

## Audit (September 28, 2026)

- Auth schema creation: SQL only. Nested Effect SQL transactions reuse the transaction connection.
- Participant provisioning and schema creation: SQL only, with schema decoding of returned identities.
- Transcript saving and schema creation: SQL only. Conversation row locks serialize writes and summary commits.
- Summary processing: a short SQL transaction claims all eligible conversations for a user/mode by setting `summarizing`. An auth user row lock serializes claims and resets; durable states exclude concurrent batches for that mode. Transcript/memory reads and AI run outside transactions. A separate SQL transaction locks the auth user, rechecks active mode participation, and checks every attempt and input revision before applying updates and marking completion. Late input requeues the batch; failed attempts stay parked for manual recovery. No lease, expiry, heartbeat, or automatic failure retry is used. Provisioning locks the same auth row before changing participation.
- Better Auth adapter transactions: Promise-based query callbacks inherit the Effect transaction context. The connection contract test checks that writes share PostgreSQL's transaction ID and roll back together. Administrative `provisionUser` performs only adapter queries inside its callback.

Better Auth 1.7.5 can invoke arbitrary `before` hooks within a transaction. The configured sign-in policy performs no I/O; after-hooks are deferred by Better Auth until after the transaction. The adapter cannot statically constrain third-party JavaScript callbacks, hooks, or future plugins. Audit these when changing auth configuration or upgrading Better Auth. Do not add external I/O to before-hooks or transaction callbacks, and do not use the original, non-transaction adapter from a callback.

## Setup and operation

Use `bun run db:setup` on a fresh database. It creates `auth`, `match`, `pitch`, and `interview` records directly and uses no application migration ledger. Existing databases must be replaced; see [reset instructions](AUTHENTICATION.md#replace-the-old-database). Stop old application/summarizer processes before replacement and refresh browsers after restarting.

Inspect parked work with `SELECT id, user_id, summary_error FROM interview.conversations WHERE summary_state = 'summarizing'`. A failed or terminated invocation stays in this state and blocks other summaries for that user/mode. The persisted error is deliberately generic; diagnostics remain in logs. Abrupt termination may leave the error null.

After investigating, run `bun run pitch:reset <conversation UUID>`, then `bun run pitch:summarize` (or wait for the scheduled run). Reset increments the attempt number so a late result from the old attempt cannot commit. Completed summaries are not reset. New transcript input increments the input revision without releasing an active claim; if input changed during analysis, that result is discarded and the conversation returns to pending for the new input. This is new work, not automatic retry of a failure.

This operational policy follows the user's manual-retry direction: no automatic recovery of abandoned work. Schema-valid duplicate LLM interpretations are tolerated; database writes and completion remain atomic.

Transcript buffering occurs entirely in the browser, outside SQL transactions. Each event updates a durable draft; 30-second maximum/10-second idle timers seal immutable chunks into the outbox. A native browser Web Lock prevents another tab from recovering a draft still being extended. Conversation-end and pagehide sealing are synchronous so local persistence precedes navigation. Sealed chunks are retried with unchanged IDs/content; startup recovery prefers an already sealed copy if a crash left both representations. SQL stores each chunk as one row. The summarizer decodes and expands old and new formats before prompt preparation, outside its commit transaction.

Rejected outbox records remain in browser storage under `yente-conversation-rejected-v2:` for recovery. They are excluded from automatic retries; temporary errors remain in the active outbox. Flushes run per conversation with a 15-second request timeout, so one rejected or stalled conversation does not block all subsequent delivery.

Effect 4's official OpenAI provider supplies `LanguageModel.generateObject`. Its RC.116 response schema omits top-level response status, so the provider HTTP boundary additionally requires `status: completed`. The existing Live/WebRTC transport remains a dedicated injected adapter; this change does not implement the different Realtime credential flow described in the older product handoff.

Browser regression tests use an owned server. Set `PLAYWRIGHT_PORT=5189` (or another free port) if the development port is occupied; Playwright will not reuse an unrelated server.


Domain results use revisions rather than in-place content updates. The shared
runner supplies trusted transcript row IDs and calls the mode writer inside its
completion transaction. The Pitch writer validates provenance against the batch,
prior target evidence, and owned Pitch transcripts; locks current targets; stamps
`superseded_at`; and inserts replacement rows. It carries forward human follow-up
fields. Any invalid target or citation rolls back every domain change and prevents
batch completion. A nested transaction also makes direct calls to the writer
atomic. The generic runner retains responsibility for conversation bookkeeping,
revision fencing, and claims; supersession belongs to the mode.


Match interviewing installs the six typed tables in `packages/worker/db/facts.sql`, including PostGIS, through fresh setup. For an existing database with `match.clients` but no Match domain tables, run `bun run db:setup-match` before starting the updated application. This additive installation is atomic and fails on already-installed tables; it never drops or replaces existing records. PostGIS must be available to the database and the setup role must be permitted to install it. No production database changes are performed by the code update itself. Regenerate the portable SQL string after changing facts.sql with `bun scripts/generate-match-schema.ts`; tests check parity.

The Match writer runs on the shared transaction connection, rechecks active client participation, current predecessors, and same-client Match transcript evidence, and stores complete superseding snapshots. JSON range endpoints are inclusive; the store converts PostgreSQL's canonical exclusive upper bound back to an inclusive endpoint. Both range and geography round-trips are tested. Match uses the same reset/summarize commands and queue lifecycle as Pitch despite those commands' historical names.
