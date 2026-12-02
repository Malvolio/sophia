import { Effect } from "effect";
import { SqlClient } from "effect/sql";

/** Additive installation on an initialized database; fresh setup uses the same definition. */
export const setupTelephoneDatabase = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    yield* sql`CREATE TABLE auth.telephone_access (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id text NOT NULL REFERENCES auth.users(id) ON DELETE NO ACTION,
      mode text NOT NULL CHECK (mode IN ('pitch', 'match', 'sophia')),
      phone_number text NOT NULL CHECK (phone_number ~ '^\\+[1-9][0-9]{7,14}$'),
      access_code text NOT NULL CHECK (access_code ~ '^[0-9]{8}$'),
      passcode_hash text NOT NULL,
      credential_revision integer NOT NULL DEFAULT 0,
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at timestamp
    )`;
    yield* sql`CREATE UNIQUE INDEX telephone_access_code ON auth.telephone_access(access_code) WHERE deleted_at IS NULL`;
    yield* sql`CREATE UNIQUE INDEX telephone_access_user_mode ON auth.telephone_access(user_id, mode) WHERE deleted_at IS NULL`;
    yield* sql`CREATE TABLE auth.telephone_attempts (
      scope text PRIMARY KEY, attempts integer NOT NULL,
      reset_at timestamp NOT NULL
    )`;
    yield* sql`CREATE TABLE interview.telephone_calls (
      call_sid text PRIMARY KEY,
      access_id uuid REFERENCES auth.telephone_access(id) ON DELETE NO ACTION,
      credential_revision integer, verified boolean NOT NULL DEFAULT false,
      attempts integer NOT NULL DEFAULT 0, access_attempts integer NOT NULL DEFAULT 0,
      handoff_token text UNIQUE, handoff_expires_at timestamp,
      openai_session_id text UNIQUE,
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at timestamp, deleted_at timestamp
    )`;
  }));
});
