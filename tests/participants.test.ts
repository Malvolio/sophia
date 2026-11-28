import { AuthUserId } from "@shared/participant";
import { TranscriptsTest, conversationFixture } from "./transcript-fixture";
import { expect, it, vi } from "vitest";
import { Schema, Effect, Layer } from "effect";
import { makeApi } from "@worker/api";
import { Authentication } from "@worker/auth/service";
import { Participants } from "@worker/participants/service";
import { SessionGateway } from "@worker/session";
import { participantFixture } from "./participant-fixture";
import { type Participant, ParticipantLookupError } from "../packages/shared/src/participant";
import { parseProvisionArguments } from "@worker/participants/cli";
import { pitchInstructions } from "@worker/pitch-prompt";

const make = (participant: Participant | null, fail = false) => {
  const create = vi.fn(() => Effect.succeed({ conversation: conversationFixture, session: { id: "test" as never }, transport: { type: "webrtc" as const, sdp: "answer" } }));
  const findByUser = vi.fn(() => fail ? Effect.fail(new ParticipantLookupError({ message: "Unavailable" })) : Effect.succeed(participant));
  const api = makeApi(Layer.mergeAll(TranscriptsTest, 
    Layer.succeed(Authentication, { requireSession: () => Effect.succeed(Schema.decodeUnknownSync(AuthUserId)("trusted-user")), handle: () => Effect.succeed(new Response()) }),
    Layer.succeed(Participants, { findByUser }),
    Layer.succeed(SessionGateway, { create }),
  ));
  const post = (mode: string) => api.handler(new Request("http://localhost/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, sdp: "offer", userId: "attacker" }) }));
  return { api, create, findByUser, post };
};
it("denies absent participation and each unavailable mode before contacting OpenAI", async () => {
  for (const participant of [null, { ...participantFixture, client_id: null, pitchee_id: null, sophia_id: null, pitch_prompt: null }]) {
    const { api, post, create } = make(participant);
    try { for (const mode of ["match", "pitch", "sophia"]) expect((await post(mode)).status).toBe(403); expect(create).not.toHaveBeenCalled(); }
    finally { await api.dispose(); }
  }
});
it("checks the two permissions independently and uses only authenticated identity", async () => {
  for (const [participant, allowed, denied] of [
    [{ ...participantFixture, client_id: null }, "pitch", "match"],
    [{ ...participantFixture, pitchee_id: null, pitch_prompt: null }, "match", "pitch"],
  ] as const) {
    const { api, post, create, findByUser } = make(participant);
    try {
      expect((await post(allowed)).status).toBe(201);
      expect((await post(denied)).status).toBe(403);
      expect(findByUser).toHaveBeenCalledWith("trusted-user");
      expect(create).toHaveBeenCalledExactlyOnceWith("offer", allowed, participant);
    } finally { await api.dispose(); }
  }
});
it("returns only the signed-in user's joined participant data and fails closed on database errors", async () => {
  for (const fail of [false, true]) {
    const { api, create, post } = make(participantFixture, fail);
    try {
      const response = await api.handler(new Request("http://localhost/api/participant"));
      expect(response.status).toBe(fail ? 503 : 200);
      if (!fail) expect(await response.json()).toEqual(participantFixture);
      else { expect((await post("match")).status).toBe(503); expect(create).not.toHaveBeenCalled(); }
    } finally { await api.dispose(); }
  }
});
it("inserts name and recipient instructions literally, including dollar replacement tokens", () => {
  const prompt = pitchInstructions({ name: "Test $&", pitch_prompt: "Speak Spanish. $` $'" });
  expect(prompt).toContain("Name: Test $&\nSpeak Spanish. $` $'");
  expect(prompt).not.toContain("[INSERT DESCRIPTION");
});
it("parses explicit boolean flags and quoted descriptions without changing omitted flags", () => {
  expect(parseProvisionArguments(["-m", "false", "person@example.com", "Person", "Name", "-p", "Spanish speaking VC"])).toEqual({ email: "person@example.com", name: "Person Name", match: false, pitch: undefined, sophia: undefined, sophiaPrompt: undefined, pitchPrompt: "Spanish speaking VC" });
  expect(parseProvisionArguments(["person@example.com"]).match).toBeUndefined();
  for (const args of [["-m", "yes"], ["-p"], ["-x"], []]) expect(() => parseProvisionArguments(args)).toThrow();
});

it("allows Pitch with a participant row and no prompt", async () => {
  const { api, post } = make({ ...participantFixture, pitch_prompt: null });
  try { expect((await post("pitch")).status).toBe(201); } finally { await api.dispose(); }
});

it("authorizes Sophia separately and ignores a supplied user identity", async () => {
  const { api, post, create } = make({ ...participantFixture, client_id: null, pitchee_id: null });
  try {
    expect((await post("sophia")).status).toBe(201);
    expect((await post("pitch")).status).toBe(403);
    expect(create).toHaveBeenCalledExactlyOnceWith("offer", "sophia", expect.objectContaining({ id: participantFixture.id }));
  } finally { await api.dispose(); }
  const denied = make({ ...participantFixture, sophia_id: null });
  try { expect((await denied.post("sophia")).status).toBe(403); expect(denied.create).not.toHaveBeenCalled(); }
  finally { await denied.api.dispose(); }
});
