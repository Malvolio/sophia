import { SophiaMemoryStoreLive } from "@worker/interview/sophia/store";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { AuthUserId } from "@shared/participant";
import { MatchUpdates, FactsFields, RequirementsFields, matchTables } from "@shared/match";
import { Segment, TranscriptError } from "@shared/transcripts";
import { setupDatabase } from "@worker/database/setup";
import { setupMatchDatabase } from "@worker/database/setup-match";
import { provisionParticipant } from "@worker/participants/provision";
import { InterviewModes, InterviewModesLive } from "@worker/interview/modes";
import { MatchMemoryStoreLive, applyMatchUpdates, readMatchMemory, readConsultantMemory } from "@worker/interview/match/store";
import { PitchMemoryStoreLive } from "@worker/interview/pitch/store";
import { SummaryModel, type SummaryRequest } from "@worker/transcripts/analyzer";
import { summarizeForUser, resetSummary } from "@worker/transcripts/summarizer";

const noChanges = { facts: null, requirements: null, preferences: null, consultant_notes: null, matcher_notes: null, public_notes: null };
const unknownFacts = Object.fromEntries(Object.keys(FactsFields).map((key) => [key, null]));
const unknownCriteria = Object.fromEntries(Object.keys(RequirementsFields).map((key) => [key, null]));
const changes = (value: unknown) => Schema.decodeUnknownSync(MatchUpdates, { onExcessProperty: "error" })(value);

