import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TranscriptRecorder, TranscriptRecorderLive } from "@web/consultation/recorder";
import { participantFixture } from "./participant-fixture";
import { conversationFixture, segmentFixture } from "./transcript-fixture";
import { Segment, StoredSegment } from "@shared/transcripts";
import { TranscriptDelta } from "@shared/voice-events";


const prefix = "yente-conversation-outbox-v3:";
let storage: Storage;
beforeEach(() => {
  const values: Record<string, string> = {};
  storage = Object.defineProperties(values, {
    getItem: { value: (key: string) => values[key] ?? null },
    setItem: { value: (key: string, value: string) => { values[key] = value; } },
    removeItem: { value: (key: string) => { delete values[key]; } },
  }) as unknown as Storage;
  const locks = new Set<string>();
  vi.stubGlobal("navigator", { locks: { request: async (name: string, _options: unknown, callback: (lock: object | null) => Promise<void> | void) => {
    if (locks.has(name)) return callback(null);
    locks.add(name);
    try { await callback({ name }); } finally { locks.delete(name); }
  } } });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("location", new URL("http://localhost/"));
});
afterEach(() => vi.unstubAllGlobals());
const savedEntry = (segment: typeof Segment.Type) => storage.setItem(`${prefix}segment:${segment.id}`, JSON.stringify({ kind: "segment", participant: participantFixture.id, segment }));

it("quarantines a permanently rejected conversation, delivers later work, and preserves quarantine across reloads", async () => {
  const rejected = Schema.decodeUnknownSync(Segment)({ ...segmentFixture, id: crypto.randomUUID(), conversation_id: crypto.randomUUID() });
  savedEntry(rejected);
  savedEntry(segmentFixture);
  const calls: string[] = [];
  const layer = TranscriptRecorderLive.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
    if (request.url === "/api/participant") return HttpClientResponse.fromWeb(request, Response.json(participantFixture));
    const body = request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : {};
    const id = body.segments?.[0]?.conversation_id ?? body.conversation_id;
    calls.push(id);
    return HttpClientResponse.fromWeb(request, id === rejected.conversation_id
      ? Response.json({ _tag: "TranscriptRejected", message: "Unavailable" }, { status: 409 })
      : Response.json({ inserted: 1, closed: true }));
  })))));
  const notices: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const runtime = ManagedRuntime.make(layer);
    try {
      const recording = await runtime.runPromise(Effect.flatMap(TranscriptRecorder, (recorder) => recorder.begin((message) => notices.push(message))));
      await vi.waitFor(() => expect(notices.at(-1)).toContain("rejected"));
      await runtime.runPromise(recording.bind(conversationFixture));
      await runtime.runPromise(recording.close);
      await vi.waitFor(() => expect(storage.getItem(`${prefix}close:${conversationFixture.id}`)).toBeNull());
    } finally { await runtime.dispose(); }
  }
  expect(calls.filter((id) => id === rejected.conversation_id)).toHaveLength(1);
  expect(calls).toContain(conversationFixture.id);
  expect(storage.getItem(`${prefix}segment:${segmentFixture.id}`)).toBeNull();
  const quarantine = Object.keys(storage).find((key) => key.startsWith("yente-conversation-rejected-v2:"));
  expect(quarantine).toBeDefined();
  expect(JSON.parse(storage.getItem(quarantine!)!)).toMatchObject({ segment: rejected });
});

it("continues with other conversations after a temporary failure and retries the preserved entry online", async () => {
  const blocked = Schema.decodeUnknownSync(Segment)({ ...segmentFixture, id: crypto.randomUUID(), conversation_id: crypto.randomUUID() });
  savedEntry(blocked); savedEntry(segmentFixture);
  let fail = true;
  const layer = TranscriptRecorderLive.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
    if (request.url === "/api/participant") return HttpClientResponse.fromWeb(request, Response.json(participantFixture));
    const body = request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : {};
    return HttpClientResponse.fromWeb(request, fail && body.segments[0].conversation_id === blocked.conversation_id
      ? Response.json({ _tag: "TranscriptError", message: "Temporary outage" }, { status: 503 })
      : Response.json({ inserted: 1 }));
  })))));
  const runtime = ManagedRuntime.make(layer);
  try {
    await runtime.runPromise(Effect.flatMap(TranscriptRecorder, (recorder) => recorder.begin(() => {})));
    await vi.waitFor(() => expect(storage.getItem(`${prefix}segment:${segmentFixture.id}`)).toBeNull());
    expect(storage.getItem(`${prefix}segment:${blocked.id}`)).not.toBeNull();
    fail = false; window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(storage.getItem(`${prefix}segment:${blocked.id}`)).toBeNull());
  } finally { await runtime.dispose(); }
});

