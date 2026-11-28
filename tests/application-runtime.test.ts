import { InterviewModesTest } from "./transcript-fixture";
import { AuthUserId } from "@shared/participant";
import { Schema, Effect, Layer, ManagedRuntime } from "effect";
import { expect, it, vi } from "vitest";
import { Application, ApplicationLive } from "@worker/application";
import { Authentication } from "@worker/auth/service";
import { Participants } from "@worker/participants/service";
import { SessionGateway } from "@worker/session";
import { TranscriptsTest } from "./transcript-fixture";
import { participantFixture } from "./participant-fixture";
import { AuthenticationUnavailableError } from "@shared/live";

it("keeps scoped infrastructure alive across Bun requests and releases it at shutdown", async () => {
  const initialize = vi.fn();
  const close = vi.fn();
  const auth = Layer.effect(Authentication, Effect.gen(function* () {
    yield* Effect.acquireRelease(Effect.sync(initialize), () => Effect.sync(close));
    return { handle: () => Effect.succeed(new Response("auth")), requireSession: () => Effect.succeed(Schema.decodeUnknownSync(AuthUserId)("user")) };
  }));
  const runtime = ManagedRuntime.make(ApplicationLive.pipe(Layer.provide(Layer.mergeAll(
    auth, TranscriptsTest,
    Layer.succeed(Participants, { findByUser: () => Effect.succeed(participantFixture) }),
    Layer.succeed(SessionGateway, { create: () => Effect.die("No AI in this test") }),
  ))));
  try {
    for (let i = 0; i < 3; i++) {
      const response = await runtime.runPromise(Effect.flatMap(Application, (app) => app.handle(new Request("http://localhost/api/participant"))));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(participantFixture);
      expect(close).not.toHaveBeenCalled();
    }
    expect(initialize).toHaveBeenCalledTimes(1);
  } finally { await runtime.dispose(); }
  expect(close).toHaveBeenCalledTimes(1);
});
it("returns 503 rather than signing the user out when the session database is unavailable", async () => {
  const runtime = ManagedRuntime.make(ApplicationLive.pipe(Layer.provide(Layer.mergeAll(
    TranscriptsTest,
    Layer.succeed(Authentication, { handle: () => Effect.succeed(new Response()), requireSession: () => Effect.fail(new AuthenticationUnavailableError({ message: "Database temporarily unavailable" })) }),
    Layer.succeed(Participants, { findByUser: () => Effect.die("must not load participation") }),
    Layer.succeed(SessionGateway, { create: () => Effect.die("must not call AI") }),
  ))));
  try {
    const response = await runtime.runPromise(Effect.flatMap(Application, (app) => app.handle(new Request("http://localhost/api/participant"))));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ _tag: "AuthenticationUnavailableError" });
  } finally { await runtime.dispose(); }
});

it("keeps participation, transcript saving, and closure available without OpenAI configuration", async () => {
  const { sessionGatewayLayer } = await import("@worker/application");
  const runtime = ManagedRuntime.make(ApplicationLive.pipe(Layer.provide(Layer.mergeAll(
    TranscriptsTest,
    sessionGatewayLayer({}).pipe(Layer.provide(InterviewModesTest),Layer.provide(TranscriptsTest)),
    Layer.succeed(Authentication, { handle: () => Effect.succeed(new Response()), requireSession: () => Effect.succeed(participantFixture.id) }),
    Layer.succeed(Participants, { findByUser: () => Effect.succeed(participantFixture) }),
  ))));
  try {
    const { segmentFixture } = await import("./transcript-fixture");
    const request = (path: string, body?: unknown) => runtime.runPromise(Effect.flatMap(Application, (app) => app.handle(new Request(`http://localhost${path}`, {
      method: body ? "POST" : "GET", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    }))));
    expect((await request("/api/participant")).status).toBe(200);
    expect((await request("/api/transcripts", { user_id: participantFixture.id, segments: [segmentFixture] })).status).toBe(200);
    expect((await request("/api/conversations/close", { user_id: participantFixture.id, conversation_id: segmentFixture.conversation_id })).status).toBe(200);
    const session = await request("/api/session", { mode: "pitch", sdp: "offer" });
    expect(session.status).toBe(502);
    expect(await session.json()).toMatchObject({ _tag: "SessionError" });
  } finally { await runtime.dispose(); }
});
