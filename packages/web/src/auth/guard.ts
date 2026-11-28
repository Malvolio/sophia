import { withCause } from "@shared/diagnostics";
import { redirect } from "@tanstack/react-router";
import { Data, Effect } from "effect";
import { participantAccessError } from "@shared/participant";
import type { SessionMode } from "@shared/live";
import { BrowserAuth } from "./service";

export function safeReturnTo(value: unknown): string {
  if (typeof value !== "string") return "/match";
  const path = value.split(/[?#]/)[0]?.replace(/\/$/, "");
  return path === "/match" || path === "/pitch" || path === "/sophia" ? value : "/match";
}
export class SignInRequired extends Data.TaggedError("SignInRequired")<{ unavailable: boolean }> {}
export class RouteAccessDenied extends Data.TaggedError("RouteAccessDenied")<{ message: string }> {}
export const authorizeRoute = Effect.fn("BrowserAuth.authorizeRoute")(function* (mode: SessionMode) {
  const auth = yield* BrowserAuth;
  const signedIn = yield* auth.signedIn.pipe(Effect.mapError((cause) => withCause(new SignInRequired({ unavailable: true }), cause)));
  if (!signedIn) return yield* new SignInRequired({ unavailable: false });
  const participant = yield* auth.participant;
  const message = participantAccessError(participant, mode);
  if (message) return yield* new RouteAccessDenied({ message });
});
// TanStack owns redirects; the domain workflow above remains one injectable Effect.
export const routeAuthorization = (mode: SessionMode, href: string) => authorizeRoute(mode).pipe(
  Effect.catchTag("SignInRequired", (error) => Effect.fail(redirect({
    to: "/sign-in", search: { returnTo: safeReturnTo(href), error: error.unavailable ? "session_unavailable" : undefined },
  }))),
);
