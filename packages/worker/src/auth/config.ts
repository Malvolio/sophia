import { Schema } from "effect";

export const AuthConfigSchema = Schema.Struct({
  BETTER_AUTH_URL: Schema.String.check(Schema.isPattern(/^https?:\/\/[^/]+$/)),
  BETTER_AUTH_SECRET: Schema.RedactedFromValue(Schema.String.check(Schema.isMinLength(32))),
  GOOGLE_CLIENT_ID: Schema.NonEmptyString,
  GOOGLE_CLIENT_SECRET: Schema.RedactedFromValue(Schema.NonEmptyString),
  AUTH_MODE: Schema.optional(Schema.Literals(["sign-up", "sign-in-only"])),
});
export type AuthConfig = typeof AuthConfigSchema.Type;
export const authStorage = { schemaName: "auth", usePlural: true, softDeleteColumn: "deleted_at" };
