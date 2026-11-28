import { TranscriptDelta } from "./voice-events";
import { AuthUserId } from "./participant";
import { Schema } from "effect";
const uuid = Schema.String.check(Schema.isUUID());
export const TranscriptId = uuid.pipe(Schema.brand("TranscriptId"));
export const ConversationId = uuid.pipe(Schema.brand("ConversationId"));
export const Segment = Schema.Struct({
  id: TranscriptId,
  conversation_id: ConversationId,
  created_at: Schema.String.check(Schema.makeFilter((s) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(s) && Number.isFinite(Date.parse(s)))),
  sequence: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
  event: TranscriptDelta,
});
export type Segment = typeof Segment.Type;
/** A durable storage chunk, not a conversational turn. Keep the original events. */
export const TranscriptChunkEvent = Schema.Struct({
  type: Schema.Literal("transcript.chunk"),
  events: Schema.Array(TranscriptDelta).check(
    Schema.isMinLength(1), Schema.isMaxLength(1000),
    Schema.makeFilter((events) => JSON.stringify(events).length <= 96000),
  ),
});
export const TranscriptChunk = Schema.Struct({ ...Segment.fields, event: TranscriptChunkEvent });
export type TranscriptChunk = typeof TranscriptChunk.Type;
/** Accept existing rows and browser outboxes as well as new chunks. */
export const StoredSegment = Schema.Union([Segment, TranscriptChunk]);
export type StoredSegment = typeof StoredSegment.Type;
/** Input is ordered by conversation, then storage sequence. The fragment sequence
 * is normalized per conversation; id still identifies its source database row. */
export function expandTranscriptChunks(rows: readonly StoredSegment[]): Segment[] {
  const sequences = new Map<typeof ConversationId.Type, number>();
  return rows.flatMap((row) => {
    const events = row.event.type === "transcript.chunk" ? row.event.events : [row.event];
    return events.map((event) => {
      const sequence = sequences.get(row.conversation_id) ?? 0;
      sequences.set(row.conversation_id, sequence + 1);
      return { ...row, sequence, event };
    });
  });
}
export const ConversationRef = Schema.Struct({ id: ConversationId, user_id: AuthUserId });
export type ConversationRef = typeof ConversationRef.Type;
export const CloseConversation = Schema.Struct({ user_id: AuthUserId, conversation_id: ConversationId });
export const SaveSegments = Schema.Struct({ user_id: AuthUserId, segments: Schema.Array(StoredSegment).check(Schema.isMinLength(1), Schema.isMaxLength(100)) });
export class TranscriptError extends Schema.TaggedError<TranscriptError>()("TranscriptError", { message: Schema.String }) {}
export class TranscriptRejected extends Schema.TaggedError<TranscriptRejected>()("TranscriptRejected", { message: Schema.String }) {}