describe.skipIf(!process.env.MATCH_TEST_DATABASE_URL)("Match PostgreSQL/PostGIS integration", () => {
  const database = PgClient.layer({ url: Redacted.make(process.env.MATCH_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false, maxConnections: 4 });
  const modes = InterviewModesLive.pipe(Layer.provide(SophiaMemoryStoreLive), Layer.provide(PitchMemoryStoreLive), Layer.provide(MatchMemoryStoreLive), Layer.provide(database));
  const runtime = ManagedRuntime.make(Layer.merge(database, modes));
  let client: typeof AuthUserId.Type;
  let other: typeof AuthUserId.Type;
  const memory = () => runtime.runPromise(readMatchMemory(client));
  const conversation = (owner = client, mode = "match") => runtime.runPromise(Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = crypto.randomUUID();
    yield* sql`INSERT INTO interview.conversations (id, user_id, mode, openai_session_id, closed_at)
      VALUES (${id}, ${owner}, ${mode}, ${crypto.randomUUID()}, CURRENT_TIMESTAMP)`;
    return id;
  }));
  const transcript = (id: string, sequence = 0) => runtime.runPromise(Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const segment = yield* Schema.decodeUnknownEffect(Segment)({ id: crypto.randomUUID(), conversation_id: id, sequence,
      created_at: "2026-09-29T00:00:00.000Z", event: { type: "session.input_transcript.delta", event_id: crypto.randomUUID(), delta: "Client evidence", start_ms: 0, end_ms: 1000 } });
    yield* sql`INSERT INTO interview.transcripts (id, conversation_id, sequence, created_at, event)
      VALUES (${segment.id}, ${id}, ${sequence}, CURRENT_TIMESTAMP, ${JSON.stringify(segment.event)}::jsonb)`;
    yield* sql`UPDATE interview.conversations SET transcript_revision = transcript_revision + 1 WHERE id = ${id}`;
    return segment;
  }));
  const state = (id: string) => runtime.runPromise(Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return (yield* sql`SELECT summary_state, summary_error FROM interview.conversations WHERE id = ${id}`)[0]!;
  }));
  const run = (generate: (request: SummaryRequest) => Effect.Effect<unknown, TranscriptError>) => runtime.runPromise(
    summarizeForUser(client).pipe(Effect.provideService(SummaryModel, { generate: (request) => generate(request).pipe(Effect.map(JSON.stringify)) })),
  );
  beforeAll(async () => {
    await runtime.runPromise(Effect.gen(function* () {
      const connection = yield* SqlClient.SqlClient;
      yield* connection.withTransaction(Effect.gen(function* () {
        yield* connection`SET LOCAL search_path TO auth, interview, match, pitch`;
        yield* setupDatabase;
      }));
      const sql = yield* SqlClient.SqlClient;
      for (const email of ["client@test.example", "other@test.example"]) yield* provisionParticipant({ email, match: true, pitch: true });
      client = yield* Schema.decodeUnknownEffect(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email = 'client@test.example'`)[0]!.id);
      other = yield* Schema.decodeUnknownEffect(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email = 'other@test.example'`)[0]!.id);
    }));
  });
  afterAll(() => runtime.dispose());

  it("summarizes all six typed snapshots atomically and supplies five to the next Consultant", async () => {
    const id = await conversation(); const source = await transcript(id);
    const evidence = { id: null, reason: "Direct client statements", from_transcript: [source.id] };
    const result = changes({
      facts: { ...unknownFacts, ...evidence, birth_year: 1991, height_cm: 178, languages: ["en", "vi"], location: { longitude: 106.7, latitude: 10.8 }, more_children_wanted: { lower: 0, upper: 2 }, relationship_goal: ["long-term"] },
      requirements: { ...unknownCriteria, ...evidence, birth_year: { lower: 1980, upper: 2000 }, more_children_wanted: { lower: 0, upper: null }, height_cm: { lower: null, upper: null }, sex: ["female"], max_distance_km: 32 },
      preferences: { ...unknownCriteria, ...evidence, height_cm: { lower: 160, upper: 180 }, number_of_children: { lower: 0, upper: 0 } },
      consultant_notes: { ...evidence, notes: "Ask about weekends" },
      matcher_notes: { ...evidence, notes: "PRIVATE MATCHER SENTINEL" },
      public_notes: { ...evidence, notes: "Enjoys weekend hikes" },
    });
    let calls = 0;
    await run((request) => {
      calls++; expect(request.schema).toBe(MatchUpdates); expect(request.objectName).toBe("match_updates");
      expect(JSON.stringify(request.prompt)).toContain(source.id);
      return Effect.succeed(result);
    });
    expect(calls).toBe(1); expect((await state(id)).summary_state).toBe("summarized");
    const saved = await memory();
    for (const table of matchTables) expect(saved[table][0]).toMatchObject({ ...result[table], id: expect.any(String) });
    const consultant = await runtime.runPromise(readConsultantMemory(client));
    expect(consultant).not.toHaveProperty("matcher_notes");
    expect(JSON.stringify(consultant)).not.toContain("PRIVATE MATCHER SENTINEL");
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Proves this capability never even touches the sixth table.
      yield* sql.withTransaction(Effect.gen(function* () {
        yield* sql`SET LOCAL search_path TO auth, interview, match, pitch`;
        yield* sql`ALTER TABLE match.matcher_notes RENAME TO hidden_matcher_notes`;
        expect(yield* readConsultantMemory(client)).toEqual(consultant);
        yield* sql`ALTER TABLE match.hidden_matcher_notes RENAME TO matcher_notes`;
      }));
      const rows = yield* sql`SELECT more_children_wanted::text AS value FROM match.facts WHERE client_id = ${client}`;
      expect(rows[0]!.value).toBe("[0,3)");
    }));
  });

  it("supersedes full snapshots, preserves old evidence, and reads all six existing records for summarization", async () => {
    const before = await memory(); const id = await conversation(); const source = await transcript(id);
    const old = before.facts[0]!;
    await run((request) => {
      expect(JSON.stringify(request.prompt)).toContain("PRIVATE MATCHER SENTINEL");
      expect(JSON.stringify(request.prompt)).toContain(old.id);
      return Effect.succeed({ ...noChanges, facts: { ...old, height_cm: 179, reason: "Corrected stated height", from_transcript: [...old.from_transcript, source.id] } });
    });
    const after = await memory();
    expect(after.facts[0]).toMatchObject({ height_cm: 179, location: old.location, from_transcript: [...old.from_transcript, source.id] });
    expect(after.facts[0]!.id).not.toBe(old.id);
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`SELECT id, supersedes, superseded_at, height_cm, from_transcript FROM match.facts WHERE client_id = ${client} ORDER BY created_at, id`;
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.id === old.id)).toMatchObject({ height_cm: 178, from_transcript: old.from_transcript, superseded_at: expect.any(Date) });
      expect(rows.find((r) => r.id === after.facts[0]!.id)).toMatchObject({ supersedes: old.id, superseded_at: null });
    }));
    await expect(runtime.runPromise(setupMatchDatabase)).rejects.toBeDefined();
    expect(await memory()).toEqual(after);
  });

  it("rejects foreign/stale predecessors and evidence from another mode, client, deleted row, or outside the batch", async () => {
    const before = await memory(); const id = await conversation(); const source = await transcript(id);
    const otherId = await conversation(other); const foreign = await transcript(otherId);
    const pitchId = await conversation(client, "pitch"); const pitch = await transcript(pitchId);
    await runtime.runPromise(Effect.gen(function* () { const sql = yield* SqlClient.SqlClient; yield* sql`UPDATE interview.conversations SET summary_state = 'summarized' WHERE id = ${pitchId}`; }));
    const deleted = await transcript(id, 1);
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE interview.transcripts SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${deleted.id}`;
    }));
    const old = before.public_notes[0]!;
    for (const patch of [
      { id: crypto.randomUUID(), from_transcript: [source.id] },
      { id: null, from_transcript: [source.id] },
      { from_transcript: [foreign.id] }, { from_transcript: [pitch.id] }, { from_transcript: [deleted.id] },
      { from_transcript: old.from_transcript },
      { from_transcript: [source.id, ...before.matcher_notes[0]!.from_transcript, crypto.randomUUID()] },
    ]) {
      const output = changes({ ...noChanges, public_notes: { ...old, notes: "Must reject", ...patch } });
      await expect(runtime.runPromise(applyMatchUpdates(client, output, [source.id, foreign.id, pitch.id, deleted.id]))).rejects.toBeDefined();
      expect(await memory()).toEqual(before);
    }
    // An actual other client's row is not an authorized predecessor, including public notes.
    await runtime.runPromise(applyMatchUpdates(other, changes({ ...noChanges, public_notes: { id: null, notes: "Other", reason: "Other's statement", from_transcript: [foreign.id] } }), [foreign.id]));
    const foreignMemory = await runtime.runPromise(readMatchMemory(other));
    await expect(runtime.runPromise(applyMatchUpdates(client, changes({ ...noChanges, public_notes: { ...old, id: foreignMemory.public_notes[0]!.id, from_transcript: [source.id] } }), [source.id]))).rejects.toBeDefined();
    expect(await runtime.runPromise(readMatchMemory(other))).toEqual(foreignMemory);
    await run(() => Effect.succeed(noChanges));
  });

  it("rolls back earlier table writes and leaves failed conversation batches visible", async () => {
    const before = await memory(); const id = await conversation(); const source = await transcript(id);
    await run(() => Effect.succeed({ ...noChanges,
      facts: { ...before.facts[0]!, height_cm: 180, from_transcript: [source.id] },
      public_notes: { ...before.public_notes[0]!, id: crypto.randomUUID(), from_transcript: [source.id] },
    }));
    expect(await memory()).toEqual(before);
    expect(await state(id)).toMatchObject({ summary_state: "summarizing", summary_error: expect.any(String) });
    await runtime.runPromise(resetSummary(source.conversation_id));
    await run(() => Effect.succeed(noChanges));
    expect((await state(id)).summary_state).toBe("summarized");
  });

  it("rejects model identity fields and fences a transcript changed during generation", async () => {
    const before = await memory(); const id = await conversation(); const source = await transcript(id);
    await run(() => Effect.succeed({ ...noChanges, matcher_notes: { ...before.matcher_notes[0]!, client_id: other, from_transcript: [source.id] } }));
    expect(await memory()).toEqual(before);
    expect((await state(id)).summary_state).toBe("summarizing");
    await runtime.runPromise(resetSummary(source.conversation_id));
    await run(() => Effect.promise(async () => {
      await transcript(id, 1);
      return { ...noChanges, consultant_notes: { ...before.consultant_notes[0]!, notes: "Stale generation", from_transcript: [source.id] } };
    }));
    expect(await memory()).toEqual(before);
    expect((await state(id)).summary_state).toBe("awaiting-summary");
    await run(() => Effect.succeed(noChanges));
    expect((await state(id)).summary_state).toBe("summarized");
  });

  it("excludes revoked clients from both prompt reads and writes", async () => {
    const saved = await memory();
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE match.clients SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${client}`;
    }));
    await expect(memory()).rejects.toBeDefined();
    await expect(runtime.runPromise(readConsultantMemory(client))).rejects.toBeDefined();
    await expect(runtime.runPromise(applyMatchUpdates(client, changes(noChanges), []))).rejects.toBeDefined();
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE match.clients SET deleted_at = NULL WHERE id = ${client}`;
      const registry = yield* InterviewModes;
      expect(registry.match.summarizationEnabled).toBe(true);
    }));
    expect(await memory()).toEqual(saved);
  });
});
