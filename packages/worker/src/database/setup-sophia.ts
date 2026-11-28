import { Effect } from "effect";
import { SqlClient } from "effect/sql";

export const createProspectState = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE sophia.prospect_state (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    prospect_id text NOT NULL REFERENCES sophia.prospect(id) ON DELETE NO ACTION,
    employer_project varchar(200), notes text NOT NULL,
    from_transcript uuid[] NOT NULL CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
    created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
    superseded_at timestamp, supersedes uuid UNIQUE,
    UNIQUE (prospect_id, id),
    FOREIGN KEY (prospect_id, supersedes) REFERENCES sophia.prospect_state(prospect_id, id) ON DELETE NO ACTION,
    CHECK (supersedes IS NULL OR supersedes <> id)
  )`;
  yield* sql`CREATE UNIQUE INDEX prospect_state_current ON sophia.prospect_state(prospect_id) WHERE superseded_at IS NULL`;
});
export const sophiaParticipationView = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE OR REPLACE VIEW interview.active_participants AS
    SELECT u.id AS user_id, 'match'::text AS mode FROM auth.users u
      JOIN match.clients c ON c.id = u.id WHERE u.deleted_at IS NULL AND c.deleted_at IS NULL
    UNION ALL SELECT u.id, 'pitch'::text FROM auth.users u
      JOIN pitch.pitchees p ON p.id = u.id WHERE u.deleted_at IS NULL AND p.deleted_at IS NULL
    UNION ALL SELECT u.id, 'sophia'::text FROM auth.users u
      JOIN sophia.prospect s ON s.id = u.id WHERE u.deleted_at IS NULL AND s.deleted_at IS NULL`;
});
/** Additive installation for databases without Sophia; repeats fail atomically. */
export const setupSophiaDatabase = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    yield* sql`CREATE SCHEMA sophia`;
    yield* sql`CREATE TABLE sophia.prospect (
      id text PRIMARY KEY REFERENCES auth.users(id) ON DELETE NO ACTION,
      prompt text, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at timestamp
    )`;
    yield* createProspectState;
    yield* sql`CREATE TABLE sophia.feedback (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      prospect_id text NOT NULL REFERENCES sophia.prospect(id) ON DELETE NO ACTION,
      explanation text NOT NULL CHECK (length(explanation) > 0),
      from_transcript uuid[] NOT NULL CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL),
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, response text,
      email_status text NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'skipped')),
      email_claim uuid, email_claimed_at timestamp
    )`;
    yield* sql`CREATE INDEX feedback_prospect ON sophia.feedback(prospect_id)`;
    yield* sophiaParticipationView;
  }));
});
