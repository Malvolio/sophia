import { reportFailure, withCause } from "@shared/diagnostics";
import { betterAuth } from "better-auth/minimal";
import { Context, Effect, Layer, Schema } from "effect";
import { databaseLayer } from "../database/layer";
import { AuthUserId } from "@shared/participant";
import { SqlClient } from "effect/sql";
import { AuthConfigSchema } from "./config";
import { authOptions } from "./options";
import { AuthenticationError, AuthenticationUnavailableError } from "@shared/live";

export class Authentication extends Context.Service<Authentication, {
  readonly handle: (request: Request) => Effect.Effect<Response, AuthenticationError>;
  readonly requireSession: (headers: Headers) => Effect.Effect<typeof AuthUserId.Type, AuthenticationError | AuthenticationUnavailableError>;
}>()("Authentication") {}

export const authenticationLayer = (bindings: unknown, database: Layer.Layer<SqlClient.SqlClient, unknown> = databaseLayer(bindings)) => Layer.unwrap(Effect.gen(function* () {
  const config = yield* Schema.decodeUnknownEffect(AuthConfigSchema)(bindings);
  return Layer.effect(Authentication, Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const auth = betterAuth(authOptions(sql, config));
    return {
      handle: (request: Request) => Effect.tryPromise({ try: () => auth.handler(request), catch: (cause) => withCause(new AuthenticationError({ message: "Authentication is temporarily unavailable." }), cause) }).pipe(Effect.tapError(reportFailure("Authentication.handle"))),
      requireSession: (headers: Headers) => Effect.tryPromise({
        try: () => auth.api.getSession({ headers }),
        catch: (cause) => withCause(new AuthenticationUnavailableError({ message: "The server could not check your sign-in session. The database may be temporarily unavailable. Please try again." }), cause),
      }).pipe(Effect.tapError(reportFailure("Authentication.requireSession")), Effect.flatMap((session): Effect.Effect<typeof AuthUserId.Type, AuthenticationError | AuthenticationUnavailableError> => session ? Schema.decodeUnknownEffect(AuthUserId)(session.user.id).pipe(Effect.tapError(reportFailure("Authentication.decodeIdentity")), Effect.mapError((cause) => withCause(new AuthenticationUnavailableError({ message: "Invalid session identity." }), cause))) : Effect.fail(new AuthenticationError({ message: "Sign in to continue." })))),
    };
  })).pipe(Layer.provide(database));
}));

