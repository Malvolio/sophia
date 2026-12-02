import { telephoneConfigLayer } from "@worker/telephone/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Effect, Layer, ManagedRuntime, Redacted, Schema } from "effect";
import { PgClient } from "@effect/sql-pg";
import { SqlClient } from "effect/sql";
import { TelephoneAccess, TelephoneAccessLive } from "@worker/telephone/access";
import { grantTelephoneAccess, revokeTelephoneAccess } from "@worker/telephone/admin";
import { setupTelephoneDatabase } from "@worker/database/setup-telephone";
import { TelephoneCallId } from "@shared/telephone";
import { LiveSessionId } from "@shared/voice-events";

// Requires a dedicated EMPTY database. This suite deliberately does not load .env.
describe.skipIf(!process.env.TELEPHONE_TEST_DATABASE_URL)("telephone PostgreSQL authentication", () => {
  const database = PgClient.layer({ url: Redacted.make(process.env.TELEPHONE_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false });
  const runtime = ManagedRuntime.make(Layer.mergeAll(database, TelephoneAccessLive.pipe(Layer.provide(database), Layer.provide(telephoneConfigLayer({ TWILIO_ACCOUNT_SID: "AC" + "1".repeat(32), TWILIO_AUTH_TOKEN: "test", TWILIO_PHONE_NUMBER: "+14155550123", OPENAI_API_KEY: "test", OPENAI_PROJECT_ID: "proj_test", OPENAI_WEBHOOK_SECRET: "test", TELEPHONE_PUBLIC_URL: "https://yente.online" })))));
  const run = runtime.runPromise.bind(runtime);
  const query = (statement: string) => run(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement)));
  const service = <A, E>(operation: (value: typeof TelephoneAccess.Service) => Effect.Effect<A, E>) => run(Effect.flatMap(TelephoneAccess, operation));
  const call = (n: number) => Schema.decodeUnknownSync(TelephoneCallId)(`CA${n.toString(16).padStart(32, "0")}`);
  const session = (name: string) => Schema.decodeUnknownSync(LiveSessionId)(name);
  const grant = () => run(grantTelephoneAccess({ email: "test@telephone.test", mode: "sophia", phone: "+14155550123", code: "01234567" }, Redacted.make("012345")));
  beforeAll(async () => {
    // Fail on any existing application schemas, preserving an accidentally selected database.
    await query("CREATE SCHEMA auth");
    await query("CREATE SCHEMA interview");
    await query("CREATE TABLE auth.users (id text PRIMARY KEY, email text, deleted_at timestamp)");
    await query("CREATE TABLE interview.test_participants (user_id text, mode text)");
    await query("CREATE VIEW interview.active_participants AS SELECT p.* FROM interview.test_participants p JOIN auth.users u ON u.id=p.user_id WHERE u.deleted_at IS NULL UNION ALL SELECT user_id, 'pitch'::text AS mode FROM interview.test_participants WHERE false");
    await run(setupTelephoneDatabase);
    await query("INSERT INTO auth.users (id,email) VALUES ('telephone-test','test@telephone.test')");
    await query("INSERT INTO interview.test_participants VALUES ('telephone-test','sophia')");
    await grant();
  });
  afterAll(() => runtime.dispose());
  it("preserves leading zeros, verifies PINs, and atomically binds one handoff to one session", async () => {
    await service((access) => access.begin(call(1)));
    expect(await service((access) => access.select(call(1), Redacted.make("01234567"), "caller1"))).toBe(true);
    expect(await service((access) => access.verify(call(1), Redacted.make("000001")))).toBeNull();
    const token = await service((access) => access.verify(call(1), Redacted.make("012345")));
    expect(token).not.toBeNull();
    if (!token) return;
    const results = await Promise.all(["live_one", "live_two"].map((name) => service((access) => access.claim(token, session(name)))));
    expect(results.filter(Boolean)).toHaveLength(1);
    const winner = results[0] ? "live_one" : "live_two";
    expect(await service((access) => access.claim(token, session(winner)))).toMatchObject({ identity: { user_id: "telephone-test", mode: "sophia" } });
    await service((access) => access.close(call(1)));
    expect(await service((access) => access.claim(token, session(winner)))).toBeNull();
  });
  it("limits guesses across calls and retains a generic prompt for unknown access codes", async () => {
    for (let n = 10; n < 20; n++) {
      await service((access) => access.begin(call(n)));
      await service((access) => access.select(call(n), Redacted.make("01234567"), `caller${n}`));
      expect(await service((access) => access.verify(call(n), Redacted.make("999999")))).toBeNull();
    }
    await service((access) => access.begin(call(20)));
    await service((access) => access.select(call(20), Redacted.make("01234567"), "caller20"));
    expect(await service((access) => access.verify(call(20), Redacted.make("012345")))).toBeNull();
    await service((access) => access.begin(call(21)));
    expect(await service((access) => access.select(call(21), Redacted.make("99999999"), "caller21"))).toBe(true);
    expect(await service((access) => access.verify(call(21), Redacted.make("012345")))).toBeNull();
  });
  it("revocation and credential rotation fence pending handoffs", async () => {
    await query("DELETE FROM auth.telephone_attempts");
    await service((access) => access.begin(call(30)));
    await service((access) => access.select(call(30), Redacted.make("01234567"), "caller30"));
    const token = await service((access) => access.verify(call(30), Redacted.make("012345")));
    expect(token).not.toBeNull();
    await run(revokeTelephoneAccess("test@telephone.test", "sophia"));
    if (token) expect(await service((access) => access.claim(token, session("live_revoked")))).toBeNull();
    await grant();
    expect(await service((access) => access.current(call(30)))).toBeNull();
  });
});
