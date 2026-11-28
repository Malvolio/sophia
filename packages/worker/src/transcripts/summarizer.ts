import { AuthUserId } from "@shared/participant";
import { ConversationId, StoredSegment, expandTranscriptChunks } from "@shared/transcripts";
import { reportFailure } from "@shared/diagnostics";
import { Cause, Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { SummaryModel } from "./analyzer";
import { InterviewModes } from "../interview/modes";

const ParticipantRow = Schema.Struct({ user_id: AuthUserId });
const Claim = Schema.Struct({ id: ConversationId, transcript_revision: Schema.Number, summary_attempt: Schema.Number });

/** One snapshot of all eligible pending conversations for a user/mode per LLM call.
 * Claims are durable; no transaction or row lock spans the external LLM call. */
export const summarizeForUser = (userId?: typeof AuthUserId.Type) => Effect.gen(function* () {
  let recheck = false;
  const sql = yield* SqlClient.SqlClient;
  const model = yield* SummaryModel;
  const modes = yield* InterviewModes;
  for (const mode of Object.values(modes)) {
    if (!mode.summarizationEnabled) continue;
    const ready = yield* sql`SELECT DISTINCT c.user_id FROM interview.conversations c
      JOIN interview.active_participants a ON a.user_id = c.user_id AND a.mode = c.mode
      WHERE c.mode = ${mode.modeName} AND c.summary_state = 'awaiting-summary'
        AND ${userId === undefined ? sql`TRUE` : sql`c.user_id = ${userId}`}
        AND c.deleted_at IS NULL
        AND (c.closed_at IS NOT NULL OR c.updated_at <= (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '10 minutes')
      ORDER BY c.user_id`.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ParticipantRow))));
    for (const { user_id: participant } of ready) yield* Effect.gen(function* () {
      const claims = yield* sql.withTransaction(Effect.gen(function* () {
        // Serializes claims/reset for this participant, including independent workers.
        yield* sql`SELECT id FROM auth.users WHERE id = ${participant} FOR UPDATE`;
        const rows = yield* sql`UPDATE interview.conversations c SET summary_state = 'summarizing',
          summary_attempt = summary_attempt + 1, summary_error = NULL
          WHERE c.user_id = ${participant} AND c.mode = ${mode.modeName}
            AND c.summary_state = 'awaiting-summary' AND c.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM interview.active_participants a
              WHERE a.user_id = c.user_id AND a.mode = c.mode)
            AND (c.closed_at IS NOT NULL OR c.updated_at <= (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '10 minutes')
            AND NOT EXISTS (SELECT 1 FROM interview.conversations busy WHERE busy.user_id = c.user_id
              AND busy.mode = c.mode AND busy.summary_state = 'summarizing' AND busy.deleted_at IS NULL)
          RETURNING id, transcript_revision, summary_attempt`;
        return yield* Schema.decodeUnknownEffect(Schema.Array(Claim))(rows);
      }));
      if (!claims.length) return;
      const ids = claims.map((claim) => claim.id).sort();
      yield* Effect.gen(function* () {
        const history = yield* sql`SELECT t.id, t.conversation_id, t.sequence,
          to_char(t.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at, t.event
          FROM interview.transcripts t JOIN interview.conversations c ON c.id = t.conversation_id
          WHERE ${sql.in("t.conversation_id", ids)} AND t.deleted_at IS NULL
          ORDER BY c.created_at, c.id, t.sequence, t.id`
          .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(StoredSegment))), Effect.map(expandTranscriptChunks));
        const json = history.length ? yield* model.generate({
          prompt: yield* mode.prepareSummarizerPrompt(participant, history),
          schema: mode.resultsSchema, objectName: mode.resultObjectName,
        }) : undefined;
        yield* sql.withTransaction(Effect.gen(function* () {
          yield* sql`SELECT id FROM auth.users WHERE id = ${participant} FOR UPDATE`;
          const rows = yield* sql`SELECT c.id, c.transcript_revision, c.summary_attempt FROM interview.conversations c
            JOIN interview.active_participants a ON a.user_id = c.user_id AND a.mode = c.mode
            WHERE ${sql.in("c.id", ids)} AND c.summary_state = 'summarizing'
              AND c.deleted_at IS NULL
            ORDER BY c.id FOR UPDATE OF c`;
          const current = yield* Schema.decodeUnknownEffect(Schema.Array(Claim))(rows);
          const valid = current.length === claims.length && claims.every((claim) => current.some((row) =>
            row.id === claim.id && row.summary_attempt === claim.summary_attempt && row.transcript_revision === claim.transcript_revision));
          if (!valid) {
            // Requeue the entire still-owned batch: none of its JSON was committed.
            for (const claim of claims) yield* sql`UPDATE interview.conversations SET summary_state = 'awaiting-summary'
              WHERE id = ${claim.id} AND summary_state = 'summarizing' AND summary_attempt = ${claim.summary_attempt}`;
            return;
          }
          if (json !== undefined) yield* mode.saveSummaryResults(participant, json, [...new Set(history.map((fragment) => fragment.id))]);
          yield* sql`UPDATE interview.conversations SET summary_state = 'summarized', summary_error = NULL WHERE ${sql.in("id", ids)}`;
        }));
        // A notification delivered during our claim may have found us busy. Drain
        // any newly eligible or revision-requeued work with a fresh queue delivery.
        recheck = true;
      }).pipe(Effect.tapCause(() => Effect.forEach(claims, (claim) => sql`UPDATE interview.conversations
        SET summary_error = 'Summary failed or was interrupted; inspect logs and reset manually.'
        WHERE id = ${claim.id} AND summary_state = 'summarizing' AND summary_attempt = ${claim.summary_attempt}`,
        { discard: true }).pipe(Effect.tapError(reportFailure("Summary.recordFailure")), Effect.ignore)));
    }).pipe(Effect.tapCause((cause) => reportFailure("Summary.processUser")(Cause.squash(cause))),
      Effect.catchCause((cause) => Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.void));
  }
  return recheck;
}).pipe(Effect.withSpan("Summary.processPending"));

