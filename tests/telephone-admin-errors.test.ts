import { expect, it } from "vitest";
import { SqlError, UnknownError, ConnectionError } from "effect/sql/SqlError";
import { TelephoneAdminError, telephoneAdminErrorMessage } from "@worker/telephone/admin-errors";

it("reports actionable database failures without leaking SQL parameters or credentials", () => {
  const secret = "private-passcode-hash-and-database-password";
  const failure = (code: string) => new SqlError({ reason: new UnknownError({ cause: { code, detail: secret }, message: secret }) });
  expect(telephoneAdminErrorMessage(failure("23505"))).toContain("already assigned");
  expect(telephoneAdminErrorMessage(failure("42P01"))).toContain("db:setup-telephone");
  expect(telephoneAdminErrorMessage(failure("0A000"))).toContain("0A000");
  expect(telephoneAdminErrorMessage(new SqlError({ reason: new ConnectionError({ cause: { password: secret }, message: secret }) }))).toContain("DATABASE_URL");
  for (const error of [failure("23505"), failure("XX000"), new Error(secret)]) {
    expect(telephoneAdminErrorMessage(error)).not.toContain(secret);
  }
});
it("preserves intentional operator errors", () => {
  expect(telephoneAdminErrorMessage(new TelephoneAdminError({ message: "This account has no active sophia participation." }))).toContain("no active sophia participation");
});