it("bounds a stalled delivery and releases the flush gate for other conversations", async () => {
  const blocked = Schema.decodeUnknownSync(Segment)({ ...segmentFixture, id: crypto.randomUUID(), conversation_id: crypto.randomUUID() });
  savedEntry(blocked); savedEntry(segmentFixture);
  let interrupted = false;
  const layer = TranscriptRecorderLive.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => {
    if (request.url === "/api/participant") return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(participantFixture)));
    const body = request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : {};
    return body.segments[0].conversation_id === blocked.conversation_id
      ? Effect.never.pipe(Effect.ensuring(Effect.sync(() => { interrupted = true; })))
      : Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ inserted: 1 })));
  }))));
  const runtime = ManagedRuntime.make(layer);
  try {
    await runtime.runPromise(Effect.flatMap(TranscriptRecorder, (recorder) => recorder.begin(() => {})));
    await vi.waitFor(() => expect(storage.getItem(`${prefix}segment:${segmentFixture.id}`)).toBeNull(), { timeout: 18000 });
    expect(interrupted).toBe(true);
    expect(storage.getItem(`${prefix}segment:${blocked.id}`)).not.toBeNull();
  } finally { await runtime.dispose(); }
}, 20000);

const draftPrefix = "yente-conversation-draft-v1:";
const delta = (id: string, who: "input" | "output" = "input", text = id) => Schema.decodeUnknownSync(TranscriptDelta)({
  type: `session.${who}_transcript.delta`, event_id: id, delta: text, start_ms: 100, end_ms: 200,
});
const bufferedHarness = async (respond: (segments: StoredSegment[]) => Response = () => Response.json({ inserted: 1 })) => {
  const writes: StoredSegment[][] = [];
  const closes: string[] = [];
  const layer = TranscriptRecorderLive.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
    if (request.url === "/api/participant") return HttpClientResponse.fromWeb(request, Response.json(participantFixture));
    const body = request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : {};
    if (request.url === "/api/conversations/close") {
      closes.push(body.conversation_id);
      return HttpClientResponse.fromWeb(request, Response.json({ closed: true }));
    }
    const segments = Schema.decodeUnknownSync(Schema.Array(StoredSegment))(body.segments);
    writes.push([...segments]);
    return HttpClientResponse.fromWeb(request, respond([...segments]));
  })))));
  const runtime = ManagedRuntime.make(layer);
  const recording = await runtime.runPromise(Effect.flatMap(TranscriptRecorder, (recorder) => recorder.begin(() => {})));
  await runtime.runPromise(recording.bind(conversationFixture));
  return { runtime, recording, writes, closes, append: (event: TranscriptDelta) => runtime.runPromise(recording.append(event)) };
};
const storedDraft = () => {
  const key = Object.keys(storage).find((key) => key.startsWith(draftPrefix));
  return key ? JSON.parse(storage.getItem(key)!) : undefined;
};

it("persists every event immediately but sends one chunk after ten seconds without new events", async () => {
  vi.useFakeTimers();
  const h = await bufferedHarness();
  try {
    const first = delta("first", "input", "I I");
    const second = delta("second", "output", " Mm-hmm.");
    await h.append(first);
    const id = storedDraft().segment.id;
    expect(h.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(9000);
    await h.append(second);
    await h.append(second); // A duplicate doesn't reset the idle timer or enter the chunk.
    expect(storedDraft().segment.event.events).toEqual([first, second]);
    await vi.advanceTimersByTimeAsync(9999);
    expect(h.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toEqual([expect.objectContaining({ id, sequence: 0, event: { type: "transcript.chunk", events: [first, second] } })]);
    expect(storedDraft()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(30000);
    expect(h.writes).toHaveLength(1);
  } finally { await h.runtime.dispose(); vi.useRealTimers(); }
});

it("seals at thirty seconds from the first event even with continuous activity, then starts a new chunk", async () => {
  vi.useFakeTimers();
  const h = await bufferedHarness();
  try {
    for (let i = 0; i < 4; i++) {
      if (i) await vi.advanceTimersByTimeAsync(9000);
      await h.append(delta(`event-${i}`));
    }
    await vi.advanceTimersByTimeAsync(2999);
    expect(h.writes).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]![0]!.event).toMatchObject({ type: "transcript.chunk", events: Array.from({ length: 4 }, (_, i) => delta(`event-${i}`)) });
    await h.append(delta("next"));
    await h.runtime.runPromise(h.recording.close);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.writes).toHaveLength(2);
    expect(h.writes[1]![0]!.sequence).toBe(1);
    expect(h.writes[1]![0]!.id).not.toBe(h.writes[0]![0]!.id);
    expect(h.closes).toEqual([conversationFixture.id]);
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.writes).toHaveLength(2);
  } finally { await h.runtime.dispose(); vi.useRealTimers(); }
});

