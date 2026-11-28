import { PgClient } from "@effect/sql-pg";
import { Data, Effect, Layer, Schema } from "effect";
class DatabaseConfigurationError extends Data.TaggedError(
  "DatabaseConfigurationError",
)<{ message: string }> {}
const DatabaseConfig = Schema.Struct({
  DATABASE_URL: Schema.optional(
    Schema.RedactedFromValue(Schema.NonEmptyString),
  ),
  HYPERDRIVE: Schema.optional(
    Schema.Struct({
      connectionString: Schema.RedactedFromValue(Schema.NonEmptyString),
    }),
  ),
});
export const databaseLayer = (bindings: unknown, local = false) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const database =
        yield* Schema.decodeUnknownEffect(DatabaseConfig)(bindings);
      const url =
        database.HYPERDRIVE?.connectionString ?? database.DATABASE_URL;
      if (!url)
        return yield* Effect.fail(
          new DatabaseConfigurationError({
            message: "Set DATABASE_URL locally or bind HYPERDRIVE.",
          }),
        );
      return PgClient.layer({
        url,
        prepare: false,
        connectTimeout: "30 seconds",
        maxConnections: local ? 4 : 2,
        idleTimeout: local ? "60 seconds" : "10 seconds",
      });
    }),
  );
