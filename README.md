# Project Yente voice experiment

The authentication adapter is maintained in the sibling `../better-auth-effect-sql` repository. Check out both repositories beside each other before running `bun install --frozen-lockfile`. Yente currently consumes it through `file:../better-auth-effect-sql`; replace this local dependency with a pinned published release when one is available. Adapter source and tests live there; `bun run test:adapter` delegates to that checkout and requires `ADAPTER_TEST_DATABASE_URL` for a disposable PostgreSQL database.


A small GPT-Live matchmaking intake conversation. Match consultations are saved and summarized into six revisioned profile tables. The Consultant receives five current-client tables, excluding matcher notes. Matchmaking and meet-up workflows are not implemented. Google and email/password authentication use PostgreSQL-backed accounts and sessions. A separate pitch conversation explains the project and remembers feedback, referrals, and listener preferences through transcript summarization. A small delegated text model handles the optional image-display test tool.

## Run

Requires Bun, PostgreSQL, Google OAuth credentials, and an OpenAI project API key with **GPT-Live access**. See [authentication setup](AUTHENTICATION.md) for the dummy values to replace, fresh database setup, and user provisioning.

```sh
bun install
cp .env.example .env
# Set server credentials as described in AUTHENTICATION.md; never use VITE_ for secrets.
bun run db:setup
bun run dev
```

Open http://localhost:5173 for a brief project description, `/match` for the Consultant, or `/pitch` for the project pitch. TanStack Router selects the page; there are deliberately no links between pages. Both voice pages require mode participation and offer a Log out button. See the authentication setup guide for provisioning flags. On either voice page, press Start, allow the microphone, and wait for the consultant. End the conversation to see and optionally download the transcript. Starting over clears the displayed transcript; saved database segments remain. Unacknowledged segments are kept in browser storage for retry.

While `bun run dev` is running in a terminal, press **r** to stop and restart both the API and frontend, **q** to stop both and exit completely, **p** to open `/pitch`, **m** to open `/match`, or **h** to print these instructions again. Vite screen clearing is disabled. Ctrl-C also quits completely. In an interactive terminal these shortcuts do not require Enter.

The browser must use HTTPS or localhost. An HTTP LAN address on a phone is not a secure microphone origin; use an HTTPS deployment for phone testing.

`http://localhost:5173/match?demo=1` (or `/pitch?demo=1`) selects an explicitly labeled UI simulation through a replacement Effect Layer. It never connects to OpenAI or opens the microphone, and it cannot test voice quality. Live failures never silently select demo mode.

## Effect 4 stack

The application uses **Effect 4.0.1**, matching `@effect/atom-react` and `@effect/vitest` releases. Effect 4's direct successors to LCS's Effect 3 packages are `effect/http-api`, `effect/http`, and `effect/ai`. Services use `Context.Service`; schemas remain the authoritative boundary definitions. Client state uses Effect Atom through `effect/reactivity` and `@effect/atom-react`.


Versions are pinned in `bun.lock`; these are release-candidate/unstable APIs. Alchemy 0.94.0 supplies the small Worker/assets deployment definition. There is no parallel Wrangler deployment configuration. Bun's current text lockfile replaces the older `bun.lockb` filename in LCS's example layout.

## React runtime lifetime

`packages/web/src/runtime/app-runtime.ts` composes the app layers and creates one module-level `ManagedRuntime`. `main.tsx` supplies it through `RuntimeContext`; components use `useRuntime()` to run effects. The runtime stays alive across React StrictMode and page remounts, and is disposed during development module replacement. Tests create a separate runtime from a TestLayer outside React, inject it through the same context, and dispose it during teardown.

Conversation fibers still end on page unmount or cancellation. The image presenter contains React state callbacks, so it is supplied as a service for each conversation run rather than captured by the app-lifetime conversation layer. No layers are built inside hooks or event handlers.

## Connection and code

