import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { PgClient } from "@effect/sql-pg";
import { Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { AuthUserId } from "@shared/participant";
import { LiveSessionId } from "@shared/live";
import { Segment } from "@shared/transcripts";
import { SophiaUpdates } from "@shared/sophia";
import { setupDatabase } from "@worker/database/setup";
import { setupSophiaDatabase } from "@worker/database/setup-sophia";
import { provisionParticipant } from "@worker/participants/provision";
import { Participants, ParticipantsLive } from "@worker/participants/service";
import { TranscriptStore, TranscriptStoreLive } from "@worker/transcripts/store";
import { InterviewModesLive } from "@worker/interview/modes";
import { MatchMemoryStoreLive } from "@worker/interview/match/store";
import { PitchMemoryStoreLive } from "@worker/interview/pitch/store";
import { SophiaMemoryStoreLive, applySophiaUpdates, readSophiaMemory } from "@worker/interview/sophia/store";
import { FeedbackEmail, FeedbackEmailBun, FeedbackEmailError } from "@worker/interview/sophia/email";
import { deliverFeedback, pendingFeedbackUsers } from "@worker/interview/sophia/delivery";
import { SummaryModel } from "@worker/transcripts/analyzer";
import { processInterviews, pendingInterviewUsers } from "@worker/transcripts/processing";
import { segmentFixture } from "./transcript-fixture";

describe.skipIf(!process.env.SOPHIA_TEST_DATABASE_URL)("Sophia PostgreSQL integration (mock AI and email)", () => {
  const database = PgClient.layer({ url: Redacted.make(process.env.SOPHIA_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false, maxConnections: 4 });
  const modes = InterviewModesLive.pipe(Layer.provide(SophiaMemoryStoreLive), Layer.provide(PitchMemoryStoreLive), Layer.provide(MatchMemoryStoreLive), Layer.provide(database));
  const runtime = ManagedRuntime.make(Layer.mergeAll(database, modes, ParticipantsLive.pipe(Layer.provide(database)), TranscriptStoreLive.pipe(Layer.provide(database))));
  const run = runtime.runPromise.bind(runtime);
  const query = (statement: string) => run(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement)));
  const find = (user: typeof AuthUserId.Type) => run(Effect.flatMap(Participants, (service) => service.findByUser(user)));
  const account = (email: string) => run(Effect.gen(function* () {
    yield* provisionParticipant({ email, sophia: true, pitch: true, name: "Architecture User" });
    const sql = yield* SqlClient.SqlClient;
    return yield* Schema.decodeUnknownEffect(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email = ${email}`)[0]!.id);
  }));
  const source = (user: typeof AuthUserId.Type, mode = "sophia") => run(Effect.gen(function* () {
    const store = yield* TranscriptStore;
    const c = yield* store.create(user, mode, Schema.decodeUnknownSync(LiveSessionId)(`live_${crypto.randomUUID()}`));
    const segment = Schema.decodeUnknownSync(Segment)({ ...segmentFixture, id: crypto.randomUUID(), conversation_id: c.id,
      event: { ...segmentFixture.event, delta: "I work at Acme. Please ask a human to discuss evidence retention and contradictions with me." } });
    yield* store.save(user, [segment]);
    yield* store.close(user, c.id);
    return segment;
  }));
  const updates = (s: Segment, id: string | null = null) => Schema.decodeUnknownSync(SophiaUpdates)({
    state: { id, employer_project: "Acme", notes: "Interested in evidence retention; requested human attention.", from_transcript: [s.id] },
    feedback: [{ explanation: "Please discuss retention and contradiction handling with me.", from_transcript: [s.id] }],
  });
  beforeAll(() => run(setupDatabase));
  afterAll(() => runtime.dispose());

  it("provisions independently, preserves omitted grants and memory across revocation/regrant", async () => {
    const email = "provision@sophia.test";
    const user = await account(email);
    const s = await source(user);
    await run(applySophiaUpdates(user, updates(s), [s.id]));
    await run(provisionParticipant({ email, match: true, sophiaPrompt: "An architecture prospect" }));
    expect(await find(user)).toMatchObject({ sophia_id: user, client_id: user, pitchee_id: user });
    await run(provisionParticipant({ email, sophia: false }));
    expect(await find(user)).toMatchObject({ sophia_id: null, client_id: user, pitchee_id: user });
    await expect(run(readSophiaMemory(user))).rejects.toBeDefined();
    await expect(source(user)).rejects.toBeDefined();
    await run(provisionParticipant({ email, sophia: true }));
    expect((await run(readSophiaMemory(user))).state!.employer_project).toBe("Acme");
    await expect(run(setupSophiaDatabase)).rejects.toBeDefined();
    expect((await run(readSophiaMemory(user))).feedback).toHaveLength(1);
    expect((await run(readSophiaMemory(user))).prospect.prompt).toBe("An architecture prospect");
    await expect(run(provisionParticipant({ email, sophia: false, sophiaPrompt: "Invalid" }))).rejects.toBeDefined();
  });

  it("commits summary and feedback atomically, retries failed email without another AI call, and suppresses repeat delivery", async () => {
    const user = await account("delivery@sophia.test");
    const s = await source(user);
    const generate = vi.fn(() => Effect.succeed(JSON.stringify(updates(s))));
    const send = vi.fn(() => Effect.fail(new FeedbackEmailError({ message: "offline" })) as Effect.Effect<"sent", FeedbackEmailError>);
    const process = () => run(processInterviews(user).pipe(Effect.provideService(SummaryModel, { generate }), Effect.provideService(FeedbackEmail, { send })));
    await expect(process()).rejects.toBeDefined();
    expect((await run(readSophiaMemory(user))).feedback).toHaveLength(1);
    expect((await query(`SELECT summary_state FROM interview.conversations WHERE id = '${s.conversation_id}'`))[0]).toMatchObject({ summary_state: "summarized" });
    expect(await run(pendingInterviewUsers)).toContain(user);
    send.mockImplementation(() => Effect.succeed("sent"));
    await process();
    await process();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(await run(pendingFeedbackUsers)).not.toContain(user);
    expect((await query(`SELECT email_status FROM sophia.feedback WHERE prospect_id = '${user}'`))[0]).toMatchObject({ email_status: "sent" });
  });

  it("revises prospect state, preserves immutable feedback and human responses, and injects Bun no-send", async () => {
    const user = await account("revision@sophia.test");
    const s = await source(user);
    await run(applySophiaUpdates(user, updates(s), [s.id]));
    const before = await run(readSophiaMemory(user));
    const old = before.feedback[0]!;
    await query(`UPDATE sophia.feedback SET response = 'Owner replied' WHERE id = '${old.id}'`);
    const next = await source(user);
    const changes = updates(next, before.state!.id);
    await run(applySophiaUpdates(user, { ...changes, state: { ...changes.state!, notes: "Updated knowledge" },
      feedback: [{ explanation: "Follow-up: retention was clarified; please discuss access controls.", from_transcript: [next.id] }] }, [next.id]));
    const saved = await run(readSophiaMemory(user));
    expect(saved.state).toMatchObject({ supersedes: before.state!.id, notes: "Updated knowledge" });
    expect(saved.state!.id).not.toBe(before.state!.id);
    const states = await query(`SELECT id, notes, superseded_at FROM sophia.prospect_state WHERE prospect_id = '${user}'`);
    expect(states).toHaveLength(2);
    expect(states).toContainEqual(expect.objectContaining({ id: before.state!.id, notes: before.state!.notes, superseded_at: expect.any(Date) }));
    expect(saved.feedback).toHaveLength(2);
    expect(saved.feedback.find((f) => f.id === old.id)).toMatchObject({ explanation: old.explanation, response: "Owner replied" });
    expect(saved.feedback[0]).not.toHaveProperty("supersedes");
    await run(deliverFeedback(user).pipe(Effect.provide(FeedbackEmailBun)));
    const deliveries = await query(`SELECT email_status FROM sophia.feedback WHERE prospect_id = '${user}'`);
    expect(deliveries).toEqual([{ email_status: "skipped" }, { email_status: "skipped" }]);
  });

  it("rolls back state and feedback for invalid evidence or stale targets", async () => {
    const user = await account("evidence@sophia.test");
    const other = await account("other@sophia.test");
    const s = await source(user);
    await run(applySophiaUpdates(user, updates(s), [s.id]));
    const before = await run(readSophiaMemory(user));
    const old = before.state!;
    const wrongMode = await source(user, "pitch");
    const foreign = await source(other);
    for (const wrong of [wrongMode, foreign]) await expect(run(applySophiaUpdates(user, updates(wrong, old.id), [wrong.id]))).rejects.toBeDefined();
    await expect(run(applySophiaUpdates(user, updates(s, null), [s.id]))).rejects.toBeDefined();
    expect(await run(readSophiaMemory(user))).toEqual(before);
    expect(await query(`SELECT id FROM sophia.feedback WHERE prospect_id = '${user}'`)).toHaveLength(1);
  });

  it("deduplicates repeated feedback and denies stale state targets without changing provisioned prompts", async () => {
    const user = await account("deduplicate@sophia.test");
    const s = await source(user);
    await run(applySophiaUpdates(user, updates(s), [s.id]));
    const before = await run(readSophiaMemory(user));
    await run(applySophiaUpdates(user, { state: null, feedback: [...updates(s).feedback, ...updates(s).feedback] }, [s.id]));
    expect((await run(readSophiaMemory(user))).feedback).toHaveLength(1);
    const next = await source(user);
    await run(applySophiaUpdates(user, updates(next, before.state!.id), [next.id]));
    await expect(run(applySophiaUpdates(user, updates(next, before.state!.id), [next.id]))).rejects.toBeDefined();
    expect((await run(readSophiaMemory(user))).prospect).toEqual(before.prospect);
  });

  it("concurrent delivery claims send each feedback row only once", async () => {
    const user = await account("concurrent@sophia.test");
    const s = await source(user);
    await run(applySophiaUpdates(user, updates(s), [s.id]));
    const send = vi.fn(() => Effect.sleep("100 millis").pipe(Effect.as("sent" as const)));
    const deliver = () => run(deliverFeedback(user).pipe(Effect.provideService(FeedbackEmail, { send })));
    await Promise.all([deliver(), deliver()]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});
