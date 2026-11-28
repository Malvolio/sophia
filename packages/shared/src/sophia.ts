import { Schema } from "effect";
import { TranscriptId } from "./transcripts";
const uuid = Schema.String.check(Schema.isUUID());
export const SophiaFeedbackId = uuid.pipe(Schema.brand("SophiaFeedbackId"));
export const ProspectStateId = uuid.pipe(Schema.brand("ProspectStateId"));
export const EmployerProject = Schema.String.check(Schema.isMaxLength(200));
const evidence = Schema.Array(TranscriptId).check(Schema.isMinLength(1));
const timestamp = Schema.Union([Schema.Date, Schema.String]);
const stateFields = { employer_project: Schema.NullOr(EmployerProject), notes: Schema.String, from_transcript: evidence };
export const ProspectState = Schema.Struct({
  id: ProspectStateId, ...stateFields, created_at: timestamp,
  superseded_at: Schema.NullOr(timestamp), supersedes: Schema.NullOr(ProspectStateId),
});
export const SophiaUpdates = Schema.Struct({
  state: Schema.NullOr(Schema.Struct({ id: Schema.NullOr(ProspectStateId), ...stateFields })),
  feedback: Schema.Array(Schema.Struct({ explanation: Schema.NonEmptyString, from_transcript: evidence })),
});
export type SophiaUpdates = typeof SophiaUpdates.Type;
export const SophiaMemory = Schema.Struct({
  prospect: Schema.Struct({ prompt: Schema.NullOr(Schema.String) }),
  state: Schema.NullOr(ProspectState),
  feedback: Schema.Array(Schema.Struct({
    id: SophiaFeedbackId, explanation: Schema.NonEmptyString, from_transcript: evidence,
    created_at: timestamp, response: Schema.NullOr(Schema.String),
  })),
});
export type SophiaMemory = typeof SophiaMemory.Type;
export const emptySophiaMemory: SophiaMemory = { prospect: { prompt: null }, state: null, feedback: [] };