- `packages/worker/src/interview/`: mode contracts, registry, and Pitch/Match implementations. `packages/worker/src/instructions.ts`: shared voice transport configuration; `gpt-live-1`, `marin`, empty initial history, `store: false`, and a `gpt-5.6-luna` Responses backend with mode-specific tools. `packages/worker/src/prompts/pitch.md` is bundled as text; the server adds the pitchee’s listener description and saved pitch records.
- `packages/shared/src/live.ts`: Effect HttpApi contract, branded protocol IDs, and boundary schemas.
- `packages/worker/src/session.ts`: injected gateway to `POST https://api.openai.com/v1/live/sessions`. The Worker validates configuration at Layer construction and keeps the credential Redacted until the Authorization header is built.
- `packages/web/src/consultation/connection.ts`: explicit browser WebRTC and Live protocol lifecycle, with Effect scopes releasing microphone and transport resources.
- `packages/web/src/consultation/transcript.ts`: original fragments, event deduplication, and revisable display grouping.

The browser acquires microphone tracks, creates the `oai-events` channel and listeners, creates its SDP offer, and waits for ICE gathering. It posts `{ sdp, mode: "match" | "pitch" }` to `POST /api/session`. That endpoint supplies server-owned configuration and the permanent key to OpenAI, then returns the validated session ID and SDP answer. The permanent OpenAI credential never leaves the server. The browser applies the answer and waits for `session.started`.

Audio travels directly over browser/OpenAI WebRTC media tracks. Transcripts and lifecycle commands use their data channel. The backend performs the initial trusted SDP exchange and accepts authenticated transcript segments; it never receives audio and maintains no session registry. Local tooling runs the same Effect HttpApi in an application-lifetime ManagedRuntime in Bun; authentication, transcript writes, and the summarizer share one bounded four-connection pool. Connections have a 30-second setup timeout, and idle local connections are retained for up to 60 seconds. Alchemy deploys the API as a Cloudflare Worker with request-scoped connections through Hyperdrive.

## Image-display tool

During a conversation, say **“Show me image number one”** (1–5), or **“Close the image”** (`show_image({ image_number: 0 })`). Starting a new conversation clears the displayed image. The five supplied URLs and the Effect Schema tool arguments live in `packages/shared/src/images.ts`.

GPT-Live delegates the request to `gpt-5.6-luna`, configured with `show_image` and `end_conversation`. The browser collects function calls from nested `response.output_item.done` events, waits for that response to complete, validates arguments, and executes the display action. It returns `function_call_output` with the original call ID, then sends one `response.create` continuation after all pending results. Repeated call IDs are deduplicated. See `packages/web/src/images/tool-events.ts`.

Only the supplied URLs are used. Display success is returned after the image's browser load event; errors or a 12-second timeout return failure. A newer display request supersedes a pending image, and session shutdown prevents late results from restarting backend work. Neither voice nor text model receives the image contents. These are test images, not matchmaking candidates. The extra model adds delegated token usage and latency; it does no intake extraction.

The `?demo=1` UI includes numbered buttons to exercise the same image presenter without OpenAI. The actual voice UI has no image-selection buttons. Restart `bun run dev` after changing server configuration; a new Live session is needed to pick up tool configuration changes.

## Live-specific findings

This uses the current **Live API**, not `/realtime/calls`, Realtime ephemeral tokens, or Realtime response/item events. Sources checked September 19, 2026:

