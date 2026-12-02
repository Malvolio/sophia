import { Schema } from "effect";
import { InterviewModeName } from "./interview";
import { AuthUserId } from "./participant";
export const TelephoneAccessId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("TelephoneAccessId"));
export const TelephoneCallId = Schema.String.check(Schema.isPattern(/^CA[0-9a-f]{32}$/i)).pipe(Schema.brand("TelephoneCallId"));
export const AccessCode = Schema.String.check(Schema.isPattern(/^[0-9]{8}$/));
export const Passcode = Schema.String.check(Schema.isPattern(/^[0-9]{6}$/));
export const PhoneNumber = Schema.String.check(Schema.isPattern(/^\+[1-9][0-9]{7,14}$/));
export const TelephoneIdentity = Schema.Struct({ id: TelephoneAccessId, user_id: AuthUserId, mode: InterviewModeName });
export type TelephoneIdentity = typeof TelephoneIdentity.Type;
export const TelephoneForm = Schema.Struct({
  AccountSid: Schema.String, CallSid: TelephoneCallId, To: PhoneNumber,
  From: Schema.String, Digits: Schema.optional(Schema.String), CallStatus: Schema.optional(Schema.String),
});
export class TelephoneError extends Schema.TaggedError<TelephoneError>()("TelephoneError", { message: Schema.String }) {}
