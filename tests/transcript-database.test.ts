import { SophiaMemoryStoreLive } from "@worker/interview/sophia/store";
import { MatchUpdates } from "@shared/match";
import { MatchMemoryStoreLive } from "@worker/interview/match/store";
import { SessionGateway, SessionGatewayLive, configLayer } from "@worker/session";
import { Participants, ParticipantsLive } from "@worker/participants/service";
import { HttpClient, HttpClientResponse } from "effect/http";
import { setupDatabase } from "@worker/database/setup";
import { registerInterviewMode, type InterviewMode } from "@worker/interview/mode";
import { InterviewModes } from "@worker/interview/modes";
import { applyUpdates, readMemory, PitchMemoryStoreLive } from "@worker/interview/pitch/store";
import { InterviewModesLive } from "@worker/interview/modes";
import { AuthUserId } from "@shared/participant";
import { LiveSessionId } from "@shared/live";
import { ConversationId } from "@shared/transcripts";

import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { provisionParticipant } from "@worker/participants/provision";
import { TranscriptStore, TranscriptStoreLive } from "@worker/transcripts/store";
import { SummaryModel } from "@worker/transcripts/analyzer";
import { summarizePending, summarizeForUser, pendingSummaryUsers, resetSummary } from "@worker/transcripts/summarizer";
import { Segment, StoredSegment, TranscriptChunk, TranscriptError } from "@shared/transcripts";
import { PitchUpdates } from "@shared/pitch";
import { segmentFixture } from "./transcript-fixture";

