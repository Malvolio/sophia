import { Data } from "effect";
import { isSqlError } from "effect/sql/SqlError";

export class TelephoneAdminError extends Data.TaggedError("TelephoneAdminError")<{ message: string }> {}

/** Driver messages can contain parameters. Report known categories and SQLSTATE only. */
export const telephoneAdminErrorMessage = (error: unknown): string => {
  if (error instanceof TelephoneAdminError) return error.message;
  if (!isSqlError(error)) return "Telephone administration failed. Check DATABASE_URL and command arguments.";
  const cause = error.reason.cause;
  const code = typeof cause === "object" && cause !== null && "code" in cause &&
    typeof cause.code === "string" && /^[0-9A-Z]{5}$/.test(cause.code) ? cause.code : undefined;
  if (code === "42P01" || code === "42703") return "Telephone database tables or columns are missing. Run bun run db:setup-telephone against this database.";
  if (code === "23505") return "This access code or account/mode entry is already assigned. Choose a different access code or update the existing entry.";
  if (error.reason._tag === "ConnectionError" || error.reason._tag === "AuthenticationError") return "Could not connect to the database. Check DATABASE_URL and database availability.";
  return `Telephone database operation failed (${code ?? error.reason._tag}).`;
};
