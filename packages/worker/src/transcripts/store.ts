import { reportFailure, withCause } from "@shared/diagnostics";
import type { AuthUserId } from "@shared/participant";
import type { LiveSessionId } from "@shared/voice-events";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TranscriptError, TranscriptRejected, type ConversationId, type StoredSegment, ConversationRef } from "@shared/transcripts";

export class TranscriptStore extends Context.Service<TranscriptStore, {
  create: (participant: typeof AuthUserId.Type, mode: string, openaiSession: typeof LiveSessionId.Type) => Effect.Effect<ConversationRef, TranscriptError>;
  close: (participant: typeof AuthUserId.Type, conversation: typeof ConversationId.Type) => Effect.Effect<boolean, TranscriptError | TranscriptRejected>;
  save: (participant: typeof AuthUserId.Type, segments: readonly StoredSegment[]) => Effect.Effect<number, TranscriptError | TranscriptRejected>;
}>()("TranscriptStore") {}
export const TranscriptStoreLive = Layer.effect(TranscriptStore, Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    create: (participant: typeof AuthUserId.Type, mode: string, openaiSession: typeof LiveSessionId.Type) => Effect.gen(function* () {
      const rows = yield* sql`INSERT INTO interview.conversations (user_id, mode, openai_session_id)
        SELECT ${participant}, ${mode}, ${openaiSession} FROM interview.active_participants
        WHERE user_id = ${participant} AND mode = ${mode} RETURNING id, user_id`;
      if (!rows.length) return yield* new TranscriptError({ message: "Mode access is unavailable." });
      return yield* Schema.decodeUnknownEffect(ConversationRef)(rows[0]);
    }).pipe(Effect.withSpan("TranscriptStore.create"), Effect.tapError(reportFailure("TranscriptStore.create")), Effect.mapError((cause) => withCause(new TranscriptError({ message: "Could not create the conversation record." }), cause))),
    close: (participant: typeof AuthUserId.Type, conversation: typeof ConversationId.Type) => Effect.gen(function* () {
      const rows = yield* sql`UPDATE interview.conversations SET closed_at = COALESCE(closed_at, clock_timestamp() AT TIME ZONE 'UTC') WHERE id = ${conversation} AND user_id = ${participant} AND deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM interview.active_participants a WHERE a.user_id = conversations.user_id AND a.mode = conversations.mode) RETURNING id`;
      if (!rows.length) return yield* new TranscriptRejected({ message: "Conversation is unavailable for this participant." });
      return true;
    }).pipe(Effect.tapError(reportFailure("TranscriptStore.close")), Effect.mapError((error) => error instanceof TranscriptRejected ? error : withCause(new TranscriptError({ message: "Conversation could not be closed. It will be retried." }), error))),
      save: (participant: typeof AuthUserId.Type, segments: readonly StoredSegment[]) => sql.withTransaction(Effect.gen(function* () {
      let inserted = 0;
      // Lock conversations in a stable order so multi-conversation retry batches cannot deadlock.
      for (const conversation of [...new Set(segments.map((s) => s.conversation_id))].sort()) {
        const rows = yield* sql`SELECT id FROM interview.conversations WHERE id = ${conversation} AND user_id = ${participant} AND deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM interview.active_participants a WHERE a.user_id = conversations.user_id AND a.mode = conversations.mode) FOR UPDATE`;
        if (!rows.length) return yield* new TranscriptRejected({ message: "Conversation is unavailable for this participant." });
        let added = 0;
        for (const s of segments.filter((s) => s.conversation_id === conversation)) {
          const rows = yield* sql`INSERT INTO interview.transcripts (id, conversation_id, sequence, created_at, event)
            VALUES (${s.id}, ${conversation}, ${s.sequence}, ${s.created_at}::timestamp, ${JSON.stringify(s.event)}::jsonb)
            ON CONFLICT DO NOTHING RETURNING id`;
          added += rows.length;
        }
        // Replayed acknowledgments do not reopen a summary or prolong inactivity.
        if (added > 0) yield* sql`UPDATE interview.conversations SET updated_at = (clock_timestamp() AT TIME ZONE 'UTC'), transcript_revision = transcript_revision + 1,
          summary_state = CASE WHEN summary_state = 'summarizing' THEN 'summarizing' ELSE 'awaiting-summary' END WHERE id = ${conversation}`;
        inserted += added;
      }
      return inserted;
    })).pipe(Effect.tapError(reportFailure("TranscriptStore.save")), Effect.mapError((error) => error instanceof TranscriptRejected ? error : withCause(new TranscriptError({ message: "Transcript could not be saved. It will be retried." }), error))),
  };
}));
