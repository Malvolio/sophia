import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { registerInterviewMode, type InterviewMode } from "@worker/interview/mode";
import { participantFixture } from "./participant-fixture";
import { InterviewModes } from "@worker/interview/modes";
import { InterviewModesTest } from "./transcript-fixture";
import { MatchUpdates } from "@shared/match";
import { PitchUpdates } from "@shared/pitch";

const Results = Schema.Struct({ accepted: Schema.Boolean, explanation: Schema.String });
const writes: Array<typeof Results.Type> = [];
const mode: InterviewMode<typeof Results, never> = {
  modeName: "example", summarizationEnabled: true,
  resultsSchema: Results, resultObjectName: "example_results",
  prepareConsultantPrompt: () => Effect.succeed({ instructions: "Consult", delegationInstructions: "Delegate", tools: [] }),
  prepareSummarizerPrompt: (_user, history) => Effect.succeed(JSON.stringify(history)),
  saveSummaryResults: (_user, results) => Effect.sync(() => { writes.push(results); }),
};
// tsc verifies schema-derived writer inputs, including dissimilar schemas.
function typeContract() {
  mode.saveSummaryResults(participantFixture.id, { accepted: true, explanation: "yes" }, []);
  // @ts-expect-error Pitch results cannot be passed to this mode's writer.
  mode.saveSummaryResults(participantFixture.id, { notes: null, referrals: [], feedback: [] }, []);
  // @ts-expect-error The schema requires a boolean.
  mode.saveSummaryResults(participantFixture.id, { accepted: "yes", explanation: "yes" }, []);
}
void typeContract;

it("accepts an unrelated results schema and strictly validates JSON before the typed writer", async () => {
  writes.length = 0;
  const registered = registerInterviewMode(mode);
  const save = (json: string) => Effect.runPromise(registered.saveSummaryResults(participantFixture.id, json, []));
  await save('{"accepted":true,"explanation":"yes"}');
  expect(writes).toEqual([{ accepted: true, explanation: "yes" }]);
  for (const invalid of ['{', '{}', '{"accepted":"yes","explanation":"yes"}', '{"accepted":true,"explanation":"yes","user_id":"forged"}', '{"notes":null,"referrals":[],"feedback":[]}']) {
    await expect(save(invalid)).rejects.toBeDefined();
  }
  expect(writes).toHaveLength(1);
  expect(registered.resultsSchema).toBe(Results);
});

it("selects both Consultant implementations through the injected registry", async () => {
  await Effect.runPromise(Effect.gen(function* () {
    const modes = yield* InterviewModes;
    const pitch = yield* modes.pitch.prepareConsultantPrompt(participantFixture);
    const match = yield* modes.match.prepareConsultantPrompt(participantFixture);
    expect(pitch.instructions).toContain(participantFixture.pitch_prompt);
    expect(pitch.initialContext).toContain("Saved pitch records");
    expect(match.instructions).toContain("introductory matchmaking conversation");
    expect(match.instructions).not.toContain(participantFixture.pitch_prompt);
    expect(modes.pitch.resultsSchema).toBe(PitchUpdates);
    expect(modes.match.summarizationEnabled).toBe(true);
    expect(Schema.is(MatchUpdates)({})).toBe(false);
  }).pipe(Effect.provide(InterviewModesTest)));
});

it.each([null, "", " \n\t", "Interested in the project"])("resolves the opening before the voice session starts: %j", async (notes) => {
  const { makePitchMode } = await import("@worker/interview/pitch/mode");
  const { PitchMemory } = await import("@shared/pitch");
  const memory = Schema.decodeUnknownSync(PitchMemory)({
    summary: [{ id: "00000000-0000-4000-8000-000000000001", notes,
      created_at: "2026-09-28T00:00:00", superseded_at: null,
      from_transcript: ["00000000-0000-4000-8000-000000000002"] }],
    referrals: [], feedback: [],
  });
  const prompt = await Effect.runPromise(makePitchMode({ read: () => Effect.succeed(memory) }).prepareConsultantPrompt(participantFixture));
  const opening = notes?.trim() ? "RETURNING LISTENER" : "FIRST CONVERSATION";
  expect(prompt.instructions).toContain(`Opening for this session: ${opening}`);
  expect(prompt.delegationInstructions).toContain(`Opening for this session: ${opening}`);
});
