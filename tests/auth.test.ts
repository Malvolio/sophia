import { BrowserAuth, BrowserAuthDemo, BrowserAuthError } from "@web/auth/service";
import { TranscriptsTest, segmentFixture } from "./transcript-fixture";
import { Participants } from "@worker/participants/service";
import { expect, it, vi } from "vitest";
import { Effect, Layer } from "effect";
import { routeAuthorization, safeReturnTo } from "@web/auth/guard";
import { Authentication } from "@worker/auth/service";
import { SessionGateway } from "@worker/session";
import { AuthenticationError } from "../packages/shared/src/live";
import { makeApi } from "@worker/api";

it("redirects missing or unavailable sessions while preserving the destination", async () => {
  for (const signedIn of [Effect.succeed(false), Effect.fail(new BrowserAuthError({ message: "offline" }))]) {
    await expect(Effect.runPromise(routeAuthorization("pitch", "/pitch").pipe(Effect.provideService(BrowserAuth, {
      signedIn, signInEmail: () => Effect.void, participant: Effect.die("must not load participation"), signIn: () => Effect.void, signOut: Effect.void,
    })))).rejects.toMatchObject({ options: { to: "/sign-in", search: { returnTo: "/pitch" } } });
  }
  await expect(Effect.runPromise(routeAuthorization("match", "/match").pipe(Effect.provide(BrowserAuthDemo)))).resolves.toBeUndefined();
});
it("restricts callback destinations to protected app pages", () => {
  for (const path of ["https://evil.example", "//evil.example", "/\\evil.example", "/sign-in", undefined]) expect(safeReturnTo(path)).toBe("/match");
  expect(safeReturnTo("/pitch/?test=1#hello")).toBe("/pitch/?test=1#hello");
  expect(safeReturnTo("/match/")).toBe("/match/");
  expect(safeReturnTo("/pitch?test=1")).toBe("/pitch?test=1");
});
it("rejects unauthenticated backend requests before invoking either gateway operation", async () => {
  const create = vi.fn(() => Effect.die("must not run"));
  
  const check = vi.fn(() => Effect.fail(new AuthenticationError({ message: "Sign in to continue." })));
  const api = makeApi(Layer.mergeAll(TranscriptsTest, 
    Layer.succeed(Participants, { findByUser: () => Effect.die("must not load participant before auth") }),
    Layer.succeed(SessionGateway, { create }),
    Layer.succeed(Authentication, { handle: () => Effect.succeed(new Response()), requireSession: check }),
  ));
  try {
    for (const mode of ["match", "pitch"]) {
      const result = await api.handler(new Request("http://localhost/api/session", { method: "POST", headers: { "Content-Type": "application/json", Cookie: "forged=yes" }, body: JSON.stringify({ mode, sdp: "offer" }) }));
      expect(result.status).toBe(401);
    }
    const result = await api.handler(new Request("http://localhost/api/transcripts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id: "forged", segments: [segmentFixture] }) }));
    expect(result.status).toBe(401);
    expect(check).toHaveBeenCalledTimes(3);
    expect(create).not.toHaveBeenCalled();
  } finally { await api.dispose(); }
});
