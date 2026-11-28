import { AuthUserId } from "@shared/participant";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
const Provision = Schema.Struct({
  email: Schema.String.check(Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)),
  name: Schema.optional(Schema.NonEmptyString), match: Schema.optional(Schema.Boolean),
  sophia: Schema.optional(Schema.Boolean), sophiaPrompt: Schema.optional(Schema.String), pitch: Schema.optional(Schema.Boolean), pitchPrompt: Schema.optional(Schema.String),
});
/** Explicit mode grants restore the corresponding row; omitted flags preserve access. */
export const provisionParticipant = (input: unknown) => Effect.gen(function* () {
  const data = yield* Schema.decodeUnknownEffect(Provision)(input);
  if (data.pitch === false && data.pitchPrompt !== undefined)
    return yield* Effect.fail(new Error("Cannot supply a pitch prompt while revoking pitch access."));
  if (data.sophia === false && data.sophiaPrompt !== undefined)
    return yield* Effect.fail(new Error("Cannot supply a Sophia prompt while revoking Sophia access."));
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    const users = yield* sql`INSERT INTO auth.users (id, name, email, "emailVerified", "createdAt", "updatedAt")
      VALUES (${crypto.randomUUID()}, ${data.name ?? data.email.trim().toLowerCase()}, ${data.email.trim().toLowerCase()}, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT (email) WHERE deleted_at IS NULL DO UPDATE SET
        name = CASE WHEN ${data.name !== undefined} THEN EXCLUDED.name ELSE users.name END,
        "updatedAt" = CASE WHEN ${data.name !== undefined} AND users.name IS DISTINCT FROM EXCLUDED.name THEN CURRENT_TIMESTAMP ELSE users."updatedAt" END
      RETURNING id`.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: AuthUserId })))));
    const user = users[0]!.id;
    if (data.sophia === true || data.sophiaPrompt !== undefined) yield* sql`INSERT INTO sophia.prospect (id, prompt)
      VALUES (${user}, ${data.sophiaPrompt ?? null}) ON CONFLICT (id) DO UPDATE SET
        deleted_at = NULL,
        prompt = CASE WHEN ${data.sophiaPrompt !== undefined} THEN EXCLUDED.prompt ELSE prospect.prompt END,
        updated_at = CURRENT_TIMESTAMP
      WHERE prospect.deleted_at IS NOT NULL OR (${data.sophiaPrompt !== undefined} AND prospect.prompt IS DISTINCT FROM EXCLUDED.prompt)`;
    if (data.sophia === false) yield* sql`UPDATE sophia.prospect SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${user} AND deleted_at IS NULL`;
    if (data.match === true) yield* sql`INSERT INTO match.clients (id) VALUES (${user})
      ON CONFLICT (id) DO UPDATE SET deleted_at = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE clients.deleted_at IS NOT NULL`;
    if (data.match === false) yield* sql`UPDATE match.clients SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${user} AND deleted_at IS NULL`;
    if (data.pitch === true || data.pitchPrompt !== undefined) yield* sql`INSERT INTO pitch.pitchees (id, pitch_prompt)
      VALUES (${user}, ${data.pitchPrompt ?? null}) ON CONFLICT (id) DO UPDATE SET
        deleted_at = NULL,
        pitch_prompt = CASE WHEN ${data.pitchPrompt !== undefined} THEN EXCLUDED.pitch_prompt ELSE pitchees.pitch_prompt END,
        updated_at = CURRENT_TIMESTAMP
      WHERE pitchees.deleted_at IS NOT NULL OR (${data.pitchPrompt !== undefined} AND pitchees.pitch_prompt IS DISTINCT FROM EXCLUDED.pitch_prompt)`;
    if (data.pitch === false) yield* sql`UPDATE pitch.pitchees SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${user} AND deleted_at IS NULL`;
  }));
});