it("never appends new events to an unacknowledged chunk and retries its exact content and ID", async () => {
  vi.useFakeTimers();
  let fail = true;
  const h = await bufferedHarness(() => fail ? Response.json({ _tag: "TranscriptError", message: "offline" }, { status: 503 }) : Response.json({ inserted: 1 }));
  try {
    await h.append(delta("first"));
    await vi.advanceTimersByTimeAsync(10000);
    const original = h.writes[0]![0]!;
    await h.append(delta("second"));
    fail = false;
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(h.writes[1]).toEqual([original]);
    expect(storedDraft().segment.id).not.toBe(original.id);
    await h.runtime.runPromise(h.recording.close);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.writes[2]![0]!.event).toMatchObject({ events: [delta("second")] });
  } finally { await h.runtime.dispose(); vi.useRealTimers(); }
});

it("recovers an unfinished draft after a crash with its original ID and event order", async () => {
  const h = await bufferedHarness();
  await h.append(delta("recovery", "output", " remembered"));
  const draft = storedDraft();
  await h.runtime.dispose();
  for (const key of Object.keys(storage)) storage.removeItem(key);
  storage.setItem(draftPrefix + draft.segment.id, JSON.stringify(draft));
  const recovered = await bufferedHarness();
  try {
    await vi.waitFor(() => expect(recovered.writes).toHaveLength(1));
    expect(recovered.writes[0]).toEqual([draft.segment]);
    expect(storedDraft()).toBeUndefined();
  } finally { await recovered.runtime.dispose(); }
});

it("seals pagehide chunks before keepalive, retains them until acknowledgment, and stops timers", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn(() => Promise.resolve(Response.json({ inserted: 1 })));
  vi.stubGlobal("fetch", fetch);
  const h = await bufferedHarness();
  try {
    await vi.advanceTimersByTimeAsync(0); // Drain the initial outbox check.
    await h.append(delta("leave"));
    const id = storedDraft().segment.id;
    window.dispatchEvent(new Event("pagehide"));
    expect(fetch).toHaveBeenCalledTimes(1);
    const options = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1];
    const body = JSON.parse(String(options.body));
    expect(body.segments).toEqual([expect.objectContaining({ id, event: { type: "transcript.chunk", events: [delta("leave")] } })]);
    expect(options.keepalive).toBe(true);
    expect(storage.getItem(`${prefix}segment:${id}`)).not.toBeNull();
    expect(storage.getItem(`${prefix}close:${conversationFixture.id}`)).not.toBeNull();
    expect(storedDraft()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60000);
    expect(h.writes).toHaveLength(0);
  } finally { await h.runtime.dispose(); vi.useRealTimers(); }
});

it("seals large bursts early without losing Unicode text or exceeding the chunk schema", async () => {
  const h = await bufferedHarness();
  try {
    const events = Array.from({ length: 4 }, (_, i) => delta(`large-${i}`, "input", "界".repeat(6000)));
    for (const event of events) await h.append(event);
    await h.runtime.runPromise(h.recording.close);
    await vi.waitFor(() => expect(h.closes).toHaveLength(1));
    const chunks = h.writes.flat();
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.flatMap((chunk) => chunk.event.type === "transcript.chunk" ? chunk.event.events : [chunk.event])).toEqual(events);
    for (const chunk of chunks) expect(Schema.is(StoredSegment)(chunk)).toBe(true);
  } finally { await h.runtime.dispose(); }
});

it("does not recover or change a draft while another tab holds its conversation lock", async () => {
  const first = await bufferedHarness();
  await first.append(delta("live-first"));
  const originalId = storedDraft().segment.id;
  const writes: StoredSegment[] = [];
  const second = ManagedRuntime.make(TranscriptRecorderLive.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
    if (request.url === "/api/participant") return HttpClientResponse.fromWeb(request, Response.json(participantFixture));
    const body = request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : {};
    writes.push(...(body.segments ?? []));
    return HttpClientResponse.fromWeb(request, Response.json({ inserted: 1 }));
  }))))));
  try {
    const recording = await second.runPromise(Effect.flatMap(TranscriptRecorder, (recorder) => recorder.begin(() => {})));
    await expect(second.runPromise(recording.bind(conversationFixture))).rejects.toBeDefined();
    expect(writes).toHaveLength(0);
    expect(storedDraft().segment.id).toBe(originalId);
    await first.append(delta("live-second"));
    await first.runtime.runPromise(first.recording.close);
    await vi.waitFor(() => expect(first.closes).toHaveLength(1));
    expect(first.writes[0]![0]!.event).toMatchObject({ events: [delta("live-first"), delta("live-second")] });
  } finally { await second.dispose(); await first.runtime.dispose(); }
});
