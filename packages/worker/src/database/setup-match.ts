import { failureDetails, withCause } from "@shared/diagnostics";
import { Data, Effect } from "effect";
import { SqlClient } from "effect/sql";
import { matchSchemaSql } from "../../db/facts-schema";

export class MatchSetupError extends Data.TaggedError("MatchSetupError")<{
  message: string;
}> {}

/** Add Match domain tables to an initialized pre-Match database. No drops or replacements.
 * Repeated/partial installation fails atomically, preserving existing records. */
export const setupMatchDatabase = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const statement of matchSchemaSql
        .replace(/--[^\n]*/g, "")
        .split(";")
        .map((part) => part.trim())
        .filter(Boolean))
        yield* sql.unsafe(statement).pipe(
          Effect.mapError((cause) =>
            withCause(
              new MatchSetupError({
                message: `Match setup failed at ${statement.split("\n")[0]} (PostgreSQL ${failureDetails(cause).code ?? "unknown"}). The installation was rolled back.`,
              }),
              cause,
            ),
          ),
        );
    }),
  );
});
