import { SophiaMemoryStoreLive } from "../interview/sophia/store";
import { MatchMemoryStoreLive } from "../interview/match/store";
import { InterviewModesLive } from "../interview/modes";
import { PitchMemoryStoreLive } from "../interview/pitch/store";
import { SummaryLanguageModelLive } from "./model";
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { databaseLayer } from "../database/layer";
import { configLayer } from "../session";
import { SummaryModelLive } from "./analyzer";
import { processInterviews, pendingInterviewUsers } from "./processing";
import { FeedbackEmailBun, type FeedbackEmail } from "../interview/sophia/email";
import { SummaryJobs } from "./queue";
import { reportFailure } from "@shared/diagnostics";
export const summaryJobsLayer = (bindings: unknown, email: Layer.Layer<FeedbackEmail, unknown>) => {
  const database = databaseLayer(bindings);
  const modes = InterviewModesLive.pipe(Layer.provide(SophiaMemoryStoreLive), Layer.provide(PitchMemoryStoreLive), Layer.provide(MatchMemoryStoreLive), Layer.provide(database));
  const model = SummaryModelLive.pipe(
    Layer.provide(SummaryLanguageModelLive),
    Layer.provide(configLayer(bindings)),
    Layer.provide(FetchHttpClient.layer),
  );
  return Layer.effect(SummaryJobs, Effect.gen(function* () {
    const context = yield* Effect.context<Effect.Services<ReturnType<typeof processInterviews>>>();
    return {
      process: (userId: Parameters<typeof processInterviews>[0]) => processInterviews(userId).pipe(Effect.provide(context)),
      pendingUsers: pendingInterviewUsers.pipe(Effect.provide(context)),
    };
  })).pipe(Layer.provide(Layer.mergeAll(database, modes, model, email)));
};
/** Explicit local/manual processing does not require a Cloudflare queue binding. */
export const runInterviewSummarizer = (bindings: unknown) => Effect.runPromise(
  Effect.flatMap(SummaryJobs, (jobs) => jobs.process()).pipe(
    Effect.asVoid,
    Effect.provide(summaryJobsLayer(bindings, FeedbackEmailBun)),
    Effect.tapError(reportFailure("Summary.manual")),
  ),
);
/** Coalesce insert notifications while a run is active. No debounce or inactivity clock. */
export const insertionTrigger = (run: () => Promise<void>) => {
  let running = false;
  let requested = false;
  const drain = (): void => {
    requested = false;
    running = true;
    void run().catch(() => undefined).finally(() => {
      running = false;
      if (requested) drain();
    });
  };
  return () => { requested = true; if (!running) drain(); };
};
