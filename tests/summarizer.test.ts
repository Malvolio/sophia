import { SummaryLanguageModelLive } from "@worker/transcripts/model";
import { expect, it } from "vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { PitchUpdates, PitchMemory } from "@shared/pitch";
import { SummaryModel, SummaryModelLive } from "@worker/transcripts/analyzer";
import { configLayer } from "@worker/session";
import { insertionTrigger } from "@worker/transcripts/run";
import { pitchInstructions } from "@worker/pitch-prompt";
import { summarizerPrompt } from "@worker/interview/pitch/summary-prompt";
import { participantFixture } from "./participant-fixture";

it("uses strict structured output and rejects refusal, incomplete, or unauthorized AI fields", async () => {
  const valid = { summary: { id: null, notes: "Prefers English", from_transcript: ["00000000-0000-4000-8000-000000000004"] }, referrals: [], feedback: [] };
  const analyze = (body: unknown) => Effect.runPromise(Effect.flatMap(SummaryModel, (ai) => ai.generate({ prompt: "Analyze the transcript", schema: PitchUpdates, objectName: "pitch_updates" }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(PitchUpdates), { onExcessProperty: "error" })))).pipe(Effect.provide(SummaryModelLive.pipe(Layer.provide(SummaryLanguageModelLive),
    Layer.provide(configLayer({ OPENAI_API_KEY: "dummy" })),
    Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
      expect(request.url).toBe("https://api.openai.com/v1/responses");
      if (request.body._tag === "Uint8Array") {
        const sent = JSON.parse(new TextDecoder().decode(request.body.body));
        expect(sent.store).toBe(false);
        expect(sent.text.format.strict).toBe(true);
        expect(sent.text.format.schema.additionalProperties).toBe(false);
        expect(sent.text.format.schema.properties.referrals.items.additionalProperties).toBe(false);
      }
      return HttpClientResponse.fromWeb(request, Response.json({ id: "resp_test", model: "gpt-5-mini", created_at: 0, ...(body as object) }));
    })))),
  ))));
  const response = (text: unknown) => ({ status: "completed", output: [{ id: "msg_test", role: "assistant", status: "completed", type: "message", content: [{ type: "output_text", annotations: [], text: JSON.stringify(text) }] }] });
  expect(await analyze(response(valid))).toEqual(valid);
  await expect(analyze(response({ ...valid, user_id: "unauthorized" }))).rejects.toBeDefined();
  await expect(analyze({ ...response(valid), status: "incomplete" })).rejects.toBeDefined();
  await expect(analyze({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] })).rejects.toBeDefined();
  await expect(analyze({ status: "completed", output: [{ id: "msg_test", role: "assistant", status: "completed", type: "message", content: [{ type: "refusal", refusal: "no" }] }] })).rejects.toBeDefined();
  expect(() => Schema.decodeUnknownSync(PitchUpdates)({ ...valid, referrals: [{ id: "bad" }] })).toThrow();
});
it("coalesces successful-insert notifications without a timer and drains notifications received during work", async () => {
  const finish: Array<() => void> = [];
  let count = 0;
  const notify = insertionTrigger(() => { count++; return new Promise<void>((resolve) => finish.push(resolve)); });
  notify(); notify(); notify();
  expect(count).toBe(1);
  finish.shift()!();
  await new Promise((resolve) => setImmediate(resolve));
  expect(count).toBe(2);
  finish.shift()!();
  await new Promise((resolve) => setImmediate(resolve));
  expect(count).toBe(2);
});
it("puts all saved pitch fields into the next voice prompt", () => {
  const memory = Schema.decodeUnknownSync(PitchMemory)({ summary: [{ id: "00000000-0000-4000-8000-000000000001", notes: "Prefers English", created_at: "created", superseded_at: null, from_transcript: ["00000000-0000-4000-8000-000000000004"], }], referrals: [{ id: "00000000-0000-4000-8000-000000000002", name: "Ana", email: "ana@example.com", phone_number: "123", explanation: "Investor", created_at: "created", superseded_at: null, from_transcript: ["00000000-0000-4000-8000-000000000004"], followed_up_at: "followed" }], feedback: [{ id: "00000000-0000-4000-8000-000000000003", explanation: "Local density", created_at: "created", superseded_at: null, from_transcript: ["00000000-0000-4000-8000-000000000004"], follow_up: "Discussed", followed_up_at: "followed" }] });
  const prompt = pitchInstructions(participantFixture, memory);
  expect(prompt).toContain(JSON.stringify(memory));
  expect(prompt).not.toContain("user_id");
  expect(prompt).not.toContain("record_referral");
  expect(prompt).not.toContain("record_pitch_feedback");
});

it("requires nonempty valid transcript IDs on every result entry", () => {
  for (const from_transcript of [undefined, [], ["event_provider_id"], [null]]) {
    for (const entry of [
      { summary: { id: null, notes: "notes", from_transcript }, referrals: [], feedback: [] },
      { summary: null, referrals: [{ id: null, name: null, email: null, phone_number: null, explanation: "referral", from_transcript }], feedback: [] },
      { summary: null, referrals: [], feedback: [{ id: null, explanation: "feedback", from_transcript }] },
    ]) expect(() => Schema.decodeUnknownSync(PitchUpdates)(entry)).toThrow();
  }
});

it("explains transcript provenance and replacement semantics in the summarizer prompt", () => {
  expect(JSON.stringify(summarizerPrompt)).toContain("from_transcript");
  expect(JSON.stringify(summarizerPrompt)).toContain("history[].id");
  expect(JSON.stringify(summarizerPrompt)).toContain("event.event_id");
  expect(JSON.stringify(summarizerPrompt)).toContain("superseded_at");
});

it("builds strict structured AI output for the complete Match schema", async () => {
  const { MatchUpdates } = await import("@shared/match");
  const valid = { facts: null, requirements: null, preferences: null, consultant_notes: null, matcher_notes: null, public_notes: null };
  let requested = false;
  const result = await Effect.runPromise(Effect.flatMap(SummaryModel, (model) => model.generate({ prompt: "Extract Match records", schema: MatchUpdates, objectName: "match_updates" })).pipe(
    Effect.provide(SummaryModelLive.pipe(Layer.provide(SummaryLanguageModelLive), Layer.provide(configLayer({ OPENAI_API_KEY: "dummy" })),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
        requested = true;
        if (request.body._tag === "Uint8Array") {
          const sent = JSON.parse(new TextDecoder().decode(request.body.body));
          expect(sent.text.format.strict).toBe(true);
          expect(sent.text.format.name).toBe("match_updates");
          expect(sent.text.format.schema.additionalProperties).toBe(false);
          expect(Object.keys(sent.text.format.schema.properties)).toEqual(Object.keys(valid));
        }
        return HttpClientResponse.fromWeb(request, Response.json({ id: "resp_match", model: "gpt-5-mini", created_at: 0, status: "completed", output: [{ id: "msg_match", role: "assistant", status: "completed", type: "message", content: [{ type: "output_text", annotations: [], text: JSON.stringify(valid) }] }] }));
      })))),
    )),
  ));
  expect(requested).toBe(true);
  expect(Schema.decodeUnknownSync(Schema.fromJsonString(MatchUpdates))(result)).toEqual(valid);
});
