import { Effect, Schema } from "effect";
import { InterviewModeName } from "@shared/interview";
import { AccessCode, Passcode, PhoneNumber } from "@shared/telephone";
import { TelephoneAdminError } from "./admin-errors";

export const TelephoneEmail = Schema.String.check(Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/));
export const TelephoneAccount = Schema.Struct({ email: TelephoneEmail, mode: InterviewModeName });
export const TelephoneEntry = Schema.Struct({ ...TelephoneAccount.fields, phone: PhoneNumber, code: AccessCode });
export const TelephoneChanges = Schema.Struct({
  phone: Schema.optional(PhoneNumber), code: Schema.optional(AccessCode),
  passcode: Schema.optional(Schema.Redacted(Passcode)), restore: Schema.optional(Schema.Boolean),
});
export const TelephoneUpdate = Schema.Struct({ ...TelephoneAccount.fields, changes: TelephoneChanges });

/** Each tuple defines the complete command, including its exact arity. */
export const TelephoneAdminArguments = Schema.Union([
  Schema.Tuple([Schema.Literal("list")]),
  Schema.Tuple([Schema.Literal("unlock"), AccessCode]),
  Schema.Tuple([Schema.Literal("grant"), TelephoneEmail, InterviewModeName, PhoneNumber, Schema.optional(AccessCode)]),
  Schema.Tuple([Schema.Literal("revoke"), TelephoneEmail, InterviewModeName]),
  Schema.Tuple([Schema.Literal("restore"), TelephoneEmail, InterviewModeName]),
  Schema.Tuple([Schema.Literal("set-phone"), TelephoneEmail, InterviewModeName, PhoneNumber]),
  Schema.Tuple([Schema.Literal("set-code"), TelephoneEmail, InterviewModeName, AccessCode]),
  Schema.Tuple([Schema.Literal("set-passcode"), TelephoneEmail, InterviewModeName]),
]);
export const decodeTelephoneAdminArguments = (input: unknown) => Schema.decodeUnknownEffect(TelephoneAdminArguments, { onExcessProperty: "error" })(input).pipe(
  Effect.mapError(() => new TelephoneAdminError({ message: "Invalid telephone command arguments. Check the command, email, mode, international phone number, and eight-digit access code against the usage below." })),
);
export const decodeTelephoneAccount = (input: unknown) => Schema.decodeUnknownEffect(TelephoneAccount, { onExcessProperty: "error" })(input).pipe(
  Effect.mapError(() => new TelephoneAdminError({ message: "Supply a valid email address and a mode of pitch, match, or sophia." })),
);
