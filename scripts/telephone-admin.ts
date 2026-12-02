import { decodeTelephoneAdminArguments } from "../packages/worker/src/telephone/admin-input";
import { Config, Console, Effect, Option, Redacted } from "effect";
import { PgClient } from "@effect/sql-pg";
import { grantTelephoneAccess, listTelephoneAccess, revokeTelephoneAccess, unlockTelephoneAccess, updateTelephoneAccess, requireTelephoneParticipant, validateTelephonePasscode } from "../packages/worker/src/telephone/admin";
import { telephoneAdminErrorMessage } from "../packages/worker/src/telephone/admin-errors";
import { PasswordPromptError, readHiddenPassword } from "./password-prompt";

/** Rejection sampling avoids modulo bias and preserves leading zeroes. */
const randomDigits = (length: number) => {
  let result = "";
  while (result.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < 250 && result.length < length) result += byte % 10;
    }
  }
  return result;
};
const program = Effect.gen(function* () {
  const args = yield* decodeTelephoneAdminArguments(process.argv.slice(2));
  const url = yield* Config.Redacted("DATABASE_URL");
  const operation = Effect.gen(function* () {
    switch (args[0]) {
      case "list": return yield* Console.table(yield* listTelephoneAccess);
      case "unlock": return yield* unlockTelephoneAccess(args[1]);
      case "revoke": return yield* revokeTelephoneAccess(args[1], args[2]);
      case "restore": return yield* updateTelephoneAccess(args[1], args[2], { restore: true });
      case "set-phone": return yield* updateTelephoneAccess(args[1], args[2], { phone: args[3] });
      case "set-code": return yield* updateTelephoneAccess(args[1], args[2], { code: args[3] });
      case "set-passcode": {
        yield* requireTelephoneParticipant(args[1], args[2]);
        const passcode = yield* Config.option(Config.Redacted("TELEPHONE_PASSCODE")).pipe(Effect.flatMap((value) => Option.isSome(value) ? Effect.succeed(value.value) : readHiddenPassword("New six-digit telephone passcode: ")));
        yield* validateTelephonePasscode(passcode);
        return yield* updateTelephoneAccess(args[1], args[2], { passcode });
      }
      case "grant": {
        const [, email, mode, phone, suppliedCode] = args;
        const code = suppliedCode ?? randomDigits(8);
        yield* requireTelephoneParticipant(email, mode);
        const configured = yield* Config.option(Config.Redacted("TELEPHONE_PASSCODE"));
        const generated = yield* Config.Boolean("TELEPHONE_GENERATE_PASSCODE").pipe(Config.withDefault(false));
        const passcode = Option.isSome(configured) ? configured.value : generated
          ? Redacted.make(randomDigits(6)) : yield* readHiddenPassword("Six-digit telephone passcode: ");
        yield* validateTelephonePasscode(passcode);
        yield* grantTelephoneAccess({ email, mode, phone, code }, passcode);
        yield* Console.log(`Telephone access granted. Access code: ${code}`);
        if (generated && Option.isNone(configured)) yield* Console.log(`Passcode (shown once): ${Redacted.value(passcode)}`);
      }
    }
  });
  yield* operation.pipe(Effect.provide(PgClient.layer({ url, prepare: false })));
});
await Effect.runPromise(program.pipe(Effect.catch((error) => Effect.sync(() => {
  console.error(error instanceof PasswordPromptError ? error.message.replaceAll("AUTH_PASSWORD", "TELEPHONE_PASSCODE") : telephoneAdminErrorMessage(error));
  console.error("Usage: telephone:admin grant EMAIL MODE PHONE [8-DIGIT-CODE] | revoke EMAIL MODE | restore EMAIL MODE | set-phone EMAIL MODE PHONE | set-code EMAIL MODE CODE | set-passcode EMAIL MODE | list | unlock CODE. Supply a six-digit TELEPHONE_PASSCODE or use the hidden prompt. TELEPHONE_GENERATE_PASSCODE=true generates one.");
  process.exitCode = 1;
}))));
