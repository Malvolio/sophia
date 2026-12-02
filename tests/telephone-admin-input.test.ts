import { expect, it } from "vitest";
import { Effect, Redacted, Schema } from "effect";
import { decodeTelephoneAdminArguments, TelephoneUpdate } from "@worker/telephone/admin-input";
import { validateTelephonePasscode } from "@worker/telephone/admin";

const email = "person@example.com";
it("decodes every supported telephone command before database work", async () => {
  const commands = [
    ["list"], ["unlock", "01234567"], ["grant", email, "sophia", "+14158068403"],
    ["grant", email, "sophia", "+14158068403", "01234567"], ["revoke", email, "pitch"],
    ["restore", email, "match"], ["set-phone", email, "sophia", "+84912345678"],
    ["set-code", email, "sophia", "00000001"], ["set-passcode", email, "sophia"],
  ];
  for (const command of commands) expect(await Effect.runPromise(decodeTelephoneAdminArguments(command))).toEqual(command);
});
it("rejects malformed fields, missing arguments and surplus arguments", async () => {
  const commands = [
    [], ["unknown"], ["list", "extra"], ["unlock", "1234567"],
    ["grant", "invalid-email", "sophia", "+14158068403", "01234567"],
    ["grant", email, "unknown", "+14158068403", "01234567"],
    ["grant", email, "sophia", "4158068403", "01234567"],
    ["grant", email, "sophia", "+14158068403", "1234567"],
    ["grant", email, "sophia", "+14158068403", "01234567", "secret-extra"],
    ["revoke", email, "sophia", "extra"], ["restore", email],
    ["set-phone", email, "sophia", "+14158068403", "extra"],
    ["set-code", email, "sophia", "abcdefgh"], ["set-passcode", email, "sophia", "secret-extra"],
  ];
  for (const command of commands) {
    const error = await Effect.runPromise(decodeTelephoneAdminArguments(command).pipe(Effect.flip));
    expect(error._tag).toBe("TelephoneAdminError");
    expect(error.message).not.toContain("secret-extra");
  }
});
it("validates six-digit passcodes with a redacted schema and gives a safe error", async () => {
  const passcode = Redacted.make("012345");
  expect(Redacted.value(await Effect.runPromise(validateTelephonePasscode(passcode)))).toBe("012345");
  for (const value of ["0123456", "12345", "abcdef", "123 45", ""]) {
    const error = await Effect.runPromise(validateTelephonePasscode(Redacted.make(value)).pipe(Effect.flip));
    expect(error.message).toBe("The telephone passcode must contain exactly six digits.");
  }
  expect(Schema.is(TelephoneUpdate)({ email, mode: "sophia", changes: { passcode: Redacted.make("0123456") } })).toBe(false);
  expect(Schema.is(TelephoneUpdate)({ email, mode: "sophia", changes: { passcode: "012345" } })).toBe(false);
});
