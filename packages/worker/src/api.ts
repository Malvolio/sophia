import { TranscriptStore } from "./transcripts/store";
import { Participants } from "./participants/service";
import { ParticipantAccessError, participantAccessError, type AuthUserId } from "@shared/participant";
import { Context, Effect, Layer } from "effect";
import {
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";
import { HttpApiBuilder } from "effect/http-api";
import { ConsultantApi } from "@shared/live";
import { Authentication } from "./auth/service";
import { SessionGateway } from "./session";

export class TranscriptInserted extends Context.Service<TranscriptInserted, { notify: (userId: typeof AuthUserId.Type) => void }>()("TranscriptInserted") {}
const routes = HttpApiBuilder.group(ConsultantApi, "live", (handlers) =>
  Effect.gen(function* () {
    const gateway = yield* SessionGateway;
    const auth = yield* Authentication;
    const participants = yield* Participants;
    const store = yield* TranscriptStore;
    const inserted = yield* TranscriptInserted;
    const authorize = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      return yield* auth.requireSession(new Headers(request.headers));
    });
    return handlers.handle("participant", () => authorize.pipe(Effect.flatMap(participants.findByUser)))
    .handle("create", ({ payload }) => Effect.gen(function* () {
      const userId = yield* authorize;
      const participant = yield* participants.findByUser(userId);
      const error = participantAccessError(participant, payload.mode);
      if (error || !participant) return yield* new ParticipantAccessError({ message: error ?? "Participation required." });
      return yield* gateway.create(payload.sdp, payload.mode, participant);
    })).handle("closeConversation", ({ payload }) => Effect.gen(function* () {
      const participant = yield* authorize.pipe(Effect.flatMap(participants.findByUser));
      if (!participant || payload.user_id !== participant.id) return yield* new ParticipantAccessError({ message: "Participation required." });
      const closed = yield* store.close(participant.id, payload.conversation_id);
      yield* Effect.sync(() => inserted.notify(participant.id));
      return { closed };
    })).handle("saveTranscript", ({ payload }) => Effect.gen(function* () {
      const participant = yield* authorize.pipe(Effect.flatMap(participants.findByUser));
      if (!participant || payload.user_id !== participant.id) return yield* new ParticipantAccessError({ message: "Participation required." });
      const count = yield* store.save(participant.id, payload.segments);
      if (count > 0) yield* Effect.sync(() => inserted.notify(participant.id));
      return { inserted: count };
    }));
  }),
);
export const apiLayer = HttpApiBuilder.layer(ConsultantApi).pipe(
  Layer.provide(routes),
);
const noCache = HttpRouter.middleware((app) =>
  app.pipe(
    Effect.map(HttpServerResponse.setHeader("Cache-Control", "no-store")),
  ),
);
export const makeApi = (gateway: Layer.Layer<SessionGateway | Authentication | Participants | TranscriptStore | TranscriptInserted>) =>
  HttpRouter.toWebHandler(
    apiLayer.pipe(
      Layer.provide(gateway),
      Layer.provide(HttpServer.layerServices),
      Layer.provide(noCache.layer),
    ),
    { disableLogger: true },
  );
