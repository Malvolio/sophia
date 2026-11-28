import { hashPassword } from "better-auth/crypto";
import { Effect, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { AuthUserId } from "@shared/participant";

/** Trusted administrator operation: only existing active identities can receive passwords. */
export const setUserPassword = (email: string, password: Redacted.Redacted<string>) => Effect.gen(function* () {
  const length = Redacted.value(password).length;
  if (length < 8 || length > 128)
    return yield* Effect.fail(new Error("Password must contain between 8 and 128 characters."));
  const hash = yield* Effect.tryPromise(() => hashPassword(Redacted.value(password))).pipe(Effect.map(Redacted.make));
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    const users = yield* sql`SELECT id FROM auth.users WHERE email = ${email.trim().toLowerCase()}
      AND deleted_at IS NULL FOR UPDATE`.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: AuthUserId })))));
    if (!users[0]) return yield* Effect.fail(new Error("Provision the user before assigning a password."));
    const id = users[0].id;
    yield* sql`INSERT INTO auth.accounts (id, "userId", "accountId", "providerId", password, "createdAt", "updatedAt")
      VALUES (${crypto.randomUUID()}, ${id}, ${id}, 'credential', ${Redacted.value(hash)}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      ON CONFLICT ("providerId", "accountId") WHERE deleted_at IS NULL
      DO UPDATE SET password = EXCLUDED.password, "updatedAt" = CURRENT_TIMESTAMP`;
    yield* sql`UPDATE auth.sessions SET deleted_at = CURRENT_TIMESTAMP WHERE "userId" = ${id} AND deleted_at IS NULL`;
  }));
});
