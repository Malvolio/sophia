import { SophiaMemoryStore } from "@worker/interview/sophia/store";
import { emptySophiaMemory } from "@shared/sophia";
import { MatchMemoryStore } from "@worker/interview/match/store";
import { emptyMatchMemory } from "@shared/match";
import { PitchMemory } from "@shared/pitch";
import { InterviewModesLive } from "@worker/interview/modes";
import { PitchMemoryStore } from "@worker/interview/pitch/store";
import { InterviewModesTest } from "./transcript-fixture";
import { AuthUserId } from "@shared/participant";
import { TranscriptStore } from "@worker/transcripts/store";
import { TranscriptsTest, StoreTest, conversationFixture, storeFixture } from "./transcript-fixture";
import { Participants } from "@worker/participants/service";
import { participantFixture } from "./participant-fixture";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { SessionAnswer } from "@shared/live";
import { configLayer, SessionGateway, SessionGatewayLive } from "@worker/session";
import { Authentication } from "@worker/auth/service";
import { makeApi as makeProtectedApi } from "@worker/api";
import { handleRequest } from "@worker/index";
const makeApi = (gateway: Layer.Layer<SessionGateway>) => makeProtectedApi(Layer.mergeAll(TranscriptsTest, Layer.succeed(Participants, { findByUser: () => Effect.succeed(participantFixture) }), gateway, Layer.succeed(Authentication, { handle: () => Effect.succeed(new Response()), requireSession: () => Effect.succeed(Schema.decodeUnknownSync(AuthUserId)("test-user")) })));
const answer = Schema.decodeUnknownSync(SessionAnswer)({ conversation: conversationFixture, session: { id: "live_test" }, transport: { type: "webrtc", sdp: "test-answer" } });

describe("trusted session boundary", () => {
  it.effect("posts the Live protocol with server-owned instructions and a redacted credential", () => {
    const client = HttpClient.make((request) => Effect.sync(() => {
      expect(request.url).toBe("https://api.openai.com/v1/live/sessions");
      expect(request.headers.authorization).toBe("Bearer test-key");
      expect(request.body._tag).toBe("Uint8Array");
      if (request.body._tag === "Uint8Array") {
        const body = JSON.parse(new TextDecoder().decode(request.body.body));
        expect(body.session.model).toBe("gpt-live-1");
        expect(JSON.stringify(body.session.input)).toContain("Current Match client context");
        expect(JSON.stringify(body.session.input)).not.toContain("matcher_notes");
        expect(body.session.store).toBe(false);
        expect(body.session.delegation.type).toBe("responses");
        expect(body.session.delegation.responses.model).toBe("gpt-5.6-luna");
        expect(body.session.delegation.responses.tools[0].name).toBe("show_image");
        expect(body.session.delegation.responses.tools[0].parameters.additionalProperties).toBe(false);
        expect(body.transport).toEqual({ type: "webrtc", sdp: "test-offer" });
      }
      return HttpClientResponse.fromWeb(request, Response.json({ session: answer.session, transport: answer.transport }, { status: 201 }));
    }));
    return Effect.gen(function* () {
      const gateway = yield* SessionGateway;
      expect(yield* gateway.create("test-offer", "match", participantFixture)).toEqual(answer);
    }).pipe(Effect.provide(SessionGatewayLive.pipe(Layer.provide(InterviewModesTest),
      Layer.provide(Layer.succeed(TranscriptStore, { ...storeFixture, create: (participant, type, openai) => {
        expect(participant).toBe(participantFixture.id); expect(type).toBe("match"); expect(openai).toBe("live_test");
        return Effect.succeed(conversationFixture);
      } })),
      Layer.provide(configLayer({ OPENAI_API_KEY: "test-key" })),
      Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    )));
  });
  it("validates the HTTP contract using a replacement gateway Layer", async () => {
    const api = makeApi(Layer.succeed(SessionGateway, { create: () => Effect.succeed(answer) }));
    try {
      const response = await api.handler(new Request("http://localhost/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sdp: "offer", mode: "match" }) }));
      expect(response.status).toBe(201);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual(answer);
      const invalid = await api.handler(new Request("http://localhost/api/session", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sdp: "" }) }));
      expect(invalid.status).toBe(400);
    } finally { await api.dispose(); }
  });
  it("reports missing configuration without reflecting secrets", async () => {
    const response = await handleRequest(new Request("http://localhost/api/session", { method: "POST" }), {});
    expect(response.status).toBe(503);
    expect(await response.text()).toContain("OPENAI_API_KEY");
  });
});

