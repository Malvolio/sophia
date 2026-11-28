import { Effect, Redacted } from "effect";

// Raw causes can contain SQL parameters, credentials, or transcript text. Retain them
// redacted and non-enumerable; log only a small allowlist of structural identifiers.
export const withCause = <E extends object>(error: E, cause: unknown): E =>
  Object.defineProperty(error, "cause", { value: Redacted.make(cause), enumerable: false });
const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
export const failureDetails = (cause: unknown) => {
  const error = record(cause);
  const reason = record(error.reason);
  const nested = record(Redacted.isRedacted(error.cause) ? Redacted.value(error.cause) : error.cause);
  const nestedCause = record(nested.cause);
  const safe = (value: unknown) => typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) ? value : undefined;
  const safeCode = (value: unknown) => typeof value === "string" && /^[A-Z0-9_]{1,32}$/.test(value) ? value : undefined;
  return { tag: safe(error._tag) ?? safe(error.name) ?? "UnknownFailure", reason: safe(reason._tag) ?? safe(nested._tag) ?? safe(nested.name), code: safeCode(nestedCause.code) ?? safeCode(nested.code) ?? safeCode(error.code) };
};
export const reportFailure = (operation: string) => (cause: unknown) =>
  Effect.logWarning(operation, failureDetails(cause));