- [Live WebRTC procedure](https://developers.openai.com/api/docs/guides/voice-webrtc?api=live)
- [Live session and transcript guide](https://developers.openai.com/api/docs/guides/live-conversations)
- [Live prompting guide](https://developers.openai.com/api/docs/guides/live-prompting)
- [GPT-Live 1](https://developers.openai.com/api/docs/models/gpt-live-1)

Live is full duplex: the microphone stays active while the consultant speaks; the app does not impose VAD, push-to-talk, or turn cancellation. There is no authoritative speaking/thinking status used here, so the UI says Connected / Listening and does not infer playback from transcript arrival.

The greeting uses `session.instructions.append` after `session.started`, waits for its matching acknowledgment, then sends `session.commentary.append`. Acknowledgment is not proof of audible playback; real voice testing is necessary. If browser autoplay is blocked, an Enable sound button appears.

User and assistant text arrive through `session.input_transcript.delta` and `session.output_transcript.delta`. Fragments have event IDs and session-relative intervals, but no turn IDs or transcript-done event. Text is captured immediately on every event, including during graceful close. The app preserves original text and timing, concatenates fragments without inventing spaces, and groups by speaker and timeline. The 1.2-second grouping gap is a display heuristic; backchannels can overlap, and late fragments can revise earlier groups. These paragraphs are not authoritative semantic turns. Output transcript is not proof of which words were actually heard during interruption or transport failure.

End sends `session.close` and continues receiving until `session.closed`; a 15-second timeout reports incomplete finalization. Unexpected disconnection leaves the received transcript visible. Unknown event types are tolerated; malformed relevant events show a warning. Development console logs show event types and connection states. Validation failures log `[Live event rejected]` at warning level in all builds, with outer/nested event types, event/delegation IDs, and validation paths. Diagnostic warnings do not log raw payloads, credentials, SDP, prompts, tool arguments, or transcript text. Tool-event warnings identify the affected event separately from possible transcript gaps.

`store: false` disables the optional Live recording/fork feature. This is separate from the application's transcript storage and the provider's data policies.

## Transcript persistence and pitch summaries

A `interview.conversations` row is created after OpenAI mints a voice session. It stores the auth user ID, `mode` (`match` or `pitch`), OpenAI session ID, summary state, and created/updated/closed timestamps. The application returns its conversation ID with the session answer; the browser does not invent conversation IDs.

Each new row in `interview.transcripts` stores a buffered chunk. The existing `event` JSON column contains `{ "type": "transcript.chunk", "events": [...] }`, preserving every original event ID, speaker, exact text, and audio interval. Rows have a conversation FK, stable browser-generated UUID, first-event creation timestamp, and chunk sequence. Existing single-event rows remain readable without conversion. User ownership and mode belong to the conversation. Each newly inserted chunk refreshes updated_at and the transcript revision, reopening a completed summary; duplicate retries change neither. Ownership and current mode access are checked server-side.

The browser displays events immediately and persists the growing buffer locally under `yente-conversation-draft-v1:` after each event. It seals and sends the chunk after **30 seconds from its first event**, or **10 seconds without another event**, whichever comes first. These are event-arrival timers, not speech/silence detection; browser suspension can delay them. Large bursts seal early at roughly 48 KB or 1,000 events. Speaker changes do not discard or reorder events.

Sealed chunks enter the existing durable v3 outbox and never change their ID or contents on retry. A browser Web Lock protects each active conversation's draft; another tab cannot recover it while its owner is still recording. Reload/crash recovery seals an abandoned draft with its existing ID. Modern HTTPS/localhost browsers with Web Locks are required. If browser storage fails, the UI warns that recovery cannot be guaranteed.

Conversation end seals the final buffer immediately. Close requests are durable and sent only after all queued chunks are acknowledged. Pagehide also seals before a best-effort keepalive flush, capped below 60 KB; larger or unacknowledged work stays in browser storage. Temporary failures retry on a later sealed chunk, an online event, or the next conversation. A crash before browser receipt/persistence can still lose speech. Demo mode never records transcripts.

The shared summarizer expands both chunk rows and legacy single-event rows into original fragments before preparing any mode's prompt. Fragment sequence is normalized per conversation; speaker, event ID, text, audio timing, and source row ID remain intact. Chunk boundaries are storage boundaries, not sentence or turn boundaries. This preserves the existing summarizer prompt and its handling of overlap and late events.

No schema update or database reset is needed for buffering. Update the backend and summarizer before refreshing browsers; old single-event outboxes remain supported. For readable SQL inspection (one user/assistant text pair per row):

```sql
SELECT t.id, t.conversation_id, t.sequence,
       string_agg(e.value->>'delta', '' ORDER BY e.ordinality)
         FILTER (WHERE e.value->>'type' = 'session.input_transcript.delta') AS user_text,
       string_agg(e.value->>'delta', '' ORDER BY e.ordinality)
         FILTER (WHERE e.value->>'type' = 'session.output_transcript.delta') AS assistant_text
FROM interview.transcripts t
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN t.event->>'type' = 'transcript.chunk' THEN t.event->'events'
       ELSE jsonb_build_array(t.event) END
) WITH ORDINALITY AS e(value, ordinality)
WHERE t.deleted_at IS NULL
GROUP BY t.id, t.conversation_id, t.sequence
ORDER BY t.conversation_id, t.sequence;
```

The text columns are a convenience for inspection; original event timing remains authoritative for reconstructing overlapping speech.

A pitch conversation is ready when closed_at is set, or its last transcript update was at least ten minutes ago. On Cloudflare, successful inserts and conversation-close requests enqueue an immediate user job plus a ten-minute delayed check for abandoned conversations. The queue processes each user independently, with at most four concurrent consumers. After a completed or revision-requeued batch, an immediate follow-up checks for work that arrived during the claim. An hourly cron enqueues a sweep that discovers eligible pending users and dispatches their jobs. Queue messages contain only the job type and user ID, never transcripts. If enqueueing fails after a database commit, delivery is still acknowledged and the hourly sweep recovers the pending work. Bun has **no periodic timer**: inserts and browser-close requests trigger checks; `bun run pitch:summarize` explicitly checks pending conversations. An abandoned Bun conversation therefore waits for a later event or a manual run. Active conversations are never summarized merely because a segment arrived.

Interviewing uses Worker and Web `InterviewModes` registries with a shared mode identifier schema for **Pitch**, **Match**, and **Sophia**. Worker mode definitions supply consultant prompts, summarizer prompts, results schemas, and typed database writers. The shared runner sends all eligible pending conversations for one user/mode in one LLM request. All three modes enable summarization. Durable claims serialize workers per user/mode. LLM calls run outside transactions. Results are strictly schema-validated; mode writes and batch completion commit atomically only if all transcript revisions and attempt numbers still match. Late writes requeue the batch, and failures require manual reset. `pitch:reset` resets the entire user/mode batch containing the supplied conversation, fencing obsolete results.

The analyzer uses `gpt-5-mini` through the Responses API with strict structured output and `store: false`. Its results contain `summary` (null when unchanged, otherwise `{ id, notes, from_transcript }`), `referrals`, and `feedback`. Every emitted entry requires a nonempty `from_transcript` array of stored transcript row IDs. Corrections identify the current record and create a replacement revision. Application code permits only summary notes, referral name/email/phone/explanation, feedback explanation, target IDs, and supporting transcript IDs. AI cannot alter participation, timestamps, or human follow-up fields. Summarization never sends messages or contacts referrals.

New pitch sessions include the user's name and pitchee description in instructions, and all active summary/referral/feedback fields except pitchee_id in a labeled `session.input` memory snapshot. The delegated backend receives the same snapshot in its prompt. Each new call reads current database rows again; already-open calls keep their startup snapshot. Recall questions use these notes directly, including exact words the listener asked to remember, without inventing absent details or treating recall as off-topic. Only rows with `superseded_at IS NULL` are loaded. Current requests and saved notes override ordinary profile defaults for all conversation behavior; an explicit profile restriction can reserve priority for a particular setting. The pitch agent only has the image tool.

`bun run db:setup` creates the complete schema in one transaction on an empty database. It does not migrate existing data and refuses to overwrite initialized tables. See [database reset and provisioning](AUTHENTICATION.md#replace-the-old-database) before starting the updated application. The recorder uses a v3 outbox and retains older browser entries without replaying them into the new database. Restart the backend and refresh voice pages after replacement.

## Checks and deployment

```sh
bun run typecheck
bun run test
bun run test:e2e
bun run build
```

For deployment, log into Alchemy and supply `ALCHEMY_PASSWORD` plus the application settings in `.env`, including `BETTER_AUTH_URL=https://yente.online`, then run `bun run deploy`. `alchemy.run.ts` is the only deployment definition. Alchemy infrastructure state is separate from conversation state. Session and transcript endpoints require authentication and mode participations. Deployment provisions the summary queue, its dead-letter queue, the backend queue consumer, and the hourly fallback cron. Delivery failures are retried up to three times; inspect the `summary-dead-letters` Alchemy resource for exhausted messages. Failed or interrupted database claims still require manual reset; queue retries do not release them.

A live acceptance test still needs an authorized project key and a person speaking: verify the introduction, natural follow-ups, interruptions, both transcript speakers, End, and a clean new session. Automated protocol simulations do not establish conversational quality or model access.

## Separate AI efficacy tests

Normal unit, database, and browser tests mock the AI and incur no model usage. PostgreSQL integration tests use `TRANSCRIPT_TEST_DATABASE_URL` pointing at a disposable database. The paid suite is excluded from normal discovery and contains natural dialogs covering language notes, every referral field, feedback, and absence of invented contacts. It checks the resulting database rows.

Only run it deliberately when the summarizer prompt or prompt-generation mechanism changes:

```sh
RUN_PAID_AI_TESTS=1 TRANSCRIPT_TEST_DATABASE_URL=postgres://... bun run test:ai
```

Supply `OPENAI_API_KEY` as well. Without the opt-in flag and a test database, the paid tests are skipped. Do not use your production database for tests.

Alchemy bundles the Markdown prompt as text. The Vite production build is served through Cloudflare Static Assets at `https://yente.online`, with SPA fallback. The API and summarizer run in a private backend Worker. All `/api/*` requests (including Google callbacks) are forwarded through a service binding from `yente.online`. Non-API paths use the SPA fallback; API errors never serve frontend HTML. See [production authentication and deployment](AUTHENTICATION.md) for cookies, OAuth, and local development settings. The implementation uses [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [Cloudflare Queues](https://developers.cloudflare.com/queues/), and [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

### Ending and idle conversations

The voice agent can call `end_conversation` when the listener asks to stop, says goodbye, or agrees to end. It gives a short farewell first. The browser returns the tool result and allows up to five seconds for the backend continuation before closing through the usual transcript-draining workflow. Explicit continuation failures cancel that automatic hangup. When audio metering is available it waits for two seconds of quiet, capped at ten seconds so background noise or lingering delegated work cannot keep an accepted hangup open indefinitely. This is a conservative audio heuristic, not a provider playback-completion guarantee.

After 60 seconds of measured silence on both audio streams, the browser asks the voice agent to check whether the listener is still there. After the check-in produces audio, another 60 seconds of silence closes the conversation. User speech or page interaction resets the check. Pending tools, blocked playback, unavailable audio monitoring, and suspended browser measurement prevent automatic idle closure. Background noise may postpone it. This is a voice inactivity timer, unrelated to summarizer scheduling.

Sign-in preserves the requested pitch or consult page (including its search parameters and fragment), and logout preserves that destination for the next login.

### Opt-in pitch conversation behavior tests

`tests/ai/pitch-behavior.ai.ts` uses the assembled production pitch instructions, startup instruction, tools, and synthetic listener records. Its 17 cases cover preference precedence (including opening style), skepticism, hypotheses versus evidence, planned photos, referral follow-up, mistaken feedback, authority boundaries, off-topic requests, pitch-versus-intake roles, goodbye, and tool failures. Cases and semantic rubrics live in `tests/ai/pitch-behavior-cases.ts`.

This is a **text-only proxy** using the configured Responses backend model. It checks generated answers with a model judge and checks requested tool names/arguments directly; it does not execute tools or use a database. A full run makes up to 34 paid requests (one candidate and one judge per case), without automatic retries. Judge results are imperfect and failures should be inspected. This suite does not establish GPT-Live speech behavior, timing, interruptions, or successful real tool delivery.

Run only with explicit approval after changing the pitch prompt or its assembly, separately from the summarizer efficacy tests:

```sh
RUN_PAID_PITCH_TESTS=1 bun run test:ai:pitch
```

Provide `OPENAI_API_KEY` to the test process. To explicitly load it from the local `.env` with Node:

```sh
RUN_PAID_PITCH_TESTS=1 node --env-file=.env node_modules/vitest/vitest.mjs run --config vitest.ai.config.ts tests/ai/pitch-behavior.ai.ts
```

The separate `RUN_PAID_PITCH_TESTS` flag defaults off, including when the summarizer's `RUN_PAID_AI_TESTS` flag is enabled. A key alone never opts in. Normal tests make no paid requests. For actual voice acceptance, use the same dialogs in a new pitch session and additionally check first-greeting language, interruption handling, natural pauses, tool results, and farewell playback.

## Transaction and reliability changes

See [TRANSACTIONS.md](./TRANSACTIONS.md) for the transaction I/O rule and summary claim lifecycle.

### Database organization

- `auth`: authentication users, accounts, sessions, and verifications.
- `match.clients`: Match clients. Its `id` is both its primary key and a foreign key to `auth.users.id`.
- `pitch.pitchees`: Pitch participation and nullable `pitch_prompt`, with the same primary/foreign key design.
- `pitch.summary`, `pitch.referrals`, `pitch.feedback`: versioned Pitch memory keyed by `pitchee_id`, with `superseded_at`, `supersedes`, and required `from_transcript uuid[]`; no `updated_at` or `deleted_at`.
- `interview.conversations`, `interview.transcripts`: shared conversations and transcript segments. Conversations carry `user_id` and `mode`; segments reference their conversation.
- `interview.active_participants`: a view of active auth users with active mode participation, used for shared storage authorization. Add a branch to this view when adding a new mode's participant table.

For any person, user ID, client ID, and pitchee ID have the same stored value. A user can be provisioned for any combination of modes, or none. Active participant rows grant access; neither an auth account alone nor a pitch description grants access without the corresponding row. Revoking access soft-deletes that row and retains its history. Regranting explicitly restores it.

`packages/worker/db/facts.sql` is a deferred Match design draft, not part of initialization. It uses `match` and `client_id`; this refactor does not implement Facts or matching.


Summarizer evidence and revisions are validated and persisted by the Pitch
`InterviewMode` writer. References must belong to this user and mode, with at
least one source from the current batch. Replacements may also cite the prior
record's evidence. Chunk fragments cite their shared stored chunk UUID. Missing,
empty, fabricated, foreign, or stale references fail the batch without partial
writes. Human follow-up fields carry forward; old content and evidence remain
available in superseded rows. Conversation bookkeeping is unchanged.

This revision changes the fresh database schema. An earlier initialized database
must be recreated using the reset and provisioning steps in
[AUTHENTICATION.md](./AUTHENTICATION.md); `db:setup` is not a migration and does not
backfill evidence or alter old tables. Transcript buffering by itself still
requires no schema change.


Memory delivery is covered by a PostgreSQL-to-session-request integration test:
a persisted code-word appears in the outgoing voice startup context and backend
prompt; a subsequent call receives the replacement summary and excludes the
superseded word. Mock HTTP verifies delivery, not the voice model's spoken
behavior. Opt-in behavior evaluations include saved, absent, and corrected
code-words; those text evaluations also include the actual startup context.

Run the mocked browser suite against the compiled production frontend with `PLAYWRIGHT_PRODUCTION=1 bun run test:e2e`. This verifies same-origin API requests and SPA deep links without contacting the production API or Google.

For a database initialized before Match summarization, install the additive tables with `bun run db:setup-match` before running the updated application. This requires PostGIS and preserves existing data; do not rerun fresh `db:setup` against an existing database. See [transaction and setup notes](TRANSACTIONS.md).

Open an interactive PostgreSQL shell with `bun run db`. It uses `DATABASE_URL` from `.env` and requires `psql` on your PATH. Additional psql options are supported, for example `bun run db -- -c 'SELECT current_database();'`.

### Sophia architecture conversations

`/sophia` is an independently provisioned InterviewMode for discussing Sophia:
conversation, interpretation, durable state, action, and feedback. Its Consultant
receives no Pitch/Match prompts or memory and has no information about Yente.
Dating is simply one possible application. Its only tool ends the conversation.
The prompt encourages a light acknowledgment that it is discussing its own working
architecture, and explains that recorded feedback results in an email to the owner.
It never claims a specific message has been delivered or read without evidence.

Sophia uses three tables:

- `sophia.prospect`: provisioned identity, `prompt`, and participation timestamps.
  The ID equals `auth.users.id`. Only provisioning maintains this record.
- `sophia.prospect_state`: `employer_project` (up to 200 characters), long-form
  `notes`, and required `from_transcript` evidence. Complete replacements preserve
  prior rows through `supersedes` / `superseded_at`, with one current state per prospect.
- `sophia.feedback`: append-only `explanation`, required `from_transcript`, and a
  nullable human-written `response`. Feedback has no supersession columns because
  its content is sent outward by email. Corrections become separate follow-ups.

Each new Consultant session receives the prospect's provisioned description,
current state, and **all** feedback with human responses. The Summarizer captures
all substantive feedback and requests for human attention, combining related issues
from the same conversation. It cannot change prospect prompts, human responses,
existing feedback, or delivery metadata. It compares saved feedback to avoid
repeating it when late transcripts are processed; exact repeated inserts are also
suppressed by the writer.

For a database that has never had Sophia installed:

```sh
bun run db:setup-sophia
```

If the original `sophia.users` / `feedback_delivery` schema is already installed,
stop old application and summarizer processes and run this **instead**:

```sh
bun run db:upgrade-sophia
```

The upgrade preserves identities, notes, evidence, feedback, human replies, and
completed email status. It splits user state into its first revision and removes
`feedback_delivery`. Old follow-up timestamps are retained in response text;
old feedback revisions are retained as individual records, and already-superseded
unsent records are not dispatched. Existing state without transcript evidence
causes an atomic failure rather than invented evidence or lost state. These setup
commands are not repeatable. Fresh `db:setup` includes the final three-table schema.

Provision a prospect and optional description:

```sh
bun run auth:provision person@example.com "Person Name" --sophia true --sophia-prompt "Technical founder exploring onboarding"
```

`--sophia-prompt` alone also grants/restores Sophia access, like Pitch's `-p` option.
Omitting it preserves the existing description; an empty quoted string clears it.
`--sophia false` revokes access while preserving state and feedback. Combining
revocation with a prompt is rejected. Refresh existing browser tabs after upgrading.

Cloudflare deployment requires `SOPHIA_FEEDBACK_TO` and `SOPHIA_FEEDBACK_FROM`.
Configure the sender domain in Cloudflare Email Service and verify the destination
as required by your account. Alchemy provisions a native `SOPHIA_EMAIL` binding,
restricted to these addresses. See the [Workers email API](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/)
and [send binding configuration](https://developers.cloudflare.com/email-service/configuration/send-bindings/).
Configuration is validated at Effect layer construction; the AI cannot select recipients.

Feedback commits with summary completion before email is attempted. Delivery
bookkeeping now lives directly on feedback: `email_status`, `email_claim`, and
`email_claimed_at`. Queue retries and hourly recovery find pending rows; expiring
claims prevent simultaneous sends. A crash between sending and acknowledging can
still cause a duplicate email bearing the same feedback ID. The application never
changes the recorded feedback text during delivery. Delivery fields are excluded
from both AI memory and AI output.

Cloudflare injects `feedbackEmailCloudflare`; Bun's development and manual entry
points inject `FeedbackEmailBun`, saving feedback and setting `email_status` to
`skipped` without sending mail or requiring email configuration. Skipped feedback
is not automatically mailed later from a shared database.

Normal tests mock AI and email. `SOPHIA_TEST_DATABASE_URL` enables the integration
tests; `SOPHIA_UPGRADE_TEST_DATABASE_URL` enables the legacy schema upgrade test.
Each must point at a separate **fresh disposable PostGIS database**. Tests cover
provisioning, state revisions, evidence ownership, append-only feedback and human
responses, retry/concurrency behavior, and preservation of data during upgrades.

## Telephone demo

Twilio keypad authentication, GPT-Live SIP, and a per-call Durable Object are
implemented behind `TELEPHONE_ENABLED`. See [telephone setup](AUTHENTICATION.md#telephone-demo)
for the additive database installation, admin commands, provider callbacks, policy
settings, and live acceptance checks. The live telephone demo was confirmed working on December 2, 2026. The full
failure and recovery acceptance checks remain outstanding.
