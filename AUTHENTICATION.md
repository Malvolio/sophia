# Authentication setup

The implementation is ready for credentials. `.env.example` contains dummy authentication values; configure `.env` before live testing. This refactor does not deploy infrastructure or exercise real Google login.

1. Set `DATABASE_URL` to your PostgreSQL connection URL. Local Bun and administrative commands connect directly. Deployment provisions a Cloudflare Hyperdrive through Alchemy, with caching disabled for session revocation.
2. Set `BETTER_AUTH_URL=https://yente.online` for deployment. Local `bun run dev` uses `http://localhost:5173` for auth, or `DEV_AUTH_URL` when explicitly set, and keeps cookies host-only.
3. Replace `BETTER_AUTH_SECRET` with a random secret of at least 32 characters (`openssl rand -hex 32`).
4. Configure a Google OAuth web application. Its authorized JavaScript origin is `BETTER_AUTH_URL`; its authorized redirect URI is `BETTER_AUTH_URL/api/auth/callback/google` (locally `http://localhost:5173/api/auth/callback/google`). Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. Choose `AUTH_MODE=sign-up` (default) or `AUTH_MODE=sign-in-only`.
6. On an empty database, run `bun run db:setup`. This creates all four schemas in one transaction. Authentication tables live in `auth` and use plural names, ordinary timestamps, and soft deletion. Setup refuses to overwrite existing tables; it is not a migration.
7. To authorize your account for both modes, run `bun run auth:provision person@example.com "Person Name" -m true -p "Describe this listener"`. This is an administrative command, not a public signup endpoint. It normalizes email case, leaves email unverified, and does not create a session. A verified Google email links the account on first login. Provisioning atomically upserts the user and requested participant rows. Repeating identical input preserves IDs and timestamps; omitted flags preserve existing permissions.
8. Restart `bun run dev`. Visit `/match` or `/pitch` to sign in. Set `OPENAI_API_KEY` separately to test live conversations.

For deployment, use `BETTER_AUTH_URL=https://yente.online`. Google's authorized JavaScript origin is `https://yente.online` and its authorized redirect URI is **`https://yente.online/api/auth/callback/google`**. Keep the localhost callback registered for development as needed.

Alchemy creates a frontend at `yente.online` and a private backend Worker. The compiled frontend is served by Cloudflare Static Assets with SPA fallback: non-API deep links such as `/pitch` and `/match` load `index.html` for the client router. `/api` and `/api/*` always run through the frontend Worker and are forwarded unchanged to the backend through a service binding. API errors, including 404s, never fall back to HTML. Google callbacks and all application requests use the same `https://yente.online` origin. Production session cookies are host-only, Secure, HttpOnly, and SameSite=Lax. No public API domain, cross-origin URLs, CORS configuration, or shared-domain cookies are needed.

Log into Alchemy, supply `ALCHEMY_PASSWORD` for encrypted infrastructure state, and run `bun run deploy` when ready. Login does not replace the state-encryption password. Alchemy passes secrets as secret bindings; the browser receives only the public API origin. Deployment uses the existing `DATABASE_URL` through Hyperdrive and does not initialize, reset, or migrate the database. The frontend custom domain is managed by Alchemy; existing conflicting DNS/Worker assignments must be resolved before deployment. Direct workers.dev URLs are disabled.

Only Google is active. Facebook and GitHub configuration examples are commented out in `packages/worker/src/auth/options.ts`; enabling them also requires adding their server-side configuration fields. Email/password login is not enabled.

`/` remains public. TanStack Router checks the session before loading `/match` and `/pitch`; backend `/api/session` and `/api/transcripts` independently call Better Auth's session API. Transcript writes also verify user ownership and permission; the old pitch-tool endpoint and token have been removed. A query parameter or forged browser session cannot grant backend access. `/prompt` was a typo and has not been added.

The existing `?demo=1` UI simulation remains available through replacement Effect Layers. Its demo identity never authenticates backend requests and its conversation runs locally without OpenAI. It does not test Google login.

The request-scoped authentication Layer owns the SQL connection until the handler completes. Better Auth's third-party handler is mounted at `/api/auth/*`; application endpoints retain Effect HttpApi. The backend remains compatible with local Bun and Cloudflare Workers rather than being replaced with a new Node server. Effect 4 uses `effect/sql`, the successor to the older `@effect/sql` API. `better-auth/react` is a subpath import, not a separate installable package. The minimal Better Auth entry point avoids importing its bundled ORM adapters.

# Verification