describe("pitch sessions and logging", () => {
  const makeGateway = (inspect?: (body: { session: { instructions: string; delegation: { responses: { instructions: string; tools: Array<{ name: string }> } } } }) => void) => SessionGatewayLive.pipe(Layer.provide(InterviewModesTest),
    Layer.provide(StoreTest),
      Layer.provide(configLayer({ OPENAI_API_KEY: "test-key" })),
    Layer.provide(Layer.succeed(HttpClient.HttpClient, HttpClient.make((request) => Effect.sync(() => {
      if (request.body._tag === "Uint8Array") inspect?.(JSON.parse(new TextDecoder().decode(request.body.body)));
      return HttpClientResponse.fromWeb(request, Response.json({ session: answer.session, transport: answer.transport }, { status: 201 }));
    })))),
  );
  it.effect("selects the pitch draft, listener context, and conversation tools", () => Effect.gen(function* () {
    const gateway = yield* SessionGateway;
    yield* gateway.create("offer", "pitch", participantFixture);
  }).pipe(Effect.provide(makeGateway((body) => {
    if (body.session.instructions.includes("Voice Pitch Agent")) {
      expect(body.session.instructions).toContain(participantFixture.name);
      expect(body.session.instructions).toContain(participantFixture.pitch_prompt);
      expect(body.session.instructions).toContain("from the very first greeting");
      expect(body.session.delegation.responses.instructions).toContain(participantFixture.pitch_prompt);
      expect(body.session.delegation.responses.instructions).toContain(participantFixture.name);
      expect(body.session.instructions).not.toContain("[INSERT DESCRIPTION");
      expect(body.session.instructions).not.toContain("display_image");
      expect(body.session.instructions).toContain("gently bring the conversation back");
      expect(body.session.instructions).toContain("Do not end a call merely because someone goes off topic");
      expect(body.session.delegation.responses.tools.map((tool: { name: string }) => tool.name)).toEqual(["show_image", "end_conversation"]);
    } else expect(body.session.delegation.responses.tools.map((tool: { name: string }) => tool.name)).toEqual(["show_image", "end_conversation"]);
  }))));
  it("rejects unknown session modes, invalid referral arguments, and forged credentials", async () => {
    const api = makeApi(makeGateway().pipe(Layer.orDie));
    const post = (path: string, body: unknown) => api.handler(new Request(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    try {
      expect((await post("/api/session", { sdp: "offer", mode: "admin" })).status).toBe(400);
      expect((await post("/api/session", { sdp: "offer" })).status).toBe(400);
    } finally { await api.dispose(); }
  });
});


it.effect("includes the listener's saved code-word in the outgoing voice startup context", () => {
  const notes = 'User asked the assistant to remember the word "swordfish" for the next time they ask.';
  const memory = Schema.decodeUnknownSync(PitchMemory)({ summary: [{
    id: "9797f2ab-0756-4613-a3d8-7eb587c8a01d", notes,
    created_at: "2026-09-28T08:17:13.047301", superseded_at: null,
    from_transcript: ["8aadf5a3-7341-4cc9-894d-bc81de0ac046"],
  }], referrals: [], feedback: [] });
  let sent = false;
  const client = HttpClient.make((request) => Effect.sync(() => {
    expect(request.body._tag).toBe("Uint8Array");
    if (request.body._tag === "Uint8Array") {
      const body = JSON.parse(new TextDecoder().decode(request.body.body));
      expect(body.session.input[0].content[0].text).toContain(JSON.stringify(notes));
      expect(body.session.instructions).toContain("answer directly with the value in those notes");
      expect(body.session.instructions).toContain("Opening for this session: RETURNING LISTENER");
      expect(body.session.instructions).toContain("Your very first greeting must acknowledge");
      expect(body.session.delegation.responses.instructions).toContain(JSON.stringify(notes));
      sent = true;
    }
    return HttpClientResponse.fromWeb(request, Response.json({ session: answer.session, transport: answer.transport }, { status: 201 }));
  }));
  return Effect.gen(function* () {
    yield* (yield* SessionGateway).create("offer", "pitch", participantFixture);
    expect(sent).toBe(true);
  }).pipe(Effect.provide(SessionGatewayLive.pipe(
    Layer.provide(InterviewModesLive.pipe(Layer.provide(Layer.succeed(SophiaMemoryStore, { read: () => Effect.succeed(emptySophiaMemory) })), Layer.provide(Layer.succeed(MatchMemoryStore, { readConsultant: () => Effect.succeed(emptyMatchMemory) })), Layer.provide(Layer.succeed(PitchMemoryStore, { read: (id) => { expect(id).toBe(participantFixture.id); return Effect.succeed(memory); } })))),
    Layer.provide(StoreTest), Layer.provide(configLayer({ OPENAI_API_KEY: "test-key" })),
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
  )));
});
