import { InterviewModeName } from "./interview";
import { LiveSessionId, LiveEventId } from "./voice-events";
export { LiveSessionId, LiveEventId, TranscriptDelta } from "./voice-events";
import { SaveSegments, TranscriptError, TranscriptRejected, CloseConversation, ConversationRef } from "./transcripts";
import { Participant, ParticipantAccessError, ParticipantLookupError } from "./participant";
import { Schema } from "effect";
import {
  HttpApi,
  HttpApiEndpoint,
  HttpApiGroup,
  HttpApiSchema,
} from "effect/http-api";

export const Sdp = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(65_536),
);
export const SessionMode = InterviewModeName;
export type SessionMode = typeof SessionMode.Type;
export const SessionOffer = Schema.Struct({ sdp: Sdp, mode: SessionMode });
export const VoiceSessionAnswer = Schema.Struct({
  session: Schema.Struct({ id: LiveSessionId }),
  transport: Schema.Struct({ type: Schema.Literal("webrtc"), sdp: Sdp }),
});
export const SessionAnswer = Schema.Struct({ ...VoiceSessionAnswer.fields, conversation: ConversationRef });
export type SessionAnswer = typeof SessionAnswer.Type;
export class SessionError extends Schema.TaggedError<SessionError>()(
  "SessionError",
  {
    message: Schema.String,
  },
) {}
export class AuthenticationError extends Schema.TaggedError<AuthenticationError>()("AuthenticationError", { message: Schema.String }) {}
export class AuthenticationUnavailableError extends Schema.TaggedError<AuthenticationUnavailableError>()("AuthenticationUnavailableError", { message: Schema.String }) {}
export class ConsultantApi extends HttpApi.make("ConsultantApi").add(
  HttpApiGroup.make("live").add(
    HttpApiEndpoint.get("participant", "/api/participant", {
      success: Schema.NullOr(Participant),
      error: [AuthenticationUnavailableError.pipe(HttpApiSchema.status(503)), AuthenticationError.pipe(HttpApiSchema.status(401)), ParticipantLookupError.pipe(HttpApiSchema.status(503))],
    }),
    HttpApiEndpoint.post("create", "/api/session", {
      payload: SessionOffer,
      success: SessionAnswer.pipe(HttpApiSchema.status(201)),
      error: [AuthenticationUnavailableError.pipe(HttpApiSchema.status(503)), ParticipantAccessError.pipe(HttpApiSchema.status(403)), ParticipantLookupError.pipe(HttpApiSchema.status(503)), SessionError.pipe(HttpApiSchema.status(502)), AuthenticationError.pipe(HttpApiSchema.status(401))],
    }),
    HttpApiEndpoint.post("closeConversation", "/api/conversations/close", {
      payload: CloseConversation, success: Schema.Struct({ closed: Schema.Boolean }),
      error: [AuthenticationUnavailableError.pipe(HttpApiSchema.status(503)), TranscriptError.pipe(HttpApiSchema.status(503)), TranscriptRejected.pipe(HttpApiSchema.status(409)), AuthenticationError.pipe(HttpApiSchema.status(401)), ParticipantAccessError.pipe(HttpApiSchema.status(403)), ParticipantLookupError.pipe(HttpApiSchema.status(503))],
    }),
    HttpApiEndpoint.post("saveTranscript", "/api/transcripts", {
      payload: SaveSegments, success: Schema.Struct({ inserted: Schema.Number }),
      error: [AuthenticationUnavailableError.pipe(HttpApiSchema.status(503)), TranscriptError.pipe(HttpApiSchema.status(503)), TranscriptRejected.pipe(HttpApiSchema.status(409)), AuthenticationError.pipe(HttpApiSchema.status(401)), ParticipantAccessError.pipe(HttpApiSchema.status(403)), ParticipantLookupError.pipe(HttpApiSchema.status(503))],
    }),
  ),
) {}

export const EventEnvelope = Schema.Struct({ type: Schema.String });
export const Started = Schema.Struct({
  type: Schema.Literal("session.started"),
  session: Schema.Struct({ id: LiveSessionId }),
});
export const Closed = Schema.Struct({
  type: Schema.Literal("session.closed"),
  reason: Schema.String,
});
export const Acknowledgment = Schema.Struct({
  type: Schema.String,
  client_event_id: Schema.optional(LiveEventId),
});
export const LiveError = Schema.Struct({
  type: Schema.Literal("error"),
  error: Schema.Struct({
    message: Schema.String,
    code: Schema.optional(Schema.NullOr(Schema.String)),
    client_event_id: Schema.optional(Schema.NullOr(LiveEventId)),
  }),
});
