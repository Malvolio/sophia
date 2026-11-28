import { AuthUserId } from "@shared/participant";
import { SophiaMemory, ProspectState, type SophiaUpdates } from "@shared/sophia";
import { TranscriptError, TranscriptId } from "@shared/transcripts";
import { withCause } from "@shared/diagnostics";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

const requireProspect = (user: typeof AuthUserId.Type) => Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT s.prompt FROM sophia.prospect s
    JOIN auth.users u ON u.id = s.id WHERE s.id = ${user} AND s.deleted_at IS NULL AND u.deleted_at IS NULL`;
  if (!rows[0]) return yield* new TranscriptError({ message: "Sophia access is unavailable." });
  return yield* Schema.decodeUnknownEffect(Schema.Struct({ prompt: Schema.NullOr(Schema.String) }))(rows[0]);
});
const currentState = (user: typeof AuthUserId.Type) => Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT id, employer_project, notes, from_transcript, created_at, superseded_at, supersedes
    FROM sophia.prospect_state WHERE prospect_id = ${user} AND superseded_at IS NULL`;
  return rows[0] ? yield* Schema.decodeUnknownEffect(ProspectState)(rows[0]) : null;
});
export const readSophiaMemory = (user: typeof AuthUserId.Type) => Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const prospect = yield* requireProspect(user);
  const state = yield* currentState(user);
  const feedback = yield* sql`SELECT id, explanation, from_transcript, created_at, response
    FROM sophia.feedback WHERE prospect_id = ${user} ORDER BY created_at, id`;
  return yield* Schema.decodeUnknownEffect(SophiaMemory)({ prospect, state, feedback });
});
export const applySophiaUpdates = (user: typeof AuthUserId.Type, changes: SophiaUpdates, sources: readonly (typeof TranscriptId.Type)[]) => Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    yield* sql`SELECT id FROM auth.users WHERE id = ${user} FOR UPDATE`;
    yield* requireProspect(user);
    const state = yield* currentState(user);
    const batch = new Set<string>(sources);
    const validateEvidence = (ids: readonly (typeof TranscriptId.Type)[], prior: readonly string[]) => Effect.gen(function* () {
      const unique = [...new Set(ids)];
      if (!unique.some((id) => batch.has(id)) || unique.some((id) => !batch.has(id) && !prior.includes(id)))
        return yield* new TranscriptError({ message: "Sophia results must cite supplied transcript evidence." });
      const rows = yield* sql`SELECT t.id FROM interview.transcripts t JOIN interview.conversations c ON c.id = t.conversation_id
        WHERE ${sql.in("t.id", unique)} AND c.user_id = ${user} AND c.mode = 'sophia' AND c.deleted_at IS NULL AND t.deleted_at IS NULL`;
      if (rows.length !== unique.length) return yield* new TranscriptError({ message: "Invalid Sophia transcript evidence." });
      return sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(unique)}::jsonb)::uuid)`;
    });
    if (changes.state) {
      if (changes.state.id !== (state?.id ?? null)) return yield* new TranscriptError({ message: "Invalid or superseded Sophia state target." });
      const evidence = yield* validateEvidence(changes.state.from_transcript, state?.from_transcript ?? []);
      if (state) yield* sql`UPDATE sophia.prospect_state SET superseded_at = CURRENT_TIMESTAMP WHERE id = ${state.id}`;
      yield* sql`INSERT INTO sophia.prospect_state (prospect_id, employer_project, notes, from_transcript, supersedes)
        VALUES (${user}, ${changes.state.employer_project}, ${changes.state.notes}, ${evidence}, ${changes.state.id})`;
    }
    for (const entry of changes.feedback) {
      const evidence = yield* validateEvidence(entry.from_transcript, []);
      // Immutable dispatch records: exact repeats are harmless; semantic deduplication
      // is the Summarizer's responsibility using the full saved feedback history.
      yield* sql`INSERT INTO sophia.feedback (prospect_id, explanation, from_transcript)
        SELECT ${user}, ${entry.explanation}, ${evidence} WHERE NOT EXISTS (
          SELECT 1 FROM sophia.feedback WHERE prospect_id = ${user} AND explanation = ${entry.explanation}
            AND from_transcript @> ${evidence} AND from_transcript <@ ${evidence}
        )`;
    }
  }));
});
export class SophiaMemoryStore extends Context.Service<SophiaMemoryStore, {
  read: (user: typeof AuthUserId.Type) => Effect.Effect<SophiaMemory, TranscriptError>;
}>()("SophiaMemoryStore") {}
export const SophiaMemoryStoreLive = Layer.effect(SophiaMemoryStore, Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return { read: (user: typeof AuthUserId.Type) => readSophiaMemory(user).pipe(
    Effect.provideService(SqlClient.SqlClient, sql),
    Effect.mapError((cause) => withCause(new TranscriptError({ message: "Sophia memory is unavailable." }), cause)),
  ) };
}));
