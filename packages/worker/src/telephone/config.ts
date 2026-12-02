import { Context, Effect, Layer, Schema } from "effect";

const setting = (value: string, maximum: number) => Schema.NumberFromString.check(
  Schema.isInt(), Schema.isGreaterThanOrEqualTo(1), Schema.isLessThanOrEqualTo(maximum),
).pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)));
export const TelephoneSettings = Schema.Struct({
  TELEPHONE_MAX_CALL_SECONDS: setting("1800", 7200),
  TELEPHONE_MAX_ATTEMPTS: setting("3", 10),
  TELEPHONE_ACCOUNT_ATTEMPTS: setting("10", 50),
  TELEPHONE_CALLER_ATTEMPTS: setting("20", 100),
  TELEPHONE_LOCK_SECONDS: setting("900", 86400),
  TWILIO_ACCOUNT_SID: Schema.String.check(Schema.isPattern(/^AC[0-9a-f]{32}$/i)),
  TWILIO_AUTH_TOKEN: Schema.RedactedFromValue(Schema.NonEmptyString),
  TWILIO_PHONE_NUMBER: Schema.String.check(Schema.isPattern(/^\+[1-9][0-9]{7,14}$/)),
  OPENAI_API_KEY: Schema.RedactedFromValue(Schema.NonEmptyString),
  OPENAI_PROJECT_ID: Schema.String.check(Schema.isPattern(/^proj_[a-zA-Z0-9_-]+$/)),
  OPENAI_WEBHOOK_SECRET: Schema.RedactedFromValue(Schema.NonEmptyString),
  TELEPHONE_PUBLIC_URL: Schema.String.check(Schema.makeFilter((s) => /^https:\/\/[^/?#]+$/.test(s))),
});
export class TelephoneConfig extends Context.Service<TelephoneConfig, typeof TelephoneSettings.Type>()("TelephoneConfig") {}
export const telephoneConfigLayer = (bindings: unknown) => Layer.effect(TelephoneConfig, Schema.decodeUnknownEffect(TelephoneSettings)(bindings));