export const summarizePending = summarizeForUser().pipe(Effect.asVoid);

/** The hourly sweep only discovers work; each user's LLM call gets its own delivery. */
export const pendingSummaryUsers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const modes = yield* InterviewModes;
  const enabled = Object.values(modes).filter((mode) => mode.summarizationEnabled).map((mode) => mode.modeName);
  if (!enabled.length) return [];
  const rows = yield* sql`SELECT DISTINCT c.user_id FROM interview.conversations c
    JOIN interview.active_participants a ON a.user_id = c.user_id AND a.mode = c.mode
    WHERE ${sql.in("c.mode", enabled)} AND c.summary_state = 'awaiting-summary'
      AND c.deleted_at IS NULL
      AND (c.closed_at IS NOT NULL OR c.updated_at <= (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '10 minutes')
      AND NOT EXISTS (SELECT 1 FROM interview.conversations busy WHERE busy.user_id = c.user_id
        AND busy.mode = c.mode AND busy.summary_state = 'summarizing' AND busy.deleted_at IS NULL)
    ORDER BY c.user_id`.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ParticipantRow))));
  return rows.map((row) => row.user_id);
});

/** Reset the entire user/mode batch. Attempts fence every late result from it. */
export const resetSummary = (id: typeof ConversationId.Type) => Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(Effect.gen(function* () {
    const owners = yield* sql`SELECT user_id FROM interview.conversations WHERE id = ${id} AND deleted_at IS NULL`
      .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(ParticipantRow))));
    if (!owners.length) return false;
    yield* sql`SELECT id FROM auth.users WHERE id = ${owners[0]!.user_id} FOR UPDATE`;
    const rows = yield* sql`UPDATE interview.conversations c SET summary_state = 'awaiting-summary',
      summary_attempt = c.summary_attempt + 1, summary_error = NULL
      FROM interview.conversations target WHERE target.id = ${id} AND target.summary_state = 'summarizing'
        AND target.deleted_at IS NULL AND c.user_id = target.user_id AND c.mode = target.mode
        AND c.summary_state = 'summarizing' AND c.deleted_at IS NULL RETURNING c.id`;
    return rows.length > 0;
  }));
}).pipe(Effect.withSpan("Summary.reset"));
