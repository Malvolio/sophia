import { Schema } from "effect";
import { TranscriptId } from "./transcripts";
const uuid = Schema.String.check(Schema.isUUID());
const text = Schema.NullOr(Schema.String);
export const PitchSummaryId = uuid.pipe(Schema.brand("PitchSummaryId"));
export const PitchReferralId = uuid.pipe(Schema.brand("PitchReferralId"));
export const PitchFeedbackId = uuid.pipe(Schema.brand("PitchFeedbackId"));
/** IDs of stored interview.transcripts rows, including chunk rows, never event IDs. */
export const FromTranscripts = Schema.Array(TranscriptId).check(
  Schema.isMinLength(1),
);
export const PitchUpdates = Schema.Struct({
  summary: Schema.NullOr(
    Schema.Struct({
      id: Schema.NullOr(PitchSummaryId),
      notes: Schema.String,
      from_transcript: FromTranscripts,
    }),
  ),
  referrals: Schema.Array(
    Schema.Struct({
      id: Schema.NullOr(PitchReferralId),
      name: text,
      email: text,
      phone_number: text,
      explanation: text,
      from_transcript: FromTranscripts,
    }),
  ),
  feedback: Schema.Array(
    Schema.Struct({
      id: Schema.NullOr(PitchFeedbackId),
      explanation: Schema.String,
      from_transcript: FromTranscripts,
    }),
  ),
});
export type PitchUpdates = typeof PitchUpdates.Type;
const timestamp = Schema.Union([Schema.Date, Schema.String]);
const revision = {
  created_at: timestamp,
  superseded_at: Schema.NullOr(timestamp),
  from_transcript: FromTranscripts,
};
export const PitchMemory = Schema.Struct({
  summary: Schema.Array(
    Schema.Struct({ id: PitchSummaryId, notes: text, ...revision }),
  ),
  referrals: Schema.Array(
    Schema.Struct({
      id: PitchReferralId,
      name: text,
      email: text,
      phone_number: text,
      explanation: text,
      ...revision,
      followed_up_at: Schema.NullOr(timestamp),
    }),
  ),
  feedback: Schema.Array(
    Schema.Struct({
      id: PitchFeedbackId,
      explanation: text,
      ...revision,
      follow_up: text,
      followed_up_at: Schema.NullOr(timestamp),
    }),
  ),
});
export type PitchMemory = typeof PitchMemory.Type;
export const emptyPitchMemory: PitchMemory = {
  summary: [],
  referrals: [],
  feedback: [],
};
