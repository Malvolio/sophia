import { Data, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { createProspectState, sophiaParticipationView } from "./setup-sophia";
export class SophiaUpgradeError extends Data.TaggedError("SophiaUpgradeError")<{ message: string }> {}
/** Upgrade the original Sophia schema, preserving identities, evidence, feedback and replies.
 * Stop old application/summary workers before running this transaction. */
export const upgradeSophiaDatabase = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    const old = yield* sql`SELECT to_regclass('sophia.users')::text AS users`;
    if (!old[0]?.users) return yield* new SophiaUpgradeError({ message: "Expected the original sophia.users table. Use db:setup-sophia if Sophia is not installed; do not repeat this upgrade." });
    yield* sql`LOCK TABLE sophia.users, sophia.feedback, sophia.feedback_delivery IN ACCESS EXCLUSIVE MODE`;
    const invalid = yield* sql`SELECT id FROM sophia.users
      WHERE (employer_project IS NOT NULL OR notes <> '') AND cardinality(from_transcript) = 0`;
    if (invalid.length) return yield* new SophiaUpgradeError({ message: "Existing Sophia state has no transcript evidence. Supply its real evidence before upgrading; no data was changed." });
    yield* sql`ALTER TABLE sophia.users RENAME TO prospect`;
    yield* sql`ALTER TABLE sophia.prospect ADD COLUMN prompt text`;
    yield* createProspectState;
    yield* sql`INSERT INTO sophia.prospect_state (prospect_id, employer_project, notes, from_transcript, created_at)
      SELECT id, employer_project, notes, from_transcript, updated_at FROM sophia.prospect WHERE cardinality(from_transcript) > 0`;
    yield* sql`ALTER TABLE sophia.prospect DROP COLUMN employer_project, DROP COLUMN notes, DROP COLUMN from_transcript`;
    yield* sql`ALTER TABLE sophia.feedback RENAME COLUMN user_id TO prospect_id`;
    yield* sql`ALTER TABLE sophia.feedback RENAME COLUMN follow_up TO response`;
    // Preserve follow-up timing in the human-readable reply when removing its old column.
    yield* sql`UPDATE sophia.feedback SET response = concat_ws(E'\n', response, '[Previously followed up at ' || followed_up_at::text || ']')
      WHERE followed_up_at IS NOT NULL`;
    yield* sql`ALTER TABLE sophia.feedback ADD COLUMN email_status text NOT NULL DEFAULT 'pending'
      CHECK (email_status IN ('pending', 'sent', 'skipped')), ADD COLUMN email_claim uuid, ADD COLUMN email_claimed_at timestamp`;
    yield* sql`UPDATE sophia.feedback f SET email_status = CASE
      WHEN d.completed_at IS NOT NULL THEN COALESCE(d.outcome, 'skipped')
      WHEN f.superseded_at IS NOT NULL THEN 'skipped' ELSE 'pending' END
      FROM sophia.feedback_delivery d WHERE d.feedback_id = f.id`;
    yield* sql`UPDATE sophia.feedback SET email_status = 'skipped' WHERE superseded_at IS NOT NULL AND email_status = 'pending'`;
    yield* sql`ALTER TABLE sophia.feedback DROP COLUMN supersedes, DROP COLUMN superseded_at, DROP COLUMN followed_up_at`;
    yield* sql`ALTER INDEX sophia.feedback_user RENAME TO feedback_prospect`;
    yield* sql`DROP TABLE sophia.feedback_delivery`;
    yield* sophiaParticipationView;
  }));
});
