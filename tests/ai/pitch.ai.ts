import { setupDatabase } from "@worker/database/setup";
import { makePitchMode } from "@worker/interview/pitch/mode";
import { registerInterviewMode } from "@worker/interview/mode";
import { SummaryLanguageModelLive } from "@worker/transcripts/model";
import { AuthUserId } from "@shared/participant";
import { ConversationId, Segment } from "@shared/transcripts";

import { afterAll, beforeAll, expect, it } from "vitest";
import { Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { PgClient } from "@effect/sql-pg";
import { FetchHttpClient } from "effect/http";
import { SqlClient } from "effect/sql";
import { SummaryModel, SummaryModelLive } from "@worker/transcripts/analyzer";
import { configLayer } from "@worker/session";
import { readMemory } from "@worker/interview/pitch/store";
import { provisionParticipant } from "@worker/participants/provision";

// Deliberately excluded from normal test discovery. This suite incurs OpenAI charges.
const enabled = process.env.RUN_PAID_AI_TESTS === "1" && !!process.env.TRANSCRIPT_TEST_DATABASE_URL;
const runtime = ManagedRuntime.make(Layer.merge(
  PgClient.layer({ url: Redacted.make(process.env.TRANSCRIPT_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false }),
  SummaryModelLive.pipe(Layer.provide(SummaryLanguageModelLive),Layer.provide(configLayer(process.env)), Layer.provide(FetchHttpClient.layer)),
));
beforeAll(async () => { if (enabled) await runtime.runPromise(setupDatabase); });
afterAll(() => runtime.dispose());
const cases = [
  { name: "language preference", dialog: [
    ["assistant", "Hola, ¿te gustaría que te cuente cómo funciona?"],
    ["user", "Actually, can we talk in English? My Spanish is rusty these days."],
    ["assistant", "Of course. What would you like to know?"],
    ["user", "I'm a technical founder, so feel free to go into the architecture."],
  ], verify: (memory: Awaited<ReturnType<typeof analyze>>) => { expect(memory.summary[0]?.notes).toMatch(/English/i); expect(memory.referrals).toHaveLength(0); } },
  { name: "all referral fields", dialog: [
    ["assistant", "Do you know anyone who might find this interesting?"],
    ["user", "Yes, talk to Ana Rivera. She invests in dating startups and knows how to build local communities."],
    ["assistant", "How could we reach her?"],
    ["user", "Ana at example dot com. Her phone is plus one, five five five, one two three, four five six seven."],
    ["assistant", "So ana@example.com and +1 555 123 4567?"],
    ["user", "Exactly. Tell her I thought her experience with marketplace liquidity would be useful."],
  ], verify: (memory: Awaited<ReturnType<typeof analyze>>) => {
    expect(memory.referrals).toHaveLength(1);
    const referral = memory.referrals[0]!;
    expect(referral.name).toMatch(/Ana Rivera/); expect(referral.email).toBe("ana@example.com");
    expect(String(referral.phone_number).replace(/\D/g, "")).toBe("15551234567");
    expect(referral.explanation).toMatch(/liquidity|marketplace|communit/i);
    expect(referral.followed_up_at).toBeNull();
  } },
  { name: "feedback without invented contacts", dialog: [
    ["assistant", "What worries you about the idea?"],
    ["user", "I'd start in just one city. If you spread the launch out, there won't be enough compatible people nearby."],
    ["assistant", "Would someone like an investor be worth talking to?"],
    ["user", "Maybe eventually, but I don't have anyone to suggest. Please focus on the density problem first."],
  ], verify: (memory: Awaited<ReturnType<typeof analyze>>) => {
    expect(memory.feedback.length).toBeGreaterThan(0); expect(memory.feedback[0]?.explanation).toMatch(/city|density|local/i);
    expect(memory.feedback[0]?.follow_up).toBeNull(); expect(memory.feedback[0]?.followed_up_at).toBeNull();
    expect(memory.referrals).toHaveLength(0);
  } },
];
function analyze(dialog: string[][]) {
  return runtime.runPromise(Effect.gen(function* () {
    const email = `ai-eval-${crypto.randomUUID()}@example.com`;
    yield* provisionParticipant({ email, name: "AI test", pitchPrompt: "Prefers Spanish" });
    const sql = yield* SqlClient.SqlClient;
    const participant = Schema.decodeUnknownSync(AuthUserId)((yield* sql`SELECT id FROM auth.users WHERE email=${email}`)[0]!.id);
    const conversation = Schema.decodeUnknownSync(ConversationId)(crypto.randomUUID());
    const history = dialog.map(([speaker, delta], sequence) => Schema.decodeUnknownSync(Segment)({ id: crypto.randomUUID(), conversation_id: conversation, created_at: new Date().toISOString(), sequence, event: { event_id: crypto.randomUUID(), type: `session.${speaker === "user" ? "input" : "output"}_transcript.delta`, delta, start_ms: sequence * 1000, end_ms: (sequence + 1) * 1000 } }));
    yield* sql`INSERT INTO interview.conversations (id, user_id, mode, openai_session_id) VALUES (${conversation}, ${participant}, 'pitch', ${`eval_${conversation}`})`;
    for (const row of history) yield* sql`INSERT INTO interview.transcripts (id, conversation_id, sequence, created_at, event)
      VALUES (${row.id}, ${conversation}, ${row.sequence}, ${row.created_at}, ${JSON.stringify(row.event)}::jsonb)`;
    const mode = registerInterviewMode(makePitchMode({ read: () => Effect.die("not used") }));
    const updates = yield* (yield* SummaryModel).generate({ prompt: yield* mode.prepareSummarizerPrompt(participant, history), schema: mode.resultsSchema, objectName: mode.resultObjectName });
    yield* sql.withTransaction(mode.saveSummaryResults(participant, updates, history.map((row) => row.id)));
    return yield* readMemory(participant);
  }));
}
for (const scenario of cases) it.skipIf(!enabled)(scenario.name, async () => scenario.verify(await analyze(scenario.dialog)), 120000);