- `bun run typecheck`
- `bun run test`
- `bun run build`
- `bun run test:e2e` (browser tests use mocked authentication/provider responses)
- `ADAPTER_TEST_DATABASE_URL=postgres://... bun run test:adapter`

The adapter test database must be disposable: the suite drops its contract/policy schemas and migration ledger. It runs Better Auth 1.7.5's 910 official contract cases plus policy, provisioning, migration, soft-deletion, and signed-session integration tests. See the adapter README for the recorded result. Real Google consent/callback and deployed Hyperdrive verification remain for after credentials are supplied.

Recorded September 23, 2026: 916/916 adapter and integration tests, 16/16 application tests, and 48/48 browser tests passed. Both typechecks, frontend build, Worker bundle, and repeated CLI migration/provisioning checks passed. The frontend build retains a non-blocking bundle-size warning.

# Email and password login

The sign-in page supports email/password alongside Google using [BetterAuth's built-in email/password authentication](https://better-auth.com/docs/authentication/email-password). Successful login returns to the requested conversation page. The existing `AUTH_MODE` policy and independent mode permissions still apply; no public signup form is added. In `sign-in-only` mode, email signup is disabled. In `sign-up` mode, BetterAuth's signup API remains available, but new users still need administrative mode grants.

For a new password user, first run `bun run auth:provision person@example.com "Person Name" -m true` (or the desired Pitch flags). To assign or replace the password, run:

```sh
bun run auth:set-password person@example.com
```

The command prompts for a new password and confirmation with input hidden. Mismatched passwords or Ctrl-C cancel without changing the password. For non-interactive use, supply `AUTH_PASSWORD` through the environment; this skips the prompts.

This command also requires `DATABASE_URL`, which Bun can load from `.env`. Passwords must be 8–128 characters. It stores a BetterAuth password hash, preserves the existing user identity, Google account, and mode grants, and revokes existing sessions. It refuses unknown or soft-deleted users. No database migration or reset is needed. Do not put passwords in command-line arguments or commit them to configuration files.

Password users can log in without email verification; assigning a password does not mark the email verified. Self-service password reset and email delivery are not configured; administrators use the same command to replace a password. Google credentials are still required by the existing server configuration.

The two-field login form uses controlled React inputs and Effect Schema validation. Successful decoding wraps the password in `Redacted`; failed authentication clears the password and retains the email. This is an explicitly authorized application-specific exception to LCS’s Effect Form convention. No Effect Form dependency or override is required.

To run password database tests, set `PASSWORD_TEST_DATABASE_URL` to a new disposable PostgreSQL database and run `bun run test tests/password-database.test.ts`. The suite initializes its schema; use a fresh database each time.

# Mode access and logout

Match clients are stored in `match.clients`; Pitch pitchees are stored in `pitch.pitchees`. Their `id` columns are text primary keys referencing `auth.users.id`. For a person provisioned in both modes, all three values are identical. Pitch description lives only in `pitch.pitchees.pitch_prompt`; auth tables have no mode-specific fields. Each participant table has ordinary timestamps and `deleted_at`. Pitch memory tables reference `pitch.pitchees` through `pitchee_id`.

`GET /api/participant` returns an auth identity plus active `client_id`, `pitchee_id`, and Pitch description. The frontend checks those IDs before loading a conversation page. `POST /api/session` independently checks the corresponding active participant row, and transcript saving/closing checks both authenticated ownership and current participation in the conversation's mode. Missing participation returns HTTP 403 at session creation; unavailable conversations return HTTP 409 on delivery. Database lookup failures return HTTP 503. Pitch access works with a null or empty prompt if the pitchee row is active.

Provisioning flags:

- `-m true` grants Match access; `-m false` revokes it.
- `--pitch true` grants Pitch access without requiring a description; `--pitch false` revokes it.
- `-p "Description"` grants Pitch access and sets its description (empty text is allowed).
- Omitted flags preserve current access and description. A new user with no mode flags gets neither mode.
- Revocation soft-deletes the participant row. Explicit regrant restores the same row, preserving history and its ID.
- `--pitch false` together with `-p` is rejected as contradictory.
- An explicit name updates the auth user's name; omitting it preserves the existing name. Repeating identical input preserves IDs and timestamps.

These rules apply in both sign-up and sign-in-only auth modes: signing up creates an auth identity but does not grant mode access. The Log out button revokes the Better Auth session and ends the current page. Demo mode has no backend access.

Participant integration tests: set `PARTICIPANT_TEST_DATABASE_URL` to a new disposable database and run `bun run test tests/participant-database.test.ts`. Transcript tests use a separate fresh database via `TRANSCRIPT_TEST_DATABASE_URL`. Each suite initializes its database once; recreate those test databases before rerunning.

# Replace the old database

This reset discards users, login sessions, conversations, transcripts, and Pitch memory. The commands below are instructions for the operator; application setup itself never drops a database.

1. Stop the old local backend and any deployed/scheduled summarizers that use this database.
2. Connect as the database owner/admin to a **different database**, commonly `postgres`, on the same PostgreSQL server. For Neon, select the correct project and branch and use a direct connection. Substitute the actual database name for `yente` and its existing owner role for `yente_owner`. Run the statements separately, outside a transaction:

   ```sql
   DROP DATABASE "yente" WITH (FORCE);
   CREATE DATABASE "yente" OWNER "yente_owner";
   ```

   You cannot drop the database to which your SQL session is connected. `FORCE` terminates connections where your role has permission; prepared transactions or replication resources can still prevent the drop. See PostgreSQL's [DROP DATABASE](https://www.postgresql.org/docs/current/sql-dropdatabase.html) and [CREATE DATABASE](https://www.postgresql.org/docs/current/sql-createdatabase.html) documentation.

3. Set `DATABASE_URL` in `.env` to the recreated database, using its owner role. Bun loads `.env` automatically; an exported shell value overrides it. Keep the existing auth/OpenAI settings. If deploying, use the updated URL for Alchemy too so the Hyperdrive origin is correct.
4. From the project root, initialize and provision yourself with the email used by your Google account:

   ```sh
   bun run db:setup
   bun run auth:provision 'YOUR_GOOGLE_EMAIL' 'Michael Lorton' -m true --pitch true -p 'Creator of Yente; technical audience. Speak English.'
   bun run dev
   ```

   Change the description as desired. For Pitch only, omit `-m true`. To grant both modes without a description, omit `-p` and its text.

5. Refresh open app pages, sign in again, and visit `/pitch` or `/match`. Old sessions are gone. Old browser outboxes remain retained but are not replayed: this release uses `yente-conversation-outbox-v3:` and `yente-conversation-rejected-v2:`. Deploy the updated application with `bun run deploy` if applicable before resuming scheduled processing.

To verify provisioning in SQL (substitute your email):

```sql
SELECT u.id AS user_id, c.id AS client_id, p.id AS pitchee_id, p.pitch_prompt
FROM auth.users u
LEFT JOIN match.clients c ON c.id = u.id AND c.deleted_at IS NULL
LEFT JOIN pitch.pitchees p ON p.id = u.id AND p.deleted_at IS NULL
WHERE u.email = 'YOUR_GOOGLE_EMAIL' AND u.deleted_at IS NULL;
```

All three IDs should be equal when both modes are provisioned. There is no migration command to run and no need to apply `packages/worker/db/facts.sql`, which remains an unimplemented design draft.


The fresh Pitch result tables use `superseded_at` and nonempty
`from_transcript uuid[]` evidence instead of `updated_at`/`deleted_at`. Databases
initialized before that change need the reset procedure above; running
`db:setup` on an existing database will not migrate it. Provisioning still creates
mode participation only; the summarizer creates domain results once transcript
evidence exists.

### Sophia provisioning

For a database without Sophia, run `bun run db:setup-sophia` once. Fresh `db:setup`
already includes these tables. For the original `sophia.users` installation, stop
old application/summary workers and run `bun run db:upgrade-sophia` instead; it
preserves data while splitting `prospect` from revisioned `prospect_state`.

Grant access and describe the prospect:

```sh
bun run auth:provision person@example.com "Person Name" --sophia true --sophia-prompt "Founder evaluating Sophia for customer success"
```

`--sophia-prompt` alone also grants/restores access. Omitting the prompt preserves
it; `--sophia-prompt ""` clears it. Revoke with `--sophia false`; a prompt cannot
accompany revocation. Other modes' access is preserved. The prospect row shares
the auth user ID, is independent of Pitch and Match, and is owned by provisioning;
Summarizer updates only prospect state and adds feedback. Regranting preserves
state, feedback, and the provisioned description.

## Telephone demo

The implementation is behind `TELEPHONE_ENABLED=false` until provider configuration
and live acceptance are complete. Browser sign-in does not require telephone settings.

### Install and provision

For an existing database, run the additive installation once:

```sh
bun run db:setup-telephone
```

Fresh `bun run db:setup` already includes the telephone tables. Existing databases
must use the additive command. Provision the intended mode before granting telephone
access. These example credentials are placeholders:

```sh
bun run auth:provision person@example.com "Person Name" --sophia true
bun run telephone:admin grant person@example.com sophia +14155550123 01234567
```

The second command prompts invisibly for a six-digit passcode. Omit the final
argument to generate an eight-digit access code. For noninteractive use, supply
`TELEPHONE_PASSCODE` through the environment. `TELEPHONE_GENERATE_PASSCODE=true`
generates a passcode and displays it once after a successful grant. Store the
result securely. `grant` replaces the entry's credentials and contact number;
use the following commands for individual changes:

```sh
bun run telephone:admin list
bun run telephone:admin set-phone person@example.com sophia +84912345678
bun run telephone:admin set-code person@example.com sophia 87654321
bun run telephone:admin set-passcode person@example.com sophia
bun run telephone:admin revoke person@example.com sophia
bun run telephone:admin restore person@example.com sophia
bun run telephone:admin unlock 87654321
```

`set-passcode` uses a hidden prompt or `TELEPHONE_PASSCODE`. Restoration requires
active mode participation. Changes invalidate pending credential revisions, and
running calls are rechecked on the controller's next alarm. `unlock` clears the
access-code attempt counter; per-originating-number limits expire independently.
Phone numbers are contact information. The access code selects both account and
mode even when calling from another number.

### Configure providers and deploy

Supply the following settings in `.env` for Alchemy:

```dotenv
TELEPHONE_ENABLED=true
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+14155550123
OPENAI_PROJECT_ID=proj_...
OPENAI_WEBHOOK_SECRET=whsec_...
```

`OPENAI_API_KEY` must belong to that project. Confirm GPT-Live SIP access is enabled.
Alchemy derives `TELEPHONE_PUBLIC_URL` from the existing `webOrigin`; when exercising
webhooks through a local HTTPS tunnel, set the tunnel's origin explicitly in the
local environment. Signatures are verified against the exact public URL.

Optional policy settings, with defaults:

```dotenv
TELEPHONE_MAX_CALL_SECONDS=1800
TELEPHONE_MAX_ATTEMPTS=3
TELEPHONE_ACCOUNT_ATTEMPTS=10
TELEPHONE_CALLER_ATTEMPTS=20
TELEPHONE_LOCK_SECONDS=900
```

Deploy through the existing `bun run deploy`. Alchemy provisions the SQLite-backed
`TelephoneCall` Durable Object class and binding in the backend Worker.

Configure a voice-capable Twilio number with these **POST** callbacks:

| Setting | URL |
|---|---|
| Incoming voice webhook | `https://yente.online/api/telephone/incoming` |
| Call status callback | `https://yente.online/api/telephone/status` |

In the OpenAI project's webhook settings, subscribe to `live.transport.incoming`
with `https://yente.online/api/telephone/openai`. Copy that webhook's signing secret
into `OPENAI_WEBHOOK_SECRET`. This implementation uses Programmable Voice TwiML
and `<Dial><Sip>` after authentication. Its generated SIP URI enables TLS and
secure media and carries an opaque `x-yente-handoff` header. Verify that header
arrives intact during the first live call. The legacy `live.call.incoming` webhook
is also understood. Use this application as the sole call-acceptance handler.

Provider references:

- https://www.twilio.com/docs/voice/twiml/gather
- https://www.twilio.com/docs/voice/twiml/sip
- https://www.twilio.com/docs/voice/api/secure-media
- https://developers.openai.com/api/docs/guides/voice-sip?api=live
- https://developers.cloudflare.com/durable-objects/best-practices/websockets/

### Verify and diagnose

Run type-checking, normal tests, and the production build. Mocked telephone tests
cover signatures, authentication gating, transcript replay, durable retry,
controller replacement, final-event draining and tool continuation. Optional
`TELEPHONE_TEST_DATABASE_URL` runs authentication integration tests against a
**dedicated empty disposable database**, with no live AI or telephone calls.
The suite creates its own schemas and deliberately fails if they already exist.

Live acceptance must verify both speakers, correct/wrong codes, revocation, all
three modes, two separate accounts, caller hang-up, agent hang-up, interruptions,
and memory on a second call after summarization. Check that the farewell is audible
before disconnecting. Automated tests do not establish voice quality or SIP access.

Each controller stores an `incomplete` flag when capture is interrupted or the final
session event is missing. Pending `segment:` entries remain in Durable Object
storage after a database failure, with alarms retrying their delivery. The existing
summary queue and dead-letter inspection procedures also apply to telephone calls.
Never log webhook bodies on credential endpoints; treat provider callback diagnostics
as credential-bearing. No authentication digits enter the consultation transcript.
