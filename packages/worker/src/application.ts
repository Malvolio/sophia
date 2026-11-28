import { SophiaMemoryStoreLive } from "./interview/sophia/store";
import { MatchMemoryStoreLive } from "./interview/match/store";
import { InterviewModesLive } from "./interview/modes";
import { PitchMemoryStoreLive } from "./interview/pitch/store";
import { Context, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { SqlClient } from "effect/sql";
import { Authentication, authenticationLayer } from "./auth/service";
import { databaseLayer } from "./database/layer";
import { Participants, ParticipantsLive } from "./participants/service";
import { TranscriptStore, TranscriptStoreLive } from "./transcripts/store";
import { makeApi, TranscriptInserted } from "./api";
import { configLayer, SessionGateway, SessionGatewayLive } from "./session";

export class Application extends Context.Service<Application, {
  handle: (request: Request) => Effect.Effect<Response>;
}>()("Application") {}
export const ApplicationLive = Layer.effect(Application, Effect.gen(function* () {
  const context = yield* Effect.context<Authentication | Participants | TranscriptStore | SessionGateway | TranscriptInserted>();
  const auth = Context.get(context, Authentication);
  const api = yield* Effect.acquireRelease(
    Effect.sync(() => makeApi(Layer.succeedContext(context))),
    (api) => Effect.promise(() => api.dispose()),
  );
  return { handle: (request: Request) => new URL(request.url).pathname.startsWith("/api/auth/")
    ? auth.handle(request).pipe(Effect.catch(() => Effect.succeed(Response.json({ message: "Authentication is temporarily unavailable. Please try again." }, { status: 503, headers: { "Cache-Control": "no-store" } }))))
    : Effect.promise(() => api.handler(request)),
  };
}));
/** Configuration failure disables only the AI capability, not participation or delivery. */
export const sessionGatewayLayer = (bindings: unknown) => SessionGatewayLive.pipe(
  Layer.provide(configLayer(bindings)), Layer.provide(FetchHttpClient.layer),
  Layer.catchTag("SessionError", (error) => Layer.succeed(SessionGateway, { create: () => Effect.fail(error) })),
);
/** Bun retains this Layer for the server lifetime. Workers build it inside each request scope. */
export const applicationLayer = (bindings: unknown, onInsert: typeof TranscriptInserted.Service.notify = () => {}, database: Layer.Layer<SqlClient.SqlClient, unknown> = databaseLayer(bindings)) => {
  const auth = authenticationLayer(bindings, database);
  const domain = Layer.mergeAll(ParticipantsLive, TranscriptStoreLive).pipe(Layer.provide(database));
  const modes = InterviewModesLive.pipe(Layer.provide(SophiaMemoryStoreLive), Layer.provide(PitchMemoryStoreLive), Layer.provide(MatchMemoryStoreLive), Layer.provide(database));
  const gateway = sessionGatewayLayer(bindings).pipe(Layer.provide(domain), Layer.provide(modes));
  return ApplicationLive.pipe(Layer.provide(Layer.mergeAll(auth, domain, gateway, Layer.succeed(TranscriptInserted, { notify: onInsert }))));
};
