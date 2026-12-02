import { TelephoneConfig } from "./config";
import { verifyPassword } from "better-auth/crypto";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { AccessCode, Passcode, TelephoneIdentity, TelephoneCallId } from "@shared/telephone";
import { LiveSessionId } from "@shared/voice-events";

const Candidate = Schema.Struct({ ...TelephoneIdentity.fields, passcode_hash: Schema.RedactedFromValue(Schema.String), credential_revision: Schema.Number });
export class TelephoneAccess extends Context.Service<TelephoneAccess, {
  begin: (call: typeof TelephoneCallId.Type) => Effect.Effect<void, unknown>;
  select: (call: typeof TelephoneCallId.Type, code: Redacted.Redacted<string>, caller: string) => Effect.Effect<boolean, unknown>;
  verify: (call: typeof TelephoneCallId.Type, passcode: Redacted.Redacted<string>) => Effect.Effect<Redacted.Redacted<string> | null, unknown>;
  claim: (token: Redacted.Redacted<string>, session: typeof LiveSessionId.Type) => Effect.Effect<{ identity: TelephoneIdentity; call: typeof TelephoneCallId.Type } | null, unknown>;
  canRetry: (call: typeof TelephoneCallId.Type, step: "access" | "passcode") => Effect.Effect<boolean, unknown>;
  current: (call: typeof TelephoneCallId.Type) => Effect.Effect<TelephoneIdentity | null, unknown>;
  close: (call: typeof TelephoneCallId.Type) => Effect.Effect<void, unknown>;
}>()("TelephoneAccess") {}
export const TelephoneAccessLive = Layer.effect(TelephoneAccess, Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* TelephoneConfig;
  // Atomic increments count attempts before expensive hash verification, across calls and instances.
  const allow = (scope: string, limit: number) => Effect.gen(function* () {
    const rows = yield* sql`INSERT INTO auth.telephone_attempts (scope, attempts, reset_at)
      VALUES (${scope}, 1, CURRENT_TIMESTAMP + (${config.TELEPHONE_LOCK_SECONDS} * interval '1 second'))
      ON CONFLICT (scope) DO UPDATE SET attempts = CASE WHEN telephone_attempts.reset_at <= CURRENT_TIMESTAMP THEN 1 ELSE telephone_attempts.attempts + 1 END,
        reset_at = CASE WHEN telephone_attempts.reset_at <= CURRENT_TIMESTAMP THEN CURRENT_TIMESTAMP + (${config.TELEPHONE_LOCK_SECONDS} * interval '1 second') ELSE telephone_attempts.reset_at END
      RETURNING attempts`;
    return Number(rows[0]!.attempts) <= limit;
  });
  const current = (call: typeof TelephoneCallId.Type) => Effect.gen(function* () {
    const rows = yield* sql`SELECT t.id, t.user_id, t.mode FROM interview.telephone_calls c
      JOIN auth.telephone_access t ON t.id = c.access_id
      JOIN interview.active_participants a ON a.user_id = t.user_id AND a.mode = t.mode
      WHERE c.call_sid = ${call} AND c.verified AND c.closed_at IS NULL AND c.deleted_at IS NULL
        AND t.deleted_at IS NULL AND t.credential_revision = c.credential_revision`;
    return rows.length ? yield* Schema.decodeUnknownEffect(TelephoneIdentity)(rows[0]) : null;
  });
  return {
    begin: (call) => sql`INSERT INTO interview.telephone_calls (call_sid) VALUES (${call}) ON CONFLICT DO NOTHING`.pipe(Effect.asVoid),
    select: (call, code, caller) => sql.withTransaction(Effect.gen(function* () {
      const calls = yield* sql`UPDATE interview.telephone_calls SET access_attempts = access_attempts + 1, updated_at = CURRENT_TIMESTAMP
        WHERE call_sid = ${call} AND NOT verified AND closed_at IS NULL AND deleted_at IS NULL
          AND created_at > CURRENT_TIMESTAMP - interval '5 minutes' RETURNING access_attempts`;
      if (!calls.length || Number(calls[0]!.access_attempts) > config.TELEPHONE_MAX_ATTEMPTS) return false;
      const permitted = yield* allow(`caller:${caller}`, config.TELEPHONE_CALLER_ATTEMPTS);
      if (!permitted || !Schema.is(AccessCode)(Redacted.value(code))) return false;
      const entries = yield* sql`SELECT t.id, t.credential_revision FROM auth.telephone_access t
        JOIN interview.active_participants a ON a.user_id = t.user_id AND a.mode = t.mode
        WHERE t.access_code = ${Redacted.value(code)} AND t.deleted_at IS NULL`;
      yield* sql`UPDATE interview.telephone_calls SET access_id = ${entries[0]?.id ?? null},
        credential_revision = ${entries[0]?.credential_revision ?? null} WHERE call_sid = ${call}`;
      // Unknown codes proceed to the same PIN prompt, without revealing account existence.
      return true;
    })),
    verify: (call, passcode) => Effect.gen(function* () {
      const previous = yield* sql`SELECT handoff_token FROM interview.telephone_calls
        WHERE call_sid = ${call} AND verified AND closed_at IS NULL AND deleted_at IS NULL
          AND openai_session_id IS NULL AND handoff_expires_at > CURRENT_TIMESTAMP`;
      if (previous.length) return Redacted.make(String(previous[0]!.handoff_token));
      const candidate = yield* sql.withTransaction(Effect.gen(function* () {
        const calls = yield* sql`UPDATE interview.telephone_calls SET attempts = attempts + 1, updated_at = CURRENT_TIMESTAMP
          WHERE call_sid = ${call} AND NOT verified AND closed_at IS NULL AND deleted_at IS NULL
            AND created_at > CURRENT_TIMESTAMP - interval '5 minutes' RETURNING access_id, attempts`;
        if (!calls.length || Number(calls[0]!.attempts) > config.TELEPHONE_MAX_ATTEMPTS) return null;
        const rows = yield* sql`SELECT t.* FROM auth.telephone_access t JOIN interview.active_participants a
          ON a.user_id = t.user_id AND a.mode = t.mode WHERE t.id = ${calls[0]!.access_id} AND t.deleted_at IS NULL`;
        if (!rows.length) return null;
        const entry = yield* Schema.decodeUnknownEffect(Candidate)(rows[0]);
        const codes = yield* sql`SELECT access_code FROM auth.telephone_access WHERE id = ${entry.id}`;
        return (yield* allow(`code:${codes[0]!.access_code}`, config.TELEPHONE_ACCOUNT_ATTEMPTS)) ? entry : null;
      }));
      if (!candidate || !Schema.is(Passcode)(Redacted.value(passcode))) return null;
      const matches = yield* Effect.tryPromise(() => verifyPassword({ hash: Redacted.value(candidate.passcode_hash), password: Redacted.value(passcode) }));
      if (!matches) return null;
      const token = Redacted.make(crypto.randomUUID() + crypto.randomUUID());
      const rows = yield* sql`UPDATE interview.telephone_calls c SET verified = true, handoff_token = ${Redacted.value(token)},
        handoff_expires_at = CURRENT_TIMESTAMP + interval '60 seconds', updated_at = CURRENT_TIMESTAMP
        FROM auth.telephone_access t WHERE c.call_sid = ${call} AND NOT c.verified AND c.closed_at IS NULL
          AND c.access_id = ${candidate.id} AND t.id = c.access_id AND t.deleted_at IS NULL
          AND t.credential_revision = ${candidate.credential_revision} AND c.credential_revision = t.credential_revision
          AND EXISTS (SELECT 1 FROM interview.active_participants a WHERE a.user_id = t.user_id AND a.mode = t.mode)
        RETURNING c.call_sid`;
      return rows.length ? token : null;
    }),
    claim: (token, session) => sql.withTransaction(Effect.gen(function* () {
      const rows = yield* sql`UPDATE interview.telephone_calls c SET openai_session_id = ${session}, updated_at = CURRENT_TIMESTAMP
        FROM auth.telephone_access t WHERE c.handoff_token = ${Redacted.value(token)} AND c.verified
          AND c.closed_at IS NULL AND c.deleted_at IS NULL AND c.access_id = t.id
          AND t.deleted_at IS NULL AND t.credential_revision = c.credential_revision
          AND ((c.openai_session_id IS NULL AND c.handoff_expires_at > CURRENT_TIMESTAMP) OR c.openai_session_id = ${session})
          AND EXISTS (SELECT 1 FROM interview.active_participants a WHERE a.user_id = t.user_id AND a.mode = t.mode)
        RETURNING t.id, t.user_id, t.mode, c.call_sid`;
      if (!rows.length) return null;
      return { identity: yield* Schema.decodeUnknownEffect(TelephoneIdentity)(rows[0]), call: yield* Schema.decodeUnknownEffect(TelephoneCallId)(rows[0]!.call_sid) };
    })),
    canRetry: (call, step) => Effect.gen(function* () {
      const rows = yield* sql`SELECT attempts, access_attempts FROM interview.telephone_calls
        WHERE call_sid = ${call} AND NOT verified AND closed_at IS NULL AND deleted_at IS NULL
          AND created_at > CURRENT_TIMESTAMP - interval '5 minutes'`;
      return rows.length > 0 && Number(step === "access" ? rows[0]!.access_attempts : rows[0]!.attempts) < config.TELEPHONE_MAX_ATTEMPTS;
    }),
    current,
    close: (call) => sql`UPDATE interview.telephone_calls SET closed_at = COALESCE(closed_at, CURRENT_TIMESTAMP),
      handoff_token = NULL, updated_at = CURRENT_TIMESTAMP WHERE call_sid = ${call}`.pipe(Effect.asVoid),
  };
}));
