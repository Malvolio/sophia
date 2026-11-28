import { Effect, Layer, Schema } from "effect";
import { expect, it, vi } from "vitest";
import { AuthUserId } from "@shared/participant";
import { consumeSummaryMessages, enqueueSummary, enqueueSummarySweep, SummaryJobs, SummaryQueue, SummaryQueueError, summaryQueueLayer } from "@worker/transcripts/queue";
import worker from "@worker/index";

const userId = Schema.decodeUnknownSync(AuthUserId)("user-1");
const message = (body: unknown) => ({ body, id: crypto.randomUUID(), timestamp: new Date(), attempts: 1, ack: vi.fn(), retry: vi.fn() });
const jobsLayer = (overrides: Partial<typeof SummaryJobs.Service> = {}) => Layer.succeed(SummaryJobs, {
  process: () => Effect.succeed(false), pendingUsers: Effect.succeed([userId]), ...overrides,
});

it("enqueues immediate and delayed user checks without transcript content", async () => {
  const sendBatch = vi.fn(async () => {});
  await Effect.runPromise(enqueueSummary(userId).pipe(Effect.provide(summaryQueueLayer({ SUMMARY_QUEUE: { sendBatch } }))));
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith([
    { body: { type: "user", userId }, delaySeconds: 0, contentType: "json" },
    { body: { type: "user", userId }, delaySeconds: 600, contentType: "json" },
  ]);
});

it("cron enqueues only a sweep and needs no database or model configuration", async () => {
  const sendBatch = vi.fn(async () => {});
  const pending: Promise<unknown>[] = [];
  worker.scheduled({}, { SUMMARY_QUEUE: { sendBatch } }, { waitUntil: (task) => { pending.push(task); } });
  await Promise.all(pending);
  expect(sendBatch).toHaveBeenCalledExactlyOnceWith([{ body: { type: "sweep" }, delaySeconds: 0, contentType: "json" }]);
});

it("validates queue configuration and surfaces send failures", async () => {
  for (const bindings of [{}, { SUMMARY_QUEUE: { sendBatch: "not callable" } }]) {
    await expect(Effect.runPromise(enqueueSummarySweep.pipe(Effect.provide(summaryQueueLayer(bindings))))).rejects.toThrow("SUMMARY_QUEUE");
  }
  await expect(Effect.runPromise(enqueueSummarySweep.pipe(Effect.provide(summaryQueueLayer({
    SUMMARY_QUEUE: { sendBatch: async () => { throw new Error("unavailable"); } },
  }))))).rejects.toThrow("Could not enqueue summary work");
});

it("targets the decoded user and acknowledges only after processing completes", async () => {
  const job = message({ type: "user", userId });
  const process = vi.fn((id) => Effect.sync(() => {
    expect(id).toBe(userId);
    expect(job.ack).not.toHaveBeenCalled();
    return false;
  }));
  const send = vi.fn(() => Effect.void);
  await Effect.runPromise(consumeSummaryMessages({ messages: [job] }).pipe(Effect.provide(Layer.mergeAll(
    jobsLayer({ process }), Layer.succeed(SummaryQueue, { send }),
  ))));
  expect(process).toHaveBeenCalledExactlyOnceWith(userId);
  expect(job.ack).toHaveBeenCalledOnce();
  expect(job.retry).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it("fans out the hourly sweep in bounded queue batches without running AI", async () => {
  const users = Array.from({ length: 205 }, (_, i) => Schema.decodeUnknownSync(AuthUserId)(`user-${i}`));
  const job = message({ type: "sweep" });
  const sendBatch = vi.fn(async (batch: unknown[]) => { expect(job.ack).not.toHaveBeenCalled(); return batch; });
  const process = vi.fn(() => Effect.succeed(false));
  await Effect.runPromise(consumeSummaryMessages({ messages: [job] }).pipe(Effect.provide(Layer.mergeAll(
    jobsLayer({ pendingUsers: Effect.succeed(users), process }), summaryQueueLayer({ SUMMARY_QUEUE: { sendBatch } }),
  ))));
  expect(sendBatch.mock.calls.map(([batch]) => batch.length)).toEqual([100, 100, 5]);
  expect(sendBatch.mock.calls.flatMap(([batch]) => batch)).toEqual(users.map((id) => ({ body: { type: "user", userId: id }, delaySeconds: 0, contentType: "json" })));
  expect(process).not.toHaveBeenCalled();
  expect(job.ack).toHaveBeenCalledOnce();
});

it("rejects invalid payloads without executing them, while processing valid messages in the batch", async () => {
  const bad = [{ type: "user", userId: "" }, { type: "unknown" }, { type: "sweep", userId }, { type: "user", userId: 42 }].map(message);
  const good = message({ type: "user", userId });
  const process = vi.fn(() => Effect.succeed(false));
  await Effect.runPromise(consumeSummaryMessages({ messages: [...bad, good] }).pipe(Effect.provide(Layer.mergeAll(
    jobsLayer({ process }), Layer.succeed(SummaryQueue, { send: () => Effect.void }),
  ))));
  expect(process).toHaveBeenCalledOnce();
  for (const job of bad) {
    expect(job.ack).not.toHaveBeenCalled();
    expect(job.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 60 });
  }
  expect(good.ack).toHaveBeenCalledOnce();
});

it("retries failed processing, discovery, and sweep dispatch without acknowledging work", async () => {
  const fail = Effect.fail(new SummaryQueueError({ message: "unavailable" }));
  for (const body of [{ type: "user", userId }, { type: "sweep" }]) {
    for (const pendingUsers of [fail, Effect.succeed([userId])]) {
      const job = message(body);
      await Effect.runPromise(consumeSummaryMessages({ messages: [job] }).pipe(Effect.provide(Layer.mergeAll(
        jobsLayer({ process: () => fail, pendingUsers }), Layer.succeed(SummaryQueue, { send: () => fail }),
      ))));
      expect(job.ack).not.toHaveBeenCalled();
      expect(job.retry).toHaveBeenCalledExactlyOnceWith({ delaySeconds: 60 });
    }
  }
});

it("rechecks after a completed or revision-requeued batch to pick up arrivals during its claim", async () => {
  const job = message({ type: "user", userId });
  const send = vi.fn(() => Effect.sync(() => { expect(job.ack).not.toHaveBeenCalled(); }));
  await Effect.runPromise(consumeSummaryMessages({ messages: [job] }).pipe(Effect.provide(Layer.mergeAll(
    jobsLayer({ process: () => Effect.succeed(true) }), Layer.succeed(SummaryQueue, { send }),
  ))));
  expect(send).toHaveBeenCalledExactlyOnceWith([{ body: job.body, delaySeconds: 0 }]);
  expect(job.ack).toHaveBeenCalledOnce();
});
