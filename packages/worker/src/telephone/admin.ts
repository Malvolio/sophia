import { decodeTelephoneAccount, TelephoneEntry, TelephoneUpdate } from "./admin-input";
import { TelephoneAdminError } from "./admin-errors";
import { AuthUserId } from "@shared/participant";
import { hashPassword } from "better-auth/crypto";
import { Effect, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { AccessCode, Passcode } from "@shared/telephone";
import { InterviewModeName } from "@shared/interview";

export const requireTelephoneParticipant = (email: string, mode: InterviewModeName) => Effect.gen(function* () {
  const account = yield* decodeTelephoneAccount({ email, mode });
  const sql = yield* SqlClient.SqlClient;
  // Lock the base user directly. The participation view contains UNION branches.
  const users = yield* sql`SELECT id FROM auth.users WHERE email = ${account.email.trim().toLowerCase()} AND deleted_at IS NULL FOR UPDATE`;
  if (!users.length) return yield* new TelephoneAdminError({ message: "No active account exists for this email. Provision the account first." });
  const id = yield* Schema.decodeUnknownEffect(AuthUserId)(users[0]!.id);
  const modes = yield* sql`SELECT user_id FROM interview.active_participants WHERE user_id = ${id} AND mode = ${account.mode}`;
  if (!modes.length) return yield* new TelephoneAdminError({ message: `This account has no active ${mode} participation. Run bun run auth:provision EMAIL --${mode} true first.` });
  return id;
});

export const validateTelephonePasscode = (passcode: Redacted.Redacted<string>) => Schema.decodeUnknownEffect(Schema.Redacted(Passcode))(passcode).pipe(
  Effect.mapError(() => new TelephoneAdminError({ message: "The telephone passcode must contain exactly six digits." })),
  Effect.as(passcode),
);

export const grantTelephoneAccess = (input: unknown, passcode: Redacted.Redacted<string>) => Effect.gen(function* () {
  const entry = yield* Schema.decodeUnknownEffect(TelephoneEntry, { onExcessProperty: "error" })(input).pipe(Effect.mapError(() => new TelephoneAdminError({ message: "Invalid telephone entry. Supply a mode, an international phone number, and an eight-digit access code." })));
  yield* validateTelephonePasscode(passcode);
  const hash = yield* Effect.tryPromise(() => hashPassword(Redacted.value(passcode))).pipe(Effect.map(Redacted.make));
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(Effect.gen(function* () {
    const user = yield* requireTelephoneParticipant(entry.email, entry.mode);
    const existing = yield* sql`SELECT id FROM auth.telephone_access WHERE user_id = ${user} AND mode = ${entry.mode}
      ORDER BY (deleted_at IS NULL) DESC, updated_at DESC LIMIT 1 FOR UPDATE`;
    if (existing.length) {
      yield* sql`UPDATE auth.telephone_access SET phone_number = ${entry.phone}, access_code = ${entry.code},
        passcode_hash = ${Redacted.value(hash)}, deleted_at = NULL, credential_revision = credential_revision + 1,
        updated_at = CURRENT_TIMESTAMP WHERE id = ${existing[0]!.id}`;
    } else {
      yield* sql`INSERT INTO auth.telephone_access (user_id, mode, phone_number, access_code, passcode_hash)
        VALUES (${user}, ${entry.mode}, ${entry.phone}, ${entry.code}, ${Redacted.value(hash)})`;
    }
  }));
});
export const revokeTelephoneAccess = (email: string, mode: InterviewModeName) => Effect.gen(function* () {
  const account = yield* decodeTelephoneAccount({ email, mode });
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE auth.telephone_access t SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP,
    credential_revision = credential_revision + 1 FROM auth.users u
    WHERE t.user_id = u.id AND u.email = ${account.email.trim().toLowerCase()} AND t.mode = ${account.mode} AND t.deleted_at IS NULL`;
});
export const listTelephoneAccess = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql`SELECT u.email, t.mode, t.phone_number, t.access_code, t.deleted_at
    FROM auth.telephone_access t JOIN auth.users u ON u.id = t.user_id
    WHERE u.deleted_at IS NULL ORDER BY u.email, t.mode`;
});
export const unlockTelephoneAccess = (code: string) => Effect.gen(function* () {
  const value = yield* Schema.decodeUnknownEffect(AccessCode)(code);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM auth.telephone_attempts WHERE scope = ${`code:${value}`}`;
});

export const updateTelephoneAccess = (email: string, mode: InterviewModeName, changes: {
  phone?: string; code?: string; passcode?: Redacted.Redacted<string>; restore?: boolean;
}) => Effect.gen(function* () {
  const input = yield* Schema.decodeUnknownEffect(TelephoneUpdate, { onExcessProperty: "error" })({ email, mode, changes }).pipe(
    Effect.mapError(() => new TelephoneAdminError({ message: "Invalid telephone update. Check the email, mode, phone number, eight-digit access code, and six-digit passcode." })),
  );
  const passcode = input.changes.passcode;
  const hash = passcode ? yield* Effect.tryPromise(() => hashPassword(Redacted.value(passcode))).pipe(Effect.map(Redacted.make)) : undefined;
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(Effect.gen(function* () {
    const rows = yield* sql`SELECT t.id FROM auth.telephone_access t JOIN auth.users u ON u.id = t.user_id
      JOIN interview.active_participants a ON a.user_id = u.id AND a.mode = t.mode
      WHERE u.email = ${input.email.trim().toLowerCase()} AND u.deleted_at IS NULL AND t.mode = ${input.mode}
        AND (${input.changes.restore === true} OR t.deleted_at IS NULL)
      ORDER BY (t.deleted_at IS NULL) DESC, t.updated_at DESC LIMIT 1 FOR UPDATE OF t`;
    if (!rows.length) return yield* Effect.fail(new TelephoneAdminError({ message: "Telephone access or mode participation unavailable." }));
    yield* sql`UPDATE auth.telephone_access SET phone_number = COALESCE(${input.changes.phone ?? null}, phone_number),
      access_code = COALESCE(${input.changes.code ?? null}, access_code), passcode_hash = COALESCE(${hash ? Redacted.value(hash) : null}, passcode_hash),
      deleted_at = CASE WHEN ${input.changes.restore === true} THEN NULL ELSE deleted_at END,
      credential_revision = credential_revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ${rows[0]!.id}`;
  }));
});
