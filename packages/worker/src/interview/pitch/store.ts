import { withCause } from "@shared/diagnostics";
import { PitcheeId, type AuthUserId } from "@shared/participant";
import { PitchMemory, type PitchUpdates } from "@shared/pitch";
import { TranscriptError, type TranscriptId } from "@shared/transcripts";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
/** Pitch records belong to a pitchee; shared orchestration supplies an auth identity. */
const requirePitchee = (user: typeof AuthUserId.Type) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql`SELECT p.id FROM pitch.pitchees p JOIN auth.users u ON u.id = p.id
    WHERE p.id = ${user} AND p.deleted_at IS NULL AND u.deleted_at IS NULL`;
    if (!rows.length)
      return yield* new TranscriptError({
        message: "Pitch participation is unavailable.",
      });
    return yield* Schema.decodeUnknownEffect(PitcheeId)(rows[0]!.id);
  });
export const readMemory = (participant: typeof AuthUserId.Type) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const pitchee = yield* requirePitchee(participant);
    return yield* Schema.decodeUnknownEffect(PitchMemory)({
      summary:
        yield* sql`SELECT id, notes, created_at, superseded_at, from_transcript FROM pitch.summary WHERE pitchee_id = ${pitchee} AND superseded_at IS NULL`,
      referrals:
        yield* sql`SELECT id, name, email, phone_number, explanation, created_at, superseded_at, from_transcript, followed_up_at FROM pitch.referrals WHERE pitchee_id = ${pitchee} AND superseded_at IS NULL ORDER BY created_at, id`,
      feedback:
        yield* sql`SELECT id, explanation, created_at, superseded_at, from_transcript, follow_up, followed_up_at FROM pitch.feedback WHERE pitchee_id = ${pitchee} AND superseded_at IS NULL ORDER BY created_at, id`,
    });
  });
/** The mode owns evidence validation and append-only domain revisions. */
export const applyUpdates = (
  participant: typeof AuthUserId.Type,
  changes: PitchUpdates,
  fromTranscripts: readonly (typeof TranscriptId.Type)[],
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT id FROM auth.users WHERE id = ${participant} FOR UPDATE`;
        const pitchee = yield* requirePitchee(participant);
        const batch = new Set<string>(fromTranscripts);
        for (const table of ["summary", "referrals", "feedback"] as const) {
          const entries =
            table === "summary"
              ? changes.summary === null
                ? []
                : [changes.summary]
              : changes[table];
          for (const entry of entries) {
            const target =
              entry.id === null
                ? undefined
                : (yield* sql<{ from_transcript: string[] }>`
          SELECT * FROM ${sql(`pitch.${table}`)} WHERE id = ${entry.id} AND pitchee_id = ${pitchee} AND superseded_at IS NULL FOR UPDATE`)[0];
            if (entry.id !== null && !target)
              return yield* new TranscriptError({
                message: `Invalid or superseded ${table} target.`,
              });
            if (
              table === "summary" &&
              entry.id === null &&
              (yield* sql`SELECT id FROM pitch.summary WHERE pitchee_id = ${pitchee} AND superseded_at IS NULL`)
                .length
            )
              return yield* new TranscriptError({
                message: "A current summary must be explicitly superseded.",
              });
            const ids = [...new Set(entry.from_transcript)];
            const historical = new Set(target?.from_transcript ?? []);
            if (
              !ids.some((id) => batch.has(id)) ||
              ids.some((id) => !batch.has(id) && !historical.has(id))
            )
              return yield* new TranscriptError({
                message: "Results must cite supplied transcript evidence.",
              });
            const sources =
              yield* sql`SELECT t.id FROM interview.transcripts t JOIN interview.conversations c ON c.id = t.conversation_id
          WHERE ${sql.in("t.id", ids)} AND c.user_id = ${participant} AND c.mode = 'pitch' AND c.deleted_at IS NULL AND t.deleted_at IS NULL`;
            if (sources.length !== ids.length)
              return yield* new TranscriptError({
                message: "Invalid transcript evidence.",
              });
            const evidence = sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;
            if (entry.id !== null)
              yield* sql`UPDATE ${sql(`pitch.${table}`)} SET superseded_at = CURRENT_TIMESTAMP WHERE id = ${entry.id}`;
            if ("notes" in entry)
              yield* sql`INSERT INTO pitch.summary (pitchee_id, notes, from_transcript, supersedes)
          VALUES (${pitchee}, ${entry.notes}, ${evidence}, ${entry.id})`;
            else if ("name" in entry)
              yield* sql`INSERT INTO pitch.referrals (pitchee_id, name, email, phone_number, explanation, from_transcript, supersedes, followed_up_at)
          VALUES (${pitchee}, ${entry.name}, ${entry.email}, ${entry.phone_number}, ${entry.explanation}, ${evidence}, ${entry.id}, (SELECT followed_up_at FROM pitch.referrals WHERE id = ${entry.id}))`;
            else
              yield* sql`INSERT INTO pitch.feedback (pitchee_id, explanation, from_transcript, supersedes, follow_up, followed_up_at)
          VALUES (${pitchee}, ${entry.explanation}, ${evidence}, ${entry.id}, (SELECT follow_up FROM pitch.feedback WHERE id = ${entry.id}), (SELECT followed_up_at FROM pitch.feedback WHERE id = ${entry.id}))`;
          }
        }
      }),
    );
  });

export class PitchMemoryStore extends Context.Service<
  PitchMemoryStore,
  {
    read: (
      participant: typeof AuthUserId.Type,
    ) => Effect.Effect<PitchMemory, TranscriptError>;
  }
>()("PitchMemoryStore") {}
export const PitchMemoryStoreLive = Layer.effect(
  PitchMemoryStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return {
      read: (participant: typeof AuthUserId.Type) =>
        readMemory(participant).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError((cause) =>
            withCause(
              new TranscriptError({ message: "Pitch memory is unavailable." }),
              cause,
            ),
          ),
        ),
    };
  }),
);
