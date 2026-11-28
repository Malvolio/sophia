import { SophiaMemoryStoreLive } from "../packages/worker/src/interview/sophia/store";
import { MatchMemoryStoreLive } from "../packages/worker/src/interview/match/store";
import { InterviewModesLive } from "../packages/worker/src/interview/modes";
import { PitchMemoryStoreLive } from "../packages/worker/src/interview/pitch/store";
import { reportFailure } from "@shared/diagnostics";
import { TranscriptError } from "@shared/transcripts";
import { SummaryLanguageModelLive } from "../packages/worker/src/transcripts/model";
import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  Application,
  applicationLayer,
} from "../packages/worker/src/application";
import { databaseLayer } from "../packages/worker/src/database/layer";
import { configLayer } from "../packages/worker/src/session";
import { SummaryModel, SummaryModelLive } from "../packages/worker/src/transcripts/analyzer";
import { insertionTrigger } from "../packages/worker/src/transcripts/run";
import { processInterviews } from "../packages/worker/src/transcripts/processing";
import { FeedbackEmailBun } from "../packages/worker/src/interview/sophia/email";

// One scoped pool serves all local requests and background work. Sharing this exact Layer
// in one ManagedRuntime lets Effect memoize it; Workers still use request-scoped connections.
const database = databaseLayer(process.env, true);
// Production .env uses yente.online; local Google sign-in must return locally.
const localBindings = { ...process.env, BETTER_AUTH_URL: process.env.DEV_AUTH_URL ?? "http://localhost:5173" };
const onInsert = insertionTrigger(() =>
  runtime.runPromise(
    processInterviews().pipe(
      Effect.asVoid,
      Effect.tapError(reportFailure("DevelopmentApi")),
      Effect.catch(() =>
        Effect.logWarning(
          "Interview summarizer unavailable; saved segments remain pending.",
        ),
      ),
    ),
  ),
);
const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    database,
    FeedbackEmailBun,
    InterviewModesLive.pipe(Layer.provide(SophiaMemoryStoreLive), Layer.provide(PitchMemoryStoreLive), Layer.provide(MatchMemoryStoreLive), Layer.provide(database)),
    applicationLayer(localBindings, onInsert, database),
    SummaryModelLive.pipe(Layer.provide(SummaryLanguageModelLive),
      Layer.provide(configLayer(process.env)),
      Layer.provide(FetchHttpClient.layer),
      Layer.catchTag("SessionError", () => Layer.succeed(SummaryModel, { generate: () => Effect.fail(new TranscriptError({ message: "Pitch analysis is not configured." })) })),
    ),
  ),
);
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 8787,
  fetch: (request) =>
    runtime.runPromise(
      Effect.flatMap(Application, (app) => app.handle(request)).pipe(
        Effect.tapError(reportFailure("DevelopmentApi")),
      Effect.catch(() =>
          Effect.succeed(
            Response.json(
              {
                message:
                  "Server configuration is unavailable. Check authentication, database, and OPENAI_API_KEY settings.",
              },
              { status: 503 },
            ),
          ),
        ),
      ),
    ),
});
console.log("Project Yente API: http://127.0.0.1:8787 (proxied from /api)");
// This child owns the API server and its scoped resources. The supervisor restarts
// the entire process so changes to server code and prompts are reloaded.
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  void server.stop(true).then(() => runtime.dispose()).finally(() => process.exit(0));
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
