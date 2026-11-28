import { Effect, Schema } from "effect";
import { expect, it, vi } from "vitest";
import { emptySophiaMemory, SophiaMemory, SophiaUpdates } from "@shared/sophia";
import { makeSophiaMode } from "@worker/interview/sophia/mode";
import { FeedbackEmail, FeedbackEmailBun, feedbackEmailCloudflare } from "@worker/interview/sophia/email";
import { participantFixture } from "./participant-fixture";
import { parseProvisionArguments } from "@worker/participants/cli";
import { sophiaSummarizerPrompt } from "@worker/interview/sophia/summary-prompt";

it("supplies only Sophia context, including provisioned description and human responses, and opens with continuity", async () => {
  const id = "10000000-0000-4000-8000-000000000001";
  const memory = Schema.decodeUnknownSync(SophiaMemory)({
    prospect: { prompt: "An onboarding architect" },
    state: { id, employer_project: "Acme", notes: "Prefers German; exploring onboarding", from_transcript: [id], created_at: "then", superseded_at: null, supersedes: null },
    feedback: [
      { id, explanation: "Original concern", from_transcript: [id], created_at: "then", response: "Discussed" },
      { id: "10000000-0000-4000-8000-000000000002", explanation: "Corrected concern; please call", from_transcript: [id], created_at: "now", response: null },
    ],
  });
  const prompt = await Effect.runPromise(makeSophiaMode({ read: () => Effect.succeed(memory) }).prepareConsultantPrompt(participantFixture));
  const all = JSON.stringify(prompt);
  expect(all).not.toMatch(/yente|Spanish speaking VC|matchmaker/i);
  expect(prompt.initialContext).toContain("Acme");
  expect(prompt.initialContext).toContain("An onboarding architect");
  expect(prompt.instructions).toContain("the system emails it");
  expect(prompt.instructions).toContain("recursive irony");
  expect(prompt.initialContext).toContain("Original concern");
  expect(prompt.initialContext).toContain("Corrected concern; please call");
  expect(prompt.initialContext).toContain("Discussed");
  expect(prompt.instructions).toContain("RETURNING USER");
  expect(prompt.tools.map((tool) => tool.name)).toEqual(["end_conversation"]);
  const first = await Effect.runPromise(makeSophiaMode({ read: () => Effect.succeed(emptySophiaMemory) }).prepareConsultantPrompt(participantFixture));
  expect(first.instructions).toContain("FIRST CONVERSATION");
});
it("requires bounded project names and evidence, and specifies consolidation and human attention", () => {
  const valid = { state: null, feedback: [] };
  expect(Schema.is(SophiaUpdates)(valid)).toBe(true);
  expect(Schema.is(SophiaUpdates)({ ...valid, state: { id: null, employer_project: "a".repeat(201), notes: "", from_transcript: [] } })).toBe(false);
  expect(Schema.is(SophiaUpdates)({ ...valid, feedback: [{ explanation: "Please call", from_transcript: [] }] })).toBe(false);
  const instructions = JSON.stringify(sophiaSummarizerPrompt);
  expect(instructions).toContain("ALL substantive feedback");
  expect(instructions).toContain("ANY expressed desire for human attention");
  expect(instructions).toContain("SAME conversation");
});
it("parses Sophia grants/revocations independently", () => {
  expect(parseProvisionArguments(["a@example.com", "--sophia", "true"])).toMatchObject({ sophia: true, pitch: undefined, match: undefined });
  expect(parseProvisionArguments(["a@example.com", "--sophia", "false"])).toMatchObject({ sophia: false });
  for (const value of ["yes", ""]) expect(() => parseProvisionArguments(["a@example.com", "--sophia", value])).toThrow();
});
it("excludes provisioning prompts, feedback identities, and human responses from model writes", () => {
  const decode = Schema.decodeUnknownSync(SophiaUpdates, { onExcessProperty: "error" });
  const source = "10000000-0000-4000-8000-000000000001";
  for (const extra of [{ response: "Forged reply" }, { id: source }, { supersedes: source }, { email_status: "sent" }]) {
    expect(() => decode({ state: null, feedback: [{ explanation: "Issue", from_transcript: [source], ...extra }] })).toThrow();
  }
  expect(() => decode({ state: null, feedback: [], prospect: { prompt: "Injected" } })).toThrow();
  expect(parseProvisionArguments(["a@example.com", "--sophia-prompt", "An architect"])).toMatchObject({ sophiaPrompt: "An architect" });
  expect(() => parseProvisionArguments(["a@example.com", "--sophia-prompt"])).toThrow();
});
it("injects no-send for Bun and validates Cloudflare configuration at layer construction", async () => {
  const message = { subject: "Sophia feedback", text: "<test> & feedback" };
  const send = vi.fn(async () => ({ messageId: "message-1" }));
  const bindings = { SOPHIA_EMAIL: { send }, SOPHIA_FEEDBACK_TO: "owner@example.com", SOPHIA_FEEDBACK_FROM: "sophia@example.com" };
  const program = Effect.flatMap(FeedbackEmail, (email) => email.send(message));
  expect(await Effect.runPromise(program.pipe(Effect.provide(FeedbackEmailBun)))).toBe("skipped");
  expect(send).not.toHaveBeenCalled();
  expect(await Effect.runPromise(program.pipe(Effect.provide(feedbackEmailCloudflare(bindings))))).toBe("sent");
  expect(send).toHaveBeenCalledWith({ from: { email: "sophia@example.com", name: "Sophia" }, to: "owner@example.com", ...message, html: "<pre>&lt;test&gt; &amp; feedback</pre>" });
  await expect(Effect.runPromise(program.pipe(Effect.provide(feedbackEmailCloudflare({ ...bindings, SOPHIA_FEEDBACK_TO: "bad\naddress" }))))).rejects.toBeDefined();
  expect(send).toHaveBeenCalledTimes(1);
  send.mockRejectedValueOnce(new Error("offline"));
  await expect(Effect.runPromise(program.pipe(Effect.provide(feedbackEmailCloudflare(bindings))))).rejects.toMatchObject({ _tag: "FeedbackEmailError" });
});
