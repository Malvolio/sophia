import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { betterAuth } from "better-auth/minimal";
import { PgClient } from "@effect/sql-pg";
import { Effect, ManagedRuntime, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { authOptions } from "@worker/auth/options";
import { setUserPassword } from "@worker/auth/password";
import { provisionParticipant } from "@worker/participants/provision";
import { setupDatabase } from "@worker/database/setup";

// A new disposable database only: setup refuses to overwrite existing schemas.
describe.skipIf(!process.env.PASSWORD_TEST_DATABASE_URL)("password authentication", () => {
  const runtime = ManagedRuntime.make(PgClient.layer({ url: Redacted.make(process.env.PASSWORD_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false }));
  const auth = runtime.runPromise(SqlClient.SqlClient).then((sql) => betterAuth(authOptions(sql, {
    BETTER_AUTH_URL: "http://localhost:5173", BETTER_AUTH_SECRET: Redacted.make("password-test-secret-0123456789abcdef"),
    GOOGLE_CLIENT_ID: "dummy", GOOGLE_CLIENT_SECRET: Redacted.make("dummy"), AUTH_MODE: "sign-in-only",
  })));
  const request = async (path: string, body: object) => (await auth).handler(new Request(`http://localhost:5173/api/auth/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://localhost:5173" }, body: JSON.stringify(body),
  }));
  const email = "password@example.com";
  const password = "test-password-only-123";
  beforeAll(() => runtime.runPromise(setupDatabase));
  afterAll(() => runtime.dispose());
  it("assigns a credential to the existing identity, authenticates it, and revokes sessions on replacement", async () => {
    await runtime.runPromise(provisionParticipant({ email, match: true }));
    await runtime.runPromise(setUserPassword(email.toUpperCase(), Redacted.make(password)));
    const response = await request("sign-in/email", { email, password });
    expect(response.status).toBe(200);
    const headers = new Headers({ cookie: response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ") });
    expect((await (await auth).api.getSession({ headers }))?.user.email).toBe(email);
    expect((await request("sign-in/email", { email, password: "wrong-password" })).status).toBe(401);
    expect((await request("sign-in/email", { email: "unknown@example.com", password })).status).toBe(401);
    await runtime.runPromise(setUserPassword(email, Redacted.make("replacement-password-123")));
    expect(await (await auth).api.getSession({ headers })).toBeNull();
    expect((await request("sign-in/email", { email, password })).status).toBe(401);
    expect((await request("sign-in/email", { email, password: "replacement-password-123" })).status).toBe(200);
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql`SELECT a.password, a."userId", c.id FROM auth.accounts a JOIN match.clients c ON c.id = a."userId" WHERE a."providerId" = 'credential'`;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.password).not.toBe("replacement-password-123");
      expect(rows[0]?.userId).toBe(rows[0]?.id);
    }));
  });
  it("blocks signup, password assignment to unknown/deleted users, and login by deleted users", async () => {
    expect((await request("sign-up/email", { email: "new@example.com", name: "New", password })).status).toBe(400);
    await expect(runtime.runPromise(setUserPassword("unknown@example.com", Redacted.make(password)))).rejects.toBeDefined();
    await expect(runtime.runPromise(setUserPassword(email, Redacted.make("short")))).rejects.toBeDefined();
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE auth.users SET deleted_at = CURRENT_TIMESTAMP WHERE email = ${email}`;
    }));
    await expect(runtime.runPromise(setUserPassword(email, Redacted.make(password)))).rejects.toBeDefined();
    expect((await request("sign-in/email", { email, password: "replacement-password-123" })).status).toBe(401);
  });
});
