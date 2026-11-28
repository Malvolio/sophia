import { Config, Effect, Option } from "effect";
import { PgClient } from "@effect/sql-pg";
import { setUserPassword } from "../packages/worker/src/auth/password";

import { PasswordPromptError, promptPassword } from "./password-prompt";

const program = Effect.gen(function* () {
  const [email, ...extra] = process.argv.slice(2);
  if (!email || extra.length) return yield* Effect.fail(new Error("An email address is required."));
  const url = yield* Config.Redacted("DATABASE_URL");
  const configured = yield* Config.option(Config.Redacted("AUTH_PASSWORD"));
  const password = Option.isSome(configured) ? configured.value : yield* promptPassword;
  yield* setUserPassword(email, password).pipe(Effect.provide(PgClient.layer({ url, prepare: false })));
  console.log("Password set; existing sessions revoked.");
});
await Effect.runPromise(program.pipe(Effect.catch((error) => Effect.sync(() => {
  console.error(error instanceof PasswordPromptError ? error.message
    : "Could not set password. Usage: bun run auth:set-password person@example.com. Supply DATABASE_URL and provision the user first. Enter a password (8–128 characters) at the prompt, or set AUTH_PASSWORD for non-interactive use.");
  process.exitCode = 1;
}))));
