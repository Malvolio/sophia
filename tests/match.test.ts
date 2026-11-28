import { readFileSync } from "node:fs";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { FactsFields, RequirementsFields, MatchUpdates, emptyMatchMemory } from "@shared/match";
import { makeMatchMode } from "@worker/interview/match/mode";
import { registerInterviewMode } from "@worker/interview/mode";
import { matchSummaryPrompt } from "@worker/interview/match/summary-prompt";
import { matchSchemaSql } from "@worker/../db/facts-schema";
import { participantFixture } from "./participant-fixture";

export const noMatchChanges = { facts: null, requirements: null, preferences: null, consultant_notes: null, matcher_notes: null, public_notes: null };
export const unknownFacts = Object.fromEntries(Object.keys(FactsFields).map((key) => [key, null]));
export const unknownCriteria = Object.fromEntries(Object.keys(RequirementsFields).map((key) => [key, null]));
const evidence = { id: null, reason: "Client stated this", from_transcript: ["20000000-0000-4000-8000-000000000001"] };
const decode = (value: unknown) => Schema.decodeUnknownSync(MatchUpdates, { onExcessProperty: "error" })(value);

it("keeps the portable setup SQL identical to its authoritative file", () => {
  expect(matchSchemaSql).toBe(readFileSync(new URL("../packages/worker/db/facts.sql", import.meta.url), "utf8"));
});
it("validates complete snapshots, inclusive ranges, language membership, coordinates, and unknown fields", () => {
  expect(decode(noMatchChanges)).toEqual(noMatchChanges);
  const valid = { ...noMatchChanges, facts: { ...unknownFacts, ...evidence, languages: ["en", "vi"], location: { longitude: 106.7, latitude: 10.8 }, more_children_wanted: { lower: 0, upper: 2 } } };
  expect(decode(valid)).toEqual(valid);
  for (const patch of [
    { number_of_children: -1 }, { height_cm: 0 }, { birth_year: 1.5 }, { languages: ["zz"] },
    { location: { longitude: 181, latitude: 0 } }, { more_children_wanted: { lower: 3, upper: 2 } },
    { sex: "inferred" }, { from_transcript: [] }, { from_transcript: ["event_1"] }, { reason: "" },
    { client_id: "other-client" }, { supersedes: crypto.randomUUID() }, { arbitrary_field: true },
  ]) expect(() => decode({ ...valid, facts: { ...valid.facts, ...patch } })).toThrow();
  expect(() => decode({ ...noMatchChanges, facts: evidence })).toThrow();
  expect(() => decode({ ...noMatchChanges, other_clients: [] })).toThrow();
});
it("excludes matcher notes even when a replacement Consultant store returns extra fields", async () => {
  const saved = { ...emptyMatchMemory, matcher_notes: [{ notes: "PRIVATE SENTINEL" }] };
  const prompt = await Effect.runPromise(makeMatchMode({ readConsultant: () => Effect.succeed(saved) }).prepareConsultantPrompt(participantFixture));
  expect(prompt.initialContext).toContain('"facts"');
  expect(prompt.initialContext).toContain('"consultant_notes"');
  expect(prompt.initialContext).not.toContain("matcher_notes");
  expect(JSON.stringify(prompt)).not.toContain("PRIVATE SENTINEL");
  expect(prompt.instructions).toContain("cross-client updates are not implemented");
});
it("rejects model-selected client identities before any persistence capability is needed", async () => {
  const mode = registerInterviewMode({ ...makeMatchMode({ readConsultant: () => Effect.succeed(emptyMatchMemory) }),
    prepareSummarizerPrompt: () => Effect.succeed("unused"),
    saveSummaryResults: () => Effect.die("Invalid results must never reach persistence"),
  });
  const result = mode.saveSummaryResults(participantFixture.id, JSON.stringify({ ...noMatchChanges, public_notes: { ...evidence, notes: "Other client", client_id: "forged" } }), []);
  // Invalid output fails before SQL is requested (no SQL layer supplied).
  const exit = await Effect.runPromise(Effect.exit(result));
  expect(exit._tag).toBe("Failure");
  expect(JSON.stringify(exit)).toContain("Summarizer returned invalid results");
});
it("instructs noninteractive extraction, safe public notes, evidence, and inactive cross-client scope", () => {
  const prompt = JSON.stringify(matchSummaryPrompt);
  for (const phrase of ["BOTH matcher_notes AND public_notes", "Cross-client writes are INACTIVE", "history[].id", "event.event_id", "INCLUSIVE", "max_distance_km is kilometers", "negative impression is not an established", "another client", "noninteractive", "no required boolean"])
    expect(prompt).toContain(phrase);
});
