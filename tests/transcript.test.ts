import { describe, expect, it } from "vitest";
import { Schema } from "effect";
import { TranscriptDelta } from "@shared/live";
import { appendFragment, reconstruct, type Fragment } from "@web/consultation/transcript";
const fragment = (id: string, who: "input" | "output", delta: string, start: number, end: number) => Schema.decodeUnknownSync(TranscriptDelta)({ type: `session.${who}_transcript.delta`, event_id: id, delta, start_ms: start, end_ms: end });
const collect = (...events: TranscriptDelta[]) => events.reduce<ReadonlyArray<Fragment>>(appendFragment, []);
describe("Live transcript reconstruction", () => {
  it("concatenates exact deltas and deduplicates event IDs, not repeated words", () => {
    const a = fragment("1", "input", "I I", 0, 100);
    const rows = reconstruct(collect(a, a, fragment("2", "input", " like coffee.", 100, 300)));
    expect(rows).toHaveLength(1); expect(rows[0]?.text).toBe("I I like coffee.");
  });
  it("keeps overlapping backchannels independent and preserves conversation time order", () => {
    const rows = reconstruct(collect(fragment("a", "input", "I enjoy ", 0, 500), fragment("b", "output", "Mm-hmm.", 250, 600), fragment("c", "input", "walking.", 500, 900)));
    expect(rows.map((r) => r.text)).toEqual(["I enjoy walking.", "Mm-hmm."]);
  });
  it("revises earlier groups when the other speaker arrives late", () => {
    const rows = reconstruct(collect(fragment("a", "output", "Hello.", 0, 300), fragment("c", "output", "Tell me more.", 900, 1300), fragment("b", "input", "Hi!", 400, 800)));
    expect(rows.map((r) => r.text)).toEqual(["Hello.", "Hi!", "Tell me more."]);
  });
  it("separates pauses and interrupted/resumed assistant speech", () => {
    const rows = reconstruct(collect(fragment("a", "output", "Would you—", 0, 300), fragment("b", "input", "Actually...", 300, 500), fragment("c", "output", "Go on.", 500, 900), fragment("d", "output", "Take your time.", 3000, 4000)));
    expect(rows).toHaveLength(4);
  });
  it("rejects malformed intervals and event shapes", () => {
    expect(Schema.decodeUnknownResult(TranscriptDelta)({ type: "session.input_transcript.delta", event_id: "x", delta: "text", start_ms: 10, end_ms: 2 })._tag).toBe("Failure");
  });
});

it("uses one bounded transcript schema at live ingress and persistence", async () => {
  const { Segment } = await import("@shared/transcripts");
  const { segmentFixture } = await import("./transcript-fixture");
  for (const length of [0, 16000, 16001]) {
    const event = { ...segmentFixture.event, delta: "x".repeat(length) };
    const incoming = Schema.decodeUnknownResult(TranscriptDelta)(event);
    const stored = Schema.decodeUnknownResult(Segment)({ ...segmentFixture, event });
    expect(incoming._tag).toBe(stored._tag);
    expect(incoming._tag).toBe(length <= 16000 ? "Success" : "Failure");
  }
});

it("expands legacy rows and mixed-speaker chunks in order without changing original events", async () => {
  const { StoredSegment, expandTranscriptChunks } = await import("@shared/transcripts");
  const { segmentFixture } = await import("./transcript-fixture");
  const events = [fragment("overlap", "output", "Mm-hmm.", 200, 400), fragment("late", "input", " I I", 0, 300)];
  const chunk = Schema.decodeUnknownSync(StoredSegment)({ ...segmentFixture, id: crypto.randomUUID(), sequence: 1, event: { type: "transcript.chunk", events } });
  const anotherConversation = Schema.decodeUnknownSync(StoredSegment)({ ...segmentFixture, conversation_id: crypto.randomUUID() });
  const expanded = expandTranscriptChunks([segmentFixture, chunk, anotherConversation]);
  expect(expanded.map((row) => row.event)).toEqual([segmentFixture.event, ...events, segmentFixture.event]);
  expect(expanded.map((row) => row.sequence)).toEqual([0, 1, 2, 0]);
  expect(expanded[1]!.id).toBe(chunk.id);
  expect(expanded[2]!.conversation_id).toBe(chunk.conversation_id);
  expect(expanded[3]!.conversation_id).toBe(anotherConversation.conversation_id);
});

it("rejects empty, oversized, nested, and malformed transcript chunks at the storage boundary", async () => {
  const { StoredSegment } = await import("@shared/transcripts");
  const { segmentFixture } = await import("./transcript-fixture");
  const valid = segmentFixture.event;
  for (const events of [[], Array.from({ length: 1001 }, () => valid), [{ ...valid, end_ms: -1 }], [{ type: "transcript.chunk", events: [valid] }], Array.from({ length: 7 }, () => ({ ...valid, delta: "a".repeat(16000) }))]) {
    expect(Schema.is(StoredSegment)({ ...segmentFixture, event: { type: "transcript.chunk", events } })).toBe(false);
  }
});
