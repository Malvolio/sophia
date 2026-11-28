import { reportFailure, withCause } from "@shared/diagnostics";
import { TranscriptStore } from "./transcripts/store";
import type { Participant } from "@shared/participant";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { SessionAnswer, VoiceSessionAnswer, SessionError, type SessionMode } from "@shared/live";
import { sessionConfiguration } from "./instructions";
import { InterviewModes } from "./interview/modes";

export class OpenAiConfig extends Context.Service<OpenAiConfig, { readonly key: Redacted.Redacted<string> }>()("OpenAiConfig") {}
const ConfigSchema = Schema.Struct({ OPENAI_API_KEY: Schema.RedactedFromValue(Schema.NonEmptyString) });
export const configLayer = (bindings: unknown) => Layer.effect(OpenAiConfig,
  Schema.decodeUnknownEffect(ConfigSchema)(bindings).pipe(
    Effect.map(({ OPENAI_API_KEY }) => ({ key: OPENAI_API_KEY })),
    Effect.tapError(reportFailure("OpenAiConfig.construct")), Effect.mapError((cause) => withCause(new SessionError({ message: "Set OPENAI_API_KEY on the server to start a conversation." }), cause)),
  ),
);
export class SessionGateway extends Context.Service<SessionGateway, {
  readonly create: (sdp: string, mode: SessionMode, participant: Participant) => Effect.Effect<SessionAnswer, SessionError>;
}>()("SessionGateway") {}
export const SessionGatewayLive = Layer.effect(SessionGateway, Effect.gen(function* () {
  const { key } = yield* OpenAiConfig;
  const client = yield* HttpClient.HttpClient;
  const store = yield* TranscriptStore;
  const modes = yield* InterviewModes;
  return {
    create: (sdp: string, mode: SessionMode, participant: Participant) => Effect.gen(function* () {
    const prompt = yield* modes[mode].prepareConsultantPrompt(participant);
    const request = yield* HttpClientRequest.post("https://api.openai.com/v1/live/sessions").pipe(
      HttpClientRequest.setHeader("Authorization", `Bearer ${Redacted.value(key)}`),
      HttpClientRequest.bodyJson({ session: sessionConfiguration(prompt), transport: { type: "webrtc", sdp } }),
    );
    const response = yield* client.execute(request);
    if (response.status < 200 || response.status >= 300) {
      return yield* new SessionError({ message: response.status === 401 || response.status === 403
        ? "OpenAI rejected the server credential or GPT-Live access. Check the project's API key and model access."
        : `OpenAI could not create the Live session (HTTP ${response.status}). Please try again.` });
    }
    const answer = yield* HttpClientResponse.schemaBodyJson(VoiceSessionAnswer)(response);
    const conversation = yield* store.create(participant.id, modes[mode].modeName, answer.session.id);
    return { session: answer.session, transport: answer.transport, conversation };
  }).pipe(
    Effect.withSpan("SessionGateway.create"), Effect.timeout("25 seconds"),
    Effect.tapError(reportFailure("SessionGateway.create")),
    Effect.mapError((error) => error instanceof SessionError ? error : withCause(new SessionError({ message: "Could not establish the OpenAI Live session. Check the server connection and try again." }), error)),
  ) };
}));
