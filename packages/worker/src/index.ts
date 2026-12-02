export { TelephoneCall } from "./telephone/controller";
import { handleTelephoneRequest } from "./telephone/http";
import { feedbackEmailCloudflare } from "./interview/sophia/email";
import { reportFailure } from "@shared/diagnostics";
import { Effect, Layer } from "effect";
import type { ExecutionContext, MessageBatch } from "@cloudflare/workers-types";
import type { TranscriptInserted } from "./api";
import { Authentication, authenticationLayer } from "./auth/service";
import { Application, applicationLayer } from "./application";
import { summaryJobsLayer } from "./transcripts/run";
import { consumeSummaryMessages, enqueueSummary, enqueueSummarySweep, summaryQueueLayer } from "./transcripts/queue";

// Workers retain no database sockets across invocations; Hyperdrive pools upstream connections.
export const handleRequest = (request: Request, bindings: unknown, onInsert: typeof TranscriptInserted.Service.notify = () => {}): Promise<Response> =>
  new URL(request.url).pathname.startsWith("/api/telephone/")
    ? typeof bindings === "object" && bindings !== null && "TELEPHONE_ENABLED" in bindings && bindings.TELEPHONE_ENABLED === "true"
      ? handleTelephoneRequest(request, bindings).catch(() => new Response("Telephone unavailable", { status: 503 }))
      : Promise.resolve(new Response("Not found", { status: 404 }))
    : new URL(request.url).pathname.startsWith("/api/auth/")
    ? Effect.runPromise(Effect.flatMap(Authentication, (auth) => auth.handle(request)).pipe(
      Effect.provide(authenticationLayer(bindings)),
      Effect.tapError(reportFailure("index")),
    Effect.catch(() => Effect.succeed(Response.json({ message: "Authentication is temporarily unavailable. Please try again." }, { status: 503 }))),
    ))
    : Effect.runPromise(Effect.flatMap(Application, (app) => app.handle(request)).pipe(
    Effect.provide(applicationLayer(bindings, onInsert)),
    Effect.tapError(reportFailure("index")),
    Effect.catch(() => Effect.succeed(Response.json({
      _tag: "SessionError",
      message: "Server configuration is unavailable. Check authentication, database, and OPENAI_API_KEY settings.",
    }, { status: 503, headers: { "Cache-Control": "no-store" } }))),
  ));
export default {
  fetch: (request: Request, bindings: unknown, ctx: Pick<ExecutionContext, "waitUntil">) => handleRequest(request, bindings, (userId) => {
    ctx.waitUntil(Effect.runPromise(enqueueSummary(userId).pipe(
      Effect.provide(summaryQueueLayer(bindings)),
      Effect.tapError(reportFailure("SummaryQueue.enqueue")),
      // Transcripts have committed. The hourly sweep recovers missed notifications.
      Effect.catch(() => Effect.void),
    )));
  }),
  scheduled: (_event: unknown, bindings: unknown, ctx: Pick<ExecutionContext, "waitUntil">) => ctx.waitUntil(Effect.runPromise(enqueueSummarySweep.pipe(
    Effect.provide(summaryQueueLayer(bindings)), Effect.tapError(reportFailure("SummaryQueue.scheduled")),
  ))),
  queue: (batch: MessageBatch<unknown>, bindings: unknown) => Effect.runPromise(consumeSummaryMessages(batch).pipe(
    Effect.provide(Layer.mergeAll(summaryQueueLayer(bindings), summaryJobsLayer(bindings, feedbackEmailCloudflare(bindings)))),
    Effect.tapError(reportFailure("SummaryQueue.entrypoint")),
  )),
};
