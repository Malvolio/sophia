import type { InterviewModeName } from "./interview";
import { Schema } from "effect";
export const AuthUserId = Schema.NonEmptyString.pipe(Schema.brand("AuthUserId"));
export const ClientId = AuthUserId.pipe(Schema.brand("ClientId"));
export const PitcheeId = AuthUserId.pipe(Schema.brand("PitcheeId"));
export const SophiaProspectId = AuthUserId.pipe(Schema.brand("SophiaProspectId"));
/** Read projection of auth identity and independent mode participation; not a table. */
export const Participant = Schema.Struct({
  id: AuthUserId, name: Schema.String,
  client_id: Schema.NullOr(ClientId), pitchee_id: Schema.NullOr(PitcheeId),
  pitch_prompt: Schema.NullOr(Schema.String), sophia_id: Schema.NullOr(SophiaProspectId),
});
export type Participant = typeof Participant.Type;
export class ParticipantAccessError extends Schema.TaggedError<ParticipantAccessError>()("ParticipantAccessError", { message: Schema.String }) {}
export class ParticipantLookupError extends Schema.TaggedError<ParticipantLookupError>()("ParticipantLookupError", { message: Schema.String }) {}
/** Both browser and server authorize by active participant row, never by prompt text. */
const modeAccessErrors: Record<InterviewModeName, (user: Participant) => string | null> = {
  sophia: (user) => user.sophia_id === null ? "Your account is not provisioned for Sophia conversations." : null,
  pitch: (user) => user.pitchee_id === null ? "Your account is not provisioned for pitch conversations." : null,
  match: (user) => user.client_id === null ? "Your account is not provisioned for matchmaking consultations." : null,
};
export function participantAccessError(user: Participant | null, mode: InterviewModeName): string | null {
  return user ? modeAccessErrors[mode](user) : "Your account is unavailable. Please contact the administrator.";
}
