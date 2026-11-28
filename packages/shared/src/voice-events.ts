import { Schema } from "effect";
export const LiveSessionId = Schema.NonEmptyString.pipe(
  Schema.brand("LiveSessionId"),
);
export const LiveEventId = Schema.NonEmptyString.pipe(
  Schema.brand("LiveEventId"),
);
const Milliseconds = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(0),
);
export const TranscriptDelta = Schema.Struct({
  type: Schema.Literals([
    "session.input_transcript.delta",
    "session.output_transcript.delta",
  ]),
  event_id: LiveEventId,
  delta: Schema.String.check(Schema.isMaxLength(16000)),
  start_ms: Milliseconds,
  end_ms: Milliseconds,
}).check(Schema.makeFilter((e) => e.end_ms >= e.start_ms));
export type TranscriptDelta = typeof TranscriptDelta.Type;
