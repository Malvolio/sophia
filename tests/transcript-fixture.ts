import { SophiaMemoryStore } from "@worker/interview/sophia/store";
import { emptySophiaMemory } from "@shared/sophia";
import { MatchMemoryStore } from "@worker/interview/match/store";
import { emptyMatchMemory } from "@shared/match";
import { InterviewModesLive } from "@worker/interview/modes";
import { PitchMemoryStore } from "@worker/interview/pitch/store";
import { Effect, Layer, Schema } from "effect";
import { TranscriptStore } from "@worker/transcripts/store";
import { TranscriptInserted } from "@worker/api";
import { Segment, ConversationRef } from "@shared/transcripts";
import { emptyPitchMemory } from "@shared/pitch";
export const segmentFixture = Schema.decodeUnknownSync(Segment)({ id: "20000000-0000-4000-8000-000000000001", conversation_id: "30000000-0000-4000-8000-000000000001", created_at: "2026-09-23T12:00:00.000Z", sequence: 0, type: "pitch", event: { type: "session.input_transcript.delta", event_id: "event1", delta: "Can we speak English?", start_ms: 0, end_ms: 1000 } });
export const conversationFixture = Schema.decodeUnknownSync(ConversationRef)({ id: segmentFixture.conversation_id, user_id: "00000000-0000-4000-8000-000000000001" });
export const storeFixture = { create: () => Effect.succeed(conversationFixture), close: () => Effect.succeed(true), save: () => Effect.succeed(1) };
export const StoreTest = Layer.succeed(TranscriptStore, storeFixture);
export const TranscriptsTest = Layer.merge(StoreTest, Layer.succeed(TranscriptInserted, { notify: () => {} }));

export const InterviewModesTest = InterviewModesLive.pipe(Layer.provide(Layer.succeed(SophiaMemoryStore, { read: () => Effect.succeed(emptySophiaMemory) })), Layer.provide(Layer.succeed(MatchMemoryStore, { readConsultant: () => Effect.succeed(emptyMatchMemory) })), Layer.provide(Layer.succeed(PitchMemoryStore, { read: () => Effect.succeed(emptyPitchMemory) })));
