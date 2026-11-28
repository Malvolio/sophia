import { AuthUserId } from "@shared/participant";
import { SophiaFeedbackId } from "@shared/sophia";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { FeedbackEmail } from "./email";

const PendingUser = Schema.Struct({ user_id: AuthUserId });
export const pendingFeedbackUsers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT DISTINCT f.prospect_id AS user_id FROM sophia.feedback f
    JOIN interview.active_participants a ON a.user_id = f.prospect_id AND a.mode = 'sophia'
    WHERE f.email_status = 'pending'
      AND (f.email_claimed_at IS NULL OR f.email_claimed_at < (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '10 minutes')`;
  return (yield* Schema.decodeUnknownEffect(Schema.Array(PendingUser))(rows)).map((row) => row.user_id);
});
const Delivery = Schema.Struct({ id: SophiaFeedbackId, name: Schema.String, email: Schema.String,
  employer_project: Schema.NullOr(Schema.String), explanation: Schema.String });
/** Claim committed feedback directly. No transaction spans an email send.
 * A crash after sending but before acknowledgment can produce a duplicate;
 * each email includes the stable feedback ID. */
export const deliverFeedback = (user?: typeof AuthUserId.Type) => Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sender = yield* FeedbackEmail;
  while (true) {
    const claim = crypto.randomUUID();
    const rows = yield* sql`WITH next AS (
      SELECT f.id FROM sophia.feedback f
      JOIN interview.active_participants a ON a.user_id = f.prospect_id AND a.mode = 'sophia'
      WHERE f.email_status = 'pending'
        AND ${user === undefined ? sql`TRUE` : sql`f.prospect_id = ${user}`}
        AND (f.email_claimed_at IS NULL OR f.email_claimed_at < (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '10 minutes')
      ORDER BY f.created_at, f.id LIMIT 1 FOR UPDATE OF f SKIP LOCKED
    ), claimed AS (
      UPDATE sophia.feedback f SET email_claim = ${claim}, email_claimed_at = (clock_timestamp() AT TIME ZONE 'UTC')
      FROM next WHERE f.id = next.id RETURNING f.id, f.prospect_id, f.explanation
    ) SELECT f.id, u.name, u.email, s.employer_project, f.explanation
      FROM claimed f JOIN auth.users u ON u.id = f.prospect_id
      LEFT JOIN sophia.prospect_state s ON s.prospect_id = f.prospect_id AND s.superseded_at IS NULL`;
    if (!rows.length) return;
    const row = yield* Schema.decodeUnknownEffect(Delivery)(rows[0]);
    const outcome = yield* sender.send({
      subject: "Sophia feedback",
      text: `Feedback ID: ${row.id}\nUser: ${row.name}\nEmail: ${row.email}\nEmployer/project: ${row.employer_project ?? "Not provided"}\n\n${row.explanation}`,
    }).pipe(Effect.tapError(() => sql`UPDATE sophia.feedback SET email_claim = NULL, email_claimed_at = NULL
      WHERE id = ${row.id} AND email_claim = ${claim}`.pipe(Effect.ignore)));
    yield* sql`UPDATE sophia.feedback SET email_status = ${outcome}, email_claim = NULL, email_claimed_at = NULL
      WHERE id = ${row.id} AND email_claim = ${claim}`;
  }
});
