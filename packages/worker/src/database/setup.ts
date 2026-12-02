import { setupTelephoneDatabase } from "./setup-telephone";
import { setupSophiaDatabase } from "./setup-sophia";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createSchema } from "better-auth-effect-sql/schema";
import { authStorage } from "../auth/config";
import { setupMatchDatabase } from "./setup-match";

/** Fresh databases only. A repeat fails and rolls back; this never upgrades or drops data. */
export const setupDatabase = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* createSchema({}, authStorage);
      yield* sql`CREATE SCHEMA match`;
      yield* sql`CREATE SCHEMA pitch`;
      yield* sql`CREATE SCHEMA interview`;
      yield* sql`CREATE TABLE match.clients (
      id text PRIMARY KEY REFERENCES auth.users(id) ON DELETE NO ACTION,
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at timestamp
    )`;
      yield* setupMatchDatabase;
      yield* sql`CREATE TABLE pitch.pitchees (
      id text PRIMARY KEY REFERENCES auth.users(id) ON DELETE NO ACTION,
      pitch_prompt text,
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at timestamp
    )`;
      // A common authorization projection keeps Interviewing independent of mode tables.
      yield* sql`CREATE VIEW interview.active_participants AS
      SELECT u.id AS user_id, 'match'::text AS mode FROM auth.users u
        JOIN match.clients c ON c.id = u.id WHERE u.deleted_at IS NULL AND c.deleted_at IS NULL
      UNION ALL
      SELECT u.id AS user_id, 'pitch'::text AS mode FROM auth.users u
        JOIN pitch.pitchees p ON p.id = u.id WHERE u.deleted_at IS NULL AND p.deleted_at IS NULL`;
      yield* sql`CREATE TABLE interview.conversations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id text NOT NULL REFERENCES auth.users(id) ON DELETE NO ACTION,
      mode text NOT NULL CHECK (length(mode) > 0),
      openai_session_id text NOT NULL UNIQUE,
      summary_state text NOT NULL DEFAULT 'awaiting-summary' CHECK (summary_state IN ('awaiting-summary', 'summarizing', 'summarized')),
      transcript_revision integer NOT NULL DEFAULT 0,
      summary_attempt integer NOT NULL DEFAULT 0, summary_error text,
      created_at timestamp NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
      updated_at timestamp NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
      closed_at timestamp, deleted_at timestamp
    )`;
      yield* sql`CREATE INDEX conversations_pending ON interview.conversations(mode, user_id, updated_at)
      WHERE summary_state <> 'summarized' AND deleted_at IS NULL`;
      yield* sql`CREATE TABLE interview.transcripts (
      id uuid PRIMARY KEY,
      conversation_id uuid NOT NULL REFERENCES interview.conversations(id) ON DELETE NO ACTION,
      sequence integer NOT NULL CHECK (sequence >= 0), created_at timestamp NOT NULL,
      event jsonb NOT NULL, deleted_at timestamp, UNIQUE (conversation_id, sequence)
    )`;
      // Summarizer-owned domain records use revisions, not updates or soft deletes.
      yield* sql`CREATE TABLE pitch.summary (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pitchee_id text NOT NULL REFERENCES pitch.pitchees(id) ON DELETE NO ACTION,
      notes text NOT NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      superseded_at timestamp, supersedes uuid UNIQUE REFERENCES pitch.summary(id) ON DELETE NO ACTION,
      from_transcript uuid[] NOT NULL CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL)
    )`;
      yield* sql`CREATE UNIQUE INDEX summary_current_pitchee ON pitch.summary(pitchee_id) WHERE superseded_at IS NULL`;
      yield* sql`CREATE TABLE pitch.referrals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pitchee_id text NOT NULL REFERENCES pitch.pitchees(id) ON DELETE NO ACTION,
      name text, email text, phone_number text, explanation text,
      created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, followed_up_at timestamp,
      superseded_at timestamp, supersedes uuid UNIQUE REFERENCES pitch.referrals(id) ON DELETE NO ACTION,
      from_transcript uuid[] NOT NULL CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL)
    )`;
      yield* sql`CREATE INDEX referrals_pitchee ON pitch.referrals(pitchee_id)`;
      yield* sql`CREATE TABLE pitch.feedback (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      pitchee_id text NOT NULL REFERENCES pitch.pitchees(id) ON DELETE NO ACTION,
      explanation text NOT NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
      follow_up text, followed_up_at timestamp,
      superseded_at timestamp, supersedes uuid UNIQUE REFERENCES pitch.feedback(id) ON DELETE NO ACTION,
      from_transcript uuid[] NOT NULL CHECK (cardinality(from_transcript) > 0 AND array_position(from_transcript, NULL) IS NULL)
    )`;
      yield* sql`CREATE INDEX feedback_pitchee ON pitch.feedback(pitchee_id)`;
      yield* setupSophiaDatabase;
      yield* setupTelephoneDatabase;
    }),
  );
});
