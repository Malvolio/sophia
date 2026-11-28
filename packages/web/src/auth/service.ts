import { reportFailure, withCause } from "@shared/diagnostics";
import { participantRequestError } from "@/auth/participant-error";
import { HttpApiClient } from "effect/http-api";
import { ConsultantApi } from "@shared/live";
import { Participant } from "@shared/participant";
import { Redacted, Schema } from "effect";
import { createAuthClient } from "better-auth/react";
import { Context, Effect, Layer, Data } from "effect";

export class BrowserAuthError extends Data.TaggedError("BrowserAuthError")<{ message: string }> {}
export class BrowserAuth extends Context.Service<BrowserAuth, {
  readonly participant: Effect.Effect<Participant | null, BrowserAuthError>;
  readonly signOut: Effect.Effect<void, BrowserAuthError>;
  readonly signedIn: Effect.Effect<boolean, BrowserAuthError>;
  readonly signInEmail: (email: string, password: Redacted.Redacted<string>) => Effect.Effect<void, BrowserAuthError>;
  readonly signIn: (returnTo: string) => Effect.Effect<void, BrowserAuthError>;
}>()("BrowserAuth") {}
export const BrowserAuthLive = Layer.effect(BrowserAuth, Effect.gen(function* () {
  const api = yield* HttpApiClient.make(ConsultantApi);
  const client = createAuthClient();
  return {
    participant: api.live.participant().pipe(Effect.mapError((error) => withCause(new BrowserAuthError({ message: participantRequestError(error).message }), error))),
    signOut: Effect.tryPromise({ try: () => client.signOut(), catch: (cause) => withCause(new BrowserAuthError({ message: "Could not sign out. Please try again." }), cause) }).pipe(
      Effect.tapError(reportFailure("BrowserAuth.operation")),
      Effect.flatMap((result) => result.error ? Effect.fail(withCause(new BrowserAuthError({ message: "Could not sign out. Please try again." }), result.error)) : Effect.void),
    ),
    signedIn: Effect.tryPromise({ try: () => client.getSession({ query: { disableCookieCache: true } }), catch: (cause) => withCause(new BrowserAuthError({ message: "Could not check your session." }), cause) }).pipe(
      Effect.tapError(reportFailure("BrowserAuth.operation")),
      Effect.flatMap((result) => result.error ? Effect.fail(withCause(new BrowserAuthError({ message: "Sign-in is temporarily unavailable. Please try again." }), result.error)) : Effect.succeed(!!result.data)),
    ),
    signInEmail: (email: string, password: Redacted.Redacted<string>) => Effect.tryPromise({
      try: () => client.signIn.email({ email: email.trim().toLowerCase(), password: Redacted.value(password) }),
      catch: () => new BrowserAuthError({ message: "Sign-in is temporarily unavailable. Please try again." }),
    }).pipe(Effect.flatMap((result) => result.error
      ? Effect.fail(new BrowserAuthError({ message: result.error.status === 401
        ? "Invalid email or password." : "Sign-in is temporarily unavailable. Please try again." }))
      : Effect.void)),
    signIn: (returnTo: string) => Effect.tryPromise({
      try: () => client.signIn.social({ provider: "google", callbackURL: returnTo, errorCallbackURL: `/sign-in?returnTo=${encodeURIComponent(returnTo)}` }),
      catch: (cause) => withCause(new BrowserAuthError({ message: "Could not start Google sign-in." }), cause),
    }).pipe(Effect.tapError(reportFailure("BrowserAuth.operation")),
      Effect.flatMap((result) => result.error ? Effect.fail(withCause(new BrowserAuthError({ message: "Could not start Google sign-in. Please try again." }), result.error)) : Effect.void)),
  };
}));
// The existing offline demo uses no server data or credentials. The backend never accepts this identity.
export const BrowserAuthDemo = Layer.succeed(BrowserAuth, { signedIn: Effect.succeed(true), signInEmail: () => Effect.void, signIn: () => Effect.void, signOut: Effect.void, participant: Effect.succeed(Schema.decodeUnknownSync(Participant)({ id: "00000000-0000-4000-8000-000000000001", name: "Demo", client_id: "00000000-0000-4000-8000-000000000001", sophia_id: "00000000-0000-4000-8000-000000000001", pitchee_id: "00000000-0000-4000-8000-000000000001", pitch_prompt: "A demo listener" })) });
