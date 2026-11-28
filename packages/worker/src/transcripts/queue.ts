import type { MessageBatch, Queue } from "@cloudflare/workers-types";
import { reportFailure, withCause } from "@shared/diagnostics";
import { AuthUserId } from "@shared/participant";
import { Context, Data, Effect, Layer, Schema } from "effect";

export const SummaryJob = Schema.Union([
  Schema.Struct({ type: Schema.Literal("user"), userId: AuthUserId }),
  Schema.Struct({ type: Schema.Literal("sweep") }),
]);
export type SummaryJob = typeof SummaryJob.Type;
export class SummaryQueueError extends Data.TaggedError("SummaryQueueError")<{ message: string }> {}

export class SummaryQueue extends Context.Service<SummaryQueue, {
  send: (jobs: readonly { body: SummaryJob; delaySeconds?: number }[]) => Effect.Effect<void, SummaryQueueError>;
}>()("SummaryQueue") {}

// Decode only the capability used here, preserving the binding's receiver.
const QueueBinding = Schema.declare<Pick<Queue<SummaryJob>, "sendBatch">>((value): value is Pick<Queue<SummaryJob>, "sendBatch"> =>
  typeof value === "object" && value !== null && "sendBatch" in value && typeof value.sendBatch === "function");
const QueueConfig = Schema.Struct({ SUMMARY_QUEUE: QueueBinding });
export const summaryQueueLayer = (bindings: unknown) => Layer.effect(SummaryQueue, Effect.gen(function* () {
  const { SUMMARY_QUEUE } = yield* Schema.decodeUnknownEffect(QueueConfig)(bindings).pipe(
    Effect.mapError((cause) => withCause(new SummaryQueueError({ message: "SUMMARY_QUEUE binding is missing or invalid." }), cause)),
  );
  return {
    send: (jobs: readonly { body: SummaryJob; delaySeconds?: number }[]) => Effect.gen(function* () {
      // Cloudflare accepts at most 100 messages per sendBatch call.
      for (let offset = 0; offset < jobs.length; offset += 100) yield* Effect.tryPromise({
        try: () => SUMMARY_QUEUE.sendBatch(jobs.slice(offset, offset + 100).map((job) => ({ ...job, contentType: "json" }))),
        catch: (cause) => withCause(new SummaryQueueError({ message: "Could not enqueue summary work." }), cause),
      });
    }),
  };
}));

export class SummaryJobs extends Context.Service<SummaryJobs, {
  process: (userId?: typeof AuthUserId.Type) => Effect.Effect<boolean, unknown>;
  pendingUsers: Effect.Effect<readonly (typeof AuthUserId.Type)[], unknown>;
}>()("SummaryJobs") {}

export const enqueueSummary = (userId: typeof AuthUserId.Type) => Effect.flatMap(SummaryQueue, (queue) => queue.send([
  { body: { type: "user", userId }, delaySeconds: 0 },
  // Recheck active conversations after inactivity, even without a browser close.
  { body: { type: "user", userId }, delaySeconds: 600 },
]));
export const enqueueSummarySweep = Effect.flatMap(SummaryQueue, (queue) => queue.send([{ body: { type: "sweep" }, delaySeconds: 0 }]));

export const consumeSummaryMessages = (batch: Pick<MessageBatch<unknown>, "messages">) => Effect.gen(function* () {
  const jobs = yield* SummaryJobs;
  const queue = yield* SummaryQueue;
  for (const message of batch.messages) {
    yield* Schema.decodeUnknownEffect(SummaryJob, { onExcessProperty: "error" })(message.body).pipe(
      Effect.flatMap((job) => Effect.gen(function* () {
        if (job.type === "user") {
          const recheck = yield* jobs.process(job.userId);
          if (recheck) yield* queue.send([{ body: job, delaySeconds: 0 }]);
          return;
        }
        const users = yield* jobs.pendingUsers;
        yield* queue.send(users.map((userId) => ({ body: { type: "user", userId }, delaySeconds: 0 })));
      })),
      Effect.tap(() => Effect.sync(() => message.ack())),
      Effect.tapError(reportFailure("SummaryQueue.consume")),
      // Delivery failures retry. Failed claimed summaries remain fenced in the
      // database and still require the existing manual reset.
      Effect.catch(() => Effect.sync(() => message.retry({ delaySeconds: 60 }))),
    );
  }
});