describe.skipIf(!process.env.TRANSCRIPT_TEST_DATABASE_URL)("conversation PostgreSQL integration (mock AI)", () => {
  const database = PgClient.layer({ url: Redacted.make(process.env.TRANSCRIPT_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false, maxConnections: 4 });
  const runtime = ManagedRuntime.make(Layer.mergeAll(database, InterviewModesLive.pipe(Layer.provide(SophiaMemoryStoreLive), Layer.provide(PitchMemoryStoreLive), Layer.provide(MatchMemoryStoreLive), Layer.provide(database)), TranscriptStoreLive.pipe(Layer.provide(database))));
  let participant: typeof AuthUserId.Type;
  const run = (analyze: (input: Parameters<typeof SummaryModel.Service.generate>[0]) => Effect.Effect<PitchUpdates | MatchUpdates, TranscriptError>) => runtime.runPromise(summarizePending.pipe(Effect.provideService(SummaryModel, { generate: (input) => input.objectName === "match_updates" ? Effect.succeed(JSON.stringify({ facts: null, requirements: null, preferences: null, consultant_notes: null, matcher_notes: null, public_notes: null })) : analyze(input).pipe(Effect.map(JSON.stringify)) })));
  const create = (type: string = "pitch") => runtime.runPromise(Effect.flatMap(TranscriptStore, (store) => store.create(participant, type, Schema.decodeUnknownSync(LiveSessionId)(`live_${crypto.randomUUID()}`))));
  const save = (segments: readonly StoredSegment[], owner = participant) => runtime.runPromise(Effect.flatMap(TranscriptStore, (store) => store.save(owner, segments)));
  const close = (id: string, owner = participant) => runtime.runPromise(Effect.flatMap(TranscriptStore, (store) => store.close(owner, Schema.decodeUnknownSync(ConversationId)(id))));
  const segment = (conversation_id: string, sequence = 0, delta = "Can we speak English?") => Schema.decodeUnknownSync(Segment)({ ...segmentFixture, id: crypto.randomUUID(), conversation_id, sequence, event: { ...segmentFixture.event, event_id: crypto.randomUUID(), delta } });
  const state = (id: string) => runtime.runPromise(Effect.gen(function* () { const sql = yield* SqlClient.SqlClient; return (yield* sql`SELECT * FROM interview.conversations WHERE id = ${id}`)[0]!; }));
  const memory = () => runtime.runPromise(readMemory(participant));
  const noChanges = { summary: null, referrals: [], feedback: [] };
  beforeAll(async () => {
    await runtime.runPromise(Effect.gen(function* () {
      yield* setupDatabase;
      const email = `conversation-${crypto.randomUUID()}@example.com`;
      yield* provisionParticipant({ email, name: "Test", match: true, pitchPrompt: "Speak Spanish" });
      const sql = yield* SqlClient.SqlClient;
      participant = Schema.decodeUnknownSync(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email=${email}`)[0]!.id);

    }));
  });
  afterAll(() => runtime.dispose());
  it("requires a minted owned conversation, preserves timestamps, and ignores duplicate retries", async () => {
    const conversation = await create();
    const s = segment(conversation.id);
    expect(await save([s])).toBe(1);
    const before = await state(conversation.id);
    expect(await save([s])).toBe(0);
    expect(await state(conversation.id)).toEqual(before);
    await expect(save([segment(crypto.randomUUID())])).rejects.toBeDefined();
    await expect(save([segment(conversation.id, 1)], Schema.decodeUnknownSync(AuthUserId)(crypto.randomUUID()))).rejects.toBeDefined();
    await expect(close(conversation.id, Schema.decodeUnknownSync(AuthUserId)(crypto.randomUUID()))).rejects.toBeDefined();
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`SELECT * FROM interview.transcripts WHERE id = ${s.id}`;
      expect(rows[0]).toMatchObject({ event: s.event, created_at: new Date(s.created_at), conversation_id: conversation.id });
      expect(rows[0]).not.toHaveProperty("summary_state");
      expect(rows[0]).not.toHaveProperty("user_id");
    }));
    expect(before.openai_session_id).toMatch(/^live_/);
  });
  it("waits for browser closure, then summarizes the whole conversation and preserves every editable field", async () => {
    const conversation = await create();
    const evidence = [segment(conversation.id, 0, "Talk to Ana"), segment(conversation.id, 1, "at ana@example.com")];
    await save(evidence);
    await run(() => Effect.die("An active conversation must not invoke AI"));
    expect((await state(conversation.id)).summary_state).toBe("awaiting-summary");
    await close(conversation.id);
    const closed = await state(conversation.id);
    await close(conversation.id);
    expect(await state(conversation.id)).toEqual(closed);
    await run(() => Effect.fail(new TranscriptError({ message: "mock failure" })));
    expect((await state(conversation.id)).summary_state).toBe("summarizing");
    expect((await state(conversation.id)).summary_error).toContain("failed");
    await run(() => Effect.die("Failures require manual reset"));
    await runtime.runPromise(resetSummary(conversation.id));
    const changes = Schema.decodeUnknownSync(PitchUpdates)({ summary: { id: null, notes: "Prefers English", from_transcript: evidence.map((s) => s.id) }, referrals: [{ id: null, name: "Ana", email: "ana@example.com", phone_number: "+15551234567", explanation: "Invests in dating technology", from_transcript: evidence.map((s) => s.id) }], feedback: [{ id: null, explanation: "Start in one city", from_transcript: evidence.map((s) => s.id) }] });
    let calls = 0;
    await run((input) => { calls++; expect(JSON.stringify(input)).toContain("Talk to Ana"); expect(JSON.stringify(input)).toContain("at ana@example.com"); return Effect.succeed(changes); });
    expect(calls).toBe(1);
    expect((await state(conversation.id)).summary_state).toBe("summarized");
    expect((await memory()).referrals[0]).toMatchObject({ name: "Ana", email: "ana@example.com", phone_number: "+15551234567", explanation: "Invests in dating technology" });
    await run(() => Effect.die("Must not repeat a completed summary"));
  });
  it("closes empty conversations without paying for an AI call", async () => {
    const conversation = await create(); await close(conversation.id);
    await run(() => Effect.die("Empty conversations need no AI"));
    expect((await state(conversation.id)).summary_state).toBe("summarized");
  });
  it("discovers eligible users and restricts queue processing to its target user", async () => {
    const other = await runtime.runPromise(Effect.gen(function* () {
      const email = `queue-${crypto.randomUUID()}@example.com`;
      yield* provisionParticipant({ email, name: "Queue test", match: true, pitchPrompt: "Test" });
      const sql = yield* SqlClient.SqlClient;
      return yield* Schema.decodeUnknownEffect(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email=${email}`)[0]!.id);
    }));
    const first = await create();
    const second = await runtime.runPromise(Effect.flatMap(TranscriptStore, (store) => store.create(other, "pitch", Schema.decodeUnknownSync(LiveSessionId)(`live_${crypto.randomUUID()}`))));
    await close(first.id);
    await close(second.id, other);
    const pending = await runtime.runPromise(pendingSummaryUsers);
    expect(pending).toContain(participant);
    expect(pending).toContain(other);
    const processUser = (id: typeof AuthUserId.Type) => runtime.runPromise(summarizeForUser(id).pipe(
      Effect.provideService(SummaryModel, { generate: () => Effect.die("Empty conversations need no AI") }),
    ));
    expect(await processUser(participant)).toBe(true);
    expect((await state(first.id)).summary_state).toBe("summarized");
    expect((await state(second.id)).summary_state).toBe("awaiting-summary");
    expect(await processUser(participant)).toBe(false);
    expect(await processUser(other)).toBe(true);
    expect(await runtime.runPromise(pendingSummaryUsers)).not.toContain(other);
  });
  it("accepts late segments after summarization, reopens the conversation, and supplies all previous segments", async () => {
    const conversation = await create();
    const first = segment(conversation.id, 0, "Initial preference");
    await save([first]); await close(conversation.id); await run(() => Effect.succeed(noChanges));
    await save([first]);
    expect((await state(conversation.id)).summary_state).toBe("summarized");
    await save([segment(conversation.id, 1, "Actually, English please")]);
    expect((await state(conversation.id)).summary_state).toBe("awaiting-summary");
    await run((input) => { expect(JSON.stringify(input)).toContain("Initial preference"); expect(JSON.stringify(input)).toContain("Actually, English please"); return Effect.succeed(noChanges); });
    expect((await state(conversation.id)).summary_state).toBe("summarized");
  });
  it("processes inactive pitches and closed Match consultations", async () => {
    const pitch = await create(); const consultation = await create("match");
    await save([segment(pitch.id), segment(consultation.id)]); await close(consultation.id);
    await runtime.runPromise(Effect.gen(function* () { const sql = yield* SqlClient.SqlClient; yield* sql`UPDATE interview.conversations SET updated_at = (clock_timestamp() AT TIME ZONE 'UTC') - INTERVAL '11 minutes' WHERE id = ${pitch.id}`; }));
    let calls = 0;
    await run(() => { calls++; return Effect.succeed(noChanges); });
    expect(calls).toBe(1);
    expect((await state(pitch.id)).summary_state).toBe("summarized");
    expect((await state(consultation.id)).summary_state).toBe("summarized");
  });
  it("serializes concurrent workers and late writes without losing the new pending state", async () => {
    const conversation = await create(); const source = segment(conversation.id); await save([source]); await close(conversation.id);
    let entered!: () => void; let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const first = run(() => Effect.promise(() => { calls++; entered(); return barrier; }).pipe(Effect.as(noChanges)));
    await started;
    await run(() => { calls++; return Effect.succeed(noChanges); });
    // The write must complete BEFORE AI is released, proving no lock/transaction bridges it.
    try {
      await save([segment(conversation.id, 1, "Late final words")]);
      expect((await state(conversation.id)).summary_state).toBe("summarizing");
      await runtime.runPromise(Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const rows = yield* sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'`;
        expect(rows[0]!.count).toBe(0);
      }));
    } finally { release(); }
    await first;
    expect(calls).toBe(1);
    expect((await state(conversation.id)).summary_state).toBe("awaiting-summary");
    await run(() => Effect.succeed(noChanges));
    expect((await state(conversation.id)).summary_state).toBe("summarized");
  });

  it("manual reset rejects an old analyzer result even while the replacement is running", async () => {
    const conversation = await create(); const source = segment(conversation.id); await save([source]); await close(conversation.id);
    let entered!: () => void; let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    const old = run(() => Effect.promise(() => { entered(); return barrier; }).pipe(Effect.as({ ...noChanges, summary: { id: null, notes: "stale result", from_transcript: [source.id] } })));
    await started;
    try {
      await runtime.runPromise(resetSummary(conversation.id));
      await run(() => Effect.promise(async () => {
        release();
        await old;
        expect((await state(conversation.id)).summary_state).toBe("summarizing");
        expect((await memory()).summary[0]!.notes).not.toBe("stale result");
        return { ...noChanges, summary: { id: (await memory()).summary[0]!.id, notes: "new result", from_transcript: [source.id] } };
      }));
    } finally { release(); }
    await old;
    expect((await memory()).summary[0]!.notes).toBe("new result");
    expect((await state(conversation.id)).summary_state).toBe("summarized");
  });
  it("claims all pending conversations for a participant in one batch across workers", async () => {
    const firstConversation = await create(); const secondConversation = await create();
    await save([segment(firstConversation.id), segment(secondConversation.id)]);
    await close(firstConversation.id); await close(secondConversation.id);
    let entered!: () => void; let release!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    let calls = 0;
    const first = run(() => Effect.promise(() => { calls++; entered(); return barrier; }).pipe(Effect.as(noChanges)));
    await started;
    try {
      await run(() => { calls++; return Effect.succeed(noChanges); });
      expect(calls).toBe(1);
      expect((await state(secondConversation.id)).summary_state).toBe("summarizing");
    } finally { release(); }
    await first;
    expect(calls).toBe(1);
    expect((await state(secondConversation.id)).summary_state).toBe("summarized");
    expect(await runtime.runPromise(resetSummary(secondConversation.id))).toBe(false);
  });
  it("requeues the whole batch after a late segment and resets every failed batch participant", async () => {
    const first = await create(); const second = await create();
    await save([segment(first.id, 0, "first batch conversation"), segment(second.id, 0, "second batch conversation")]);
    await close(first.id); await close(second.id);
    const before = await memory();
    await run((request) => Effect.promise(async () => {
      expect(JSON.stringify(request.prompt)).toContain("first batch conversation");
      expect(JSON.stringify(request.prompt)).toContain("second batch conversation");
      await save([segment(second.id, 1, "late correction")]);
      return { ...noChanges, summary: { id: null, notes: "must not apply stale batch", from_transcript: [segmentFixture.id] } };
    }));
    expect(await memory()).toEqual(before);
    for (const c of [first, second]) expect((await state(c.id)).summary_state).toBe("awaiting-summary");
    await run(() => Effect.fail(new TranscriptError({ message: "batch failed" })));
    for (const c of [first, second]) {
      expect((await state(c.id)).summary_state).toBe("summarizing");
      expect((await state(c.id)).summary_error).toContain("failed");
    }
    expect(await runtime.runPromise(resetSummary(second.id))).toBe(true);
    for (const c of [first, second]) expect((await state(c.id)).summary_state).toBe("awaiting-summary");
    await run((request) => {
      expect(JSON.stringify(request.prompt)).toContain("late correction");
      return Effect.succeed(noChanges);
    });
    for (const c of [first, second]) expect((await state(c.id)).summary_state).toBe("summarized");
  });
  it("rolls back a whole batch when its results attempt an unauthorized update", async () => {
    const first = await create(); const second = await create();
    const sources = [segment(first.id), segment(second.id)];
    await save(sources); await close(first.id); await close(second.id);
    const before = await memory();
    await run(() => Effect.succeed(Schema.decodeUnknownSync(PitchUpdates)({ summary: { id: before.summary[0]!.id, notes: "must roll back", from_transcript: [sources[0]!.id] }, referrals: [], feedback: [{
      id: crypto.randomUUID(), explanation: "foreign", from_transcript: [sources[0]!.id],
    }] })));
    expect(await memory()).toEqual(before);
    for (const c of [first, second]) expect((await state(c.id)).summary_state).toBe("summarizing");
    await runtime.runPromise(resetSummary(first.id));
    await run(() => Effect.succeed(noChanges));
  });
  it("runs a different schema and writer through the same orchestration without mixing modes", async () => {
    const Results = Schema.Struct({ accepted: Schema.Boolean });
    const type = "match";
    const conversation = await create(type);
    await save([segment(conversation.id, 0, "only this mode's transcript")]); await close(conversation.id);
    const writes: Array<typeof Results.Type> = [];
    const mode: InterviewMode<typeof Results> = {
      modeName: type, summarizationEnabled: true, resultsSchema: Results, resultObjectName: "test_results",
      prepareConsultantPrompt: () => Effect.succeed({ instructions: "test", delegationInstructions: "test", tools: [] }),
      prepareSummarizerPrompt: (_user, transcripts) => {
        expect(transcripts.map((t) => t.conversation_id)).toContain(conversation.id);
        return Effect.succeed(JSON.stringify(transcripts));
      },
      saveSummaryResults: (user, results) => Effect.sync(() => { expect(user).toBe(participant); writes.push(results); }),
    };
    await runtime.runPromise(Effect.flatMap(InterviewModes, (modes) => summarizePending.pipe(
      Effect.provideService(InterviewModes, { ...modes, match: registerInterviewMode(mode) }),
      Effect.provideService(SummaryModel, { generate: (request) => {
        expect(request.schema).toBe(Results);
        expect(request.objectName).toBe("test_results");
        return Effect.succeed('{"accepted":true}');
      } }),
    )));
    expect(writes).toEqual([{ accepted: true }]);
    expect((await state(conversation.id)).summary_state).toBe("summarized");
  });
  it("rolls back unauthorized updates and preserves human follow-up fields on valid corrections", async () => {
    const prior = await memory();
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      expect((yield* Effect.exit(sql.withTransaction(applyUpdates(participant, Schema.decodeUnknownSync(PitchUpdates)({ summary: { id: prior.summary[0]!.id, notes: "must roll back", from_transcript: prior.summary[0]!.from_transcript }, referrals: [], feedback: [{ id: crypto.randomUUID(), explanation: "foreign", from_transcript: prior.summary[0]!.from_transcript }] }), prior.summary[0]!.from_transcript))))._tag).toBe("Failure");
    }));
    expect(await memory()).toEqual(prior);
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE pitch.feedback SET follow_up = 'human follow-up', followed_up_at = CURRENT_TIMESTAMP WHERE pitchee_id = ${participant}`;
      yield* sql.withTransaction(applyUpdates(participant, { summary: null, referrals: [], feedback: [{ id: prior.feedback[0]!.id, explanation: "Launch in one city first", from_transcript: prior.feedback[0]!.from_transcript }] }, prior.feedback[0]!.from_transcript));
    }));
    expect((await memory()).feedback[0]).toMatchObject({ follow_up: "human follow-up", explanation: "Launch in one city first" });
    expect((await memory()).feedback[0]!.followed_up_at).not.toBeNull();
  });
  it("rejects revoked mode writes, preserves the other mode, and fences results revoked during analysis", async () => {
    const pitch = await create();
    await save([segment(pitch.id)]); await close(pitch.id);
    const prior = await memory();
    await run(() => Effect.promise(async () => {
      await runtime.runPromise(Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE pitch.pitchees SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${participant}`;
      }));
      return { ...noChanges, summary: { id: null, notes: "revoked result must not persist", from_transcript: [segmentFixture.id] } };
    }));
    expect((await state(pitch.id)).summary_state).toBe("awaiting-summary");
    await expect(create("pitch")).rejects.toBeDefined();
    await expect(save([segment(pitch.id, 1)])).rejects.toBeDefined();
    await expect(close(pitch.id)).rejects.toBeDefined();
    await expect(memory()).rejects.toBeDefined();
    await run(() => Effect.die("Revoked users must not invoke the model"));
    const match = await create("match");
    expect(await save([segment(match.id)])).toBe(1);
    await close(match.id);
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE pitch.pitchees SET deleted_at = NULL WHERE id = ${participant}`;
    }));
    expect(await memory()).toEqual(prior);
    await run(() => Effect.succeed(noChanges));
    expect((await state(pitch.id)).summary_state).toBe("summarized");
  });

  it("stores each chunk as one row and expands mixed old/new rows for the summarizer, including late chunks", async () => {
    const conversation = await create();
    const legacy = segment(conversation.id, 0, "Legacy words");
    const events = [
      { ...legacy.event, event_id: legacy.event.event_id, delta: " Hello", type: "session.output_transcript.delta" },
      { ...legacy.event, event_id: "chunk-user", delta: " Wait", start_ms: 200, end_ms: 400 },
      { ...legacy.event, event_id: "chunk-late", delta: " Michael", start_ms: 0, end_ms: 100, type: "session.output_transcript.delta" },
    ];
    const chunk = Schema.decodeUnknownSync(TranscriptChunk)({ ...legacy, id: crypto.randomUUID(), sequence: 1, event: { type: "transcript.chunk", events } });
    expect(await save([legacy, chunk])).toBe(2);
    const before = await state(conversation.id);
    expect(await save([chunk])).toBe(0);
    expect(await state(conversation.id)).toEqual(before);
    await close(conversation.id);
    await run((input) => {
      const text = JSON.stringify(input.prompt);
      for (const event of [legacy.event, ...chunk.event.events]) expect(text).toContain(event.delta);
      expect(text).not.toContain("transcript.chunk");
      return Effect.succeed({ ...noChanges, feedback: [{ id: null, explanation: "Chunk evidence", from_transcript: [chunk.id] }] });
    });
    expect((await memory()).feedback.find((entry) => entry.explanation === "Chunk evidence")?.from_transcript).toEqual([chunk.id]);
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`SELECT event FROM interview.transcripts WHERE conversation_id = ${conversation.id} ORDER BY sequence`;
      expect(rows).toHaveLength(2);
      expect(rows[1]!.event).toEqual(chunk.event);
    }));
    const late = Schema.decodeUnknownSync(TranscriptChunk)({ ...chunk, id: crypto.randomUUID(), sequence: 2, event: { type: "transcript.chunk", events: [{ ...legacy.event, event_id: "last", delta: "Actually English" }] } });
    await save([late]);
    expect((await state(conversation.id)).summary_state).toBe("awaiting-summary");
    await run((input) => {
      const text = JSON.stringify(input.prompt);
      expect(text).toContain("Legacy words"); expect(text).toContain(" Michael"); expect(text).toContain("Actually English");
      return Effect.succeed(noChanges);
    });
    expect((await state(conversation.id)).summary_state).toBe("summarized");
  });

  it("uses revision columns and nonempty UUID arrays on every domain output table", async () => {
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const table of ["summary", "referrals", "feedback"]) {
        const columns = yield* sql`SELECT column_name, udt_name FROM information_schema.columns WHERE table_schema = 'pitch' AND table_name = ${table}`;
        expect(columns.map((c) => c.column_name)).not.toContain("updated_at");
        expect(columns.map((c) => c.column_name)).not.toContain("deleted_at");
        expect(columns).toContainEqual({ column_name: "superseded_at", udt_name: "timestamp" });
        expect(columns).toContainEqual({ column_name: "from_transcript", udt_name: "_uuid" });
      }
      expect((yield* Effect.exit(sql`INSERT INTO pitch.feedback (pitchee_id, explanation, from_transcript) VALUES (${participant}, 'invalid', ARRAY[]::uuid[])`))._tag).toBe("Failure");
    }));
  });
  it("supersedes all three kinds atomically, retaining content, evidence, and human follow-up", async () => {
    const conversation = await create();
    const source = segment(conversation.id);
    await save([source]);
    const prior = await memory();
    const changes = Schema.decodeUnknownSync(PitchUpdates)({
      summary: { id: prior.summary[0]!.id, notes: "Revised notes", from_transcript: [source.id, ...prior.summary[0]!.from_transcript] },
      referrals: [{ ...prior.referrals[0], id: prior.referrals[0]!.id, name: "Ana corrected", from_transcript: [source.id] }],
      feedback: [{ id: prior.feedback[0]!.id, explanation: "Revised feedback", from_transcript: [source.id, source.id] }],
    });
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE pitch.referrals SET followed_up_at = CURRENT_TIMESTAMP WHERE id = ${prior.referrals[0]!.id}`;
      yield* applyUpdates(participant, changes, [source.id]);
      for (const table of ["summary", "referrals", "feedback"] as const) {
        const old = (yield* sql`SELECT * FROM ${sql(`pitch.${table}`)} WHERE id = ${prior[table][0]!.id}`)[0]!;
        expect(old.superseded_at).not.toBeNull();
        expect(old.from_transcript).toEqual(prior[table][0]!.from_transcript);
        const current = (yield* sql`SELECT * FROM ${sql(`pitch.${table}`)} WHERE supersedes = ${old.id}`)[0]!;
        expect(current.superseded_at).toBeNull();
        expect(current.id).not.toBe(old.id);
        expect(current.from_transcript).toContain(source.id);
        if (table === "summary") expect(old.notes).toBe(prior.summary[0]!.notes);
        if (table === "referrals") { expect(old.name).toBe(prior.referrals[0]!.name); expect(current.followed_up_at).toEqual(old.followed_up_at); }
        if (table === "feedback") { expect(old.explanation).toBe(prior.feedback[0]!.explanation); expect(current.follow_up).toBe(old.follow_up); expect(current.from_transcript).toEqual([source.id]); }
      }
    }));
    const current = await memory();
    expect(current.summary).toHaveLength(1);
    await expect(runtime.runPromise(applyUpdates(participant, changes, [source.id]))).rejects.toBeDefined();
    expect(await memory()).toEqual(current);
  });
  it("rejects nonexistent, wrong-mode, foreign-user and out-of-batch evidence and duplicate targets without partial writes", async () => {
    const pitch = await create(); const match = await create("match");
    const source = segment(pitch.id); const wrongMode = segment(match.id);
    await save([source, wrongMode]);
    const foreign = await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const email = `foreign-${crypto.randomUUID()}@example.com`;
      yield* provisionParticipant({ email, name: "Other", pitchPrompt: "Pitch" });
      const user = (yield* sql`SELECT id FROM auth.users WHERE email = ${email}`)[0]!.id;
      const conversation = crypto.randomUUID(); const row = segment(conversation);
      yield* sql`INSERT INTO interview.conversations (id,user_id,mode,openai_session_id) VALUES (${conversation},${user},'pitch',${crypto.randomUUID()})`;
      yield* sql`INSERT INTO interview.transcripts (id,conversation_id,sequence,created_at,event) VALUES (${row.id},${conversation},0,${row.created_at},${JSON.stringify(row.event)}::jsonb)`;
      return row;
    }));
    const before = await memory();
    for (const [citation, batch] of [[segmentFixture.id, [segmentFixture.id]], [wrongMode.id, [wrongMode.id]], [foreign.id, [foreign.id]], [source.id, []]] as const) {
      await expect(runtime.runPromise(applyUpdates(participant, { summary: null, referrals: [], feedback: [{ id: null, explanation: "invalid", from_transcript: [citation] }] }, batch))).rejects.toBeDefined();
    }
    const entry = { id: before.feedback[0]!.id, explanation: "duplicate target", from_transcript: [source.id] };
    await expect(runtime.runPromise(applyUpdates(participant, { summary: null, referrals: [], feedback: [entry, entry] }, [source.id]))).rejects.toBeDefined();
    expect(await memory()).toEqual(before);
  });

  it("sends current database summary notes to the voice API at startup and reloads them for every call", async () => {
    const requests: Array<{ session: { instructions: string; input: Array<{ type: string; role: string; content: Array<{ type: string; text: string }> }>; delegation: { responses: { instructions: string } } } }> = [];
    const gateway = SessionGatewayLive.pipe(
      Layer.provide(configLayer({ OPENAI_API_KEY: "mock-key" })),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
        expect(request.url).toBe("https://api.openai.com/v1/live/sessions");
        expect(request.body._tag).toBe("Uint8Array");
        if (request.body._tag === "Uint8Array") requests.push(JSON.parse(new TextDecoder().decode(request.body.body)));
        return HttpClientResponse.fromWeb(request, Response.json({ session: { id: `live_${crypto.randomUUID()}` }, transport: { type: "webrtc", sdp: "mock-answer" } }, { status: 201 }));
      })))),
    );
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const email = `recall-${crypto.randomUUID()}@example.com`;
      yield* provisionParticipant({ email, name: "Recall test", pitchPrompt: "Speak English" });
      const id = Schema.decodeUnknownSync(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email = ${email}`)[0]!.id);
      const user = yield* (yield* Participants).findByUser(id);
      if (!user) throw new Error("Test participant was not provisioned");
      const conversation = yield* (yield* TranscriptStore).create(id, "pitch", Schema.decodeUnknownSync(LiveSessionId)(`live_${crypto.randomUUID()}`));
      const source = segment(conversation.id, 0, 'Remember the word "swordfish" for next time.');
      yield* (yield* TranscriptStore).save(id, [source]);
      const notes = 'User asked the assistant to remember the word "swordfish" for the next time they ask.';
      yield* applyUpdates(id, { summary: { id: null, notes, from_transcript: [source.id] }, referrals: [], feedback: [] }, [source.id]);
      const session = yield* SessionGateway;
      yield* session.create("mock-offer", "pitch", user);
      const first = requests[0]!.session;
      expect(first.input).toHaveLength(1);
      expect(first.input[0]).toMatchObject({ type: "message", role: "developer", content: [{ type: "input_text" }] });
      expect(first.input[0]!.content[0]!.text).toContain(JSON.stringify(notes));
      expect(first.instructions).toContain("Read the summary notes before answering a recall question");
      expect(first.delegation.responses.instructions).toContain(JSON.stringify(notes));
      const prior = yield* readMemory(id);
      yield* applyUpdates(id, { summary: { id: prior.summary[0]!.id, notes: "The current code-word is marigold.", from_transcript: [source.id] }, referrals: [], feedback: [] }, [source.id]);
      yield* session.create("another-offer", "pitch", user);
      const second = requests[1]!.session;
      expect(JSON.stringify(second.input)).toContain("marigold");
      expect(JSON.stringify(second)).not.toContain("swordfish");
      expect(second.delegation.responses.instructions).toContain("marigold");
    }).pipe(Effect.provide(gateway), Effect.provide(ParticipantsLive)));
    expect(requests).toHaveLength(2);
  });

});
