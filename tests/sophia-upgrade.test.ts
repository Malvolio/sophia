import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgClient } from "@effect/sql-pg";
import { Effect, ManagedRuntime, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { setupDatabase } from "@worker/database/setup";
import { upgradeSophiaDatabase } from "@worker/database/upgrade-sophia";

// Deliberately recreates the old Sophia shape ONLY in a fresh disposable database.
describe.skipIf(!process.env.SOPHIA_UPGRADE_TEST_DATABASE_URL)("Sophia upgrade preserves existing records", () => {
  const runtime = ManagedRuntime.make(PgClient.layer({ url: Redacted.make(process.env.SOPHIA_UPGRADE_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false }));
  const run = runtime.runPromise.bind(runtime);
  const query = (statement: string) => run(Effect.flatMap(SqlClient.SqlClient, (sql) => sql.unsafe(statement)));
  beforeAll(async () => {
    await run(setupDatabase);
    await query("DROP SCHEMA sophia CASCADE");
    await run(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE SCHEMA sophia`;
      yield* sql`CREATE TABLE sophia.users (
        id text PRIMARY KEY REFERENCES auth.users(id), employer_project varchar(200), notes text NOT NULL DEFAULT '',
        from_transcript uuid[] NOT NULL DEFAULT '{}', created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, deleted_at timestamp)`;
      yield* sql`CREATE TABLE sophia.feedback (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL REFERENCES sophia.users(id),
        explanation text NOT NULL, from_transcript uuid[] NOT NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        superseded_at timestamp, supersedes uuid UNIQUE REFERENCES sophia.feedback(id), follow_up text, followed_up_at timestamp)`;
      yield* sql`CREATE INDEX feedback_user ON sophia.feedback(user_id)`;
      yield* sql`CREATE TABLE sophia.feedback_delivery (
        feedback_id uuid PRIMARY KEY REFERENCES sophia.feedback(id), created_at timestamp DEFAULT CURRENT_TIMESTAMP,
        deleted_at timestamp, completed_at timestamp, outcome text, claim uuid, claimed_at timestamp, attempts integer DEFAULT 0)`;
      yield* sql`CREATE VIEW interview.active_participants AS SELECT u.id AS user_id, 'sophia'::text AS mode
        FROM auth.users u JOIN sophia.users s ON s.id = u.id WHERE u.deleted_at IS NULL AND s.deleted_at IS NULL`;
      for (const id of ["existing", "revoked", "empty"]) yield* sql`INSERT INTO auth.users (id, name, email, "emailVerified", "createdAt", "updatedAt")
        VALUES (${id}, ${id}, ${`${id}@upgrade.test`}, false, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
      yield* sql`INSERT INTO sophia.users (id, employer_project, notes, from_transcript)
        VALUES ('existing', 'Acme', 'Existing continuity', ARRAY['10000000-0000-4000-8000-000000000001']::uuid[])`;
      yield* sql`INSERT INTO sophia.users (id, deleted_at) VALUES ('revoked', CURRENT_TIMESTAMP), ('empty', NULL)`;
      yield* sql`INSERT INTO sophia.feedback (id, user_id, explanation, from_transcript, follow_up, followed_up_at, superseded_at)
        VALUES ('20000000-0000-4000-8000-000000000001', 'existing', 'Original issue', ARRAY['10000000-0000-4000-8000-000000000001']::uuid[], 'Owner replied', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
      yield* sql`INSERT INTO sophia.feedback (id, user_id, explanation, from_transcript, supersedes)
        VALUES ('20000000-0000-4000-8000-000000000002', 'existing', 'Correction', ARRAY['10000000-0000-4000-8000-000000000001']::uuid[], '20000000-0000-4000-8000-000000000001')`;
      yield* sql`INSERT INTO sophia.feedback_delivery (feedback_id, completed_at, outcome)
        VALUES ('20000000-0000-4000-8000-000000000001', CURRENT_TIMESTAMP, 'sent'),
               ('20000000-0000-4000-8000-000000000002', NULL, NULL)`;
    }));
  });
  afterAll(() => runtime.dispose());
  it("fails without losing data if the old state has missing evidence, then upgrades atomically", async () => {
    await query("UPDATE sophia.users SET notes = 'Unattributed note' WHERE id = 'empty'");
    await expect(run(upgradeSophiaDatabase)).rejects.toBeDefined();
    expect(await query("SELECT notes FROM sophia.users WHERE id = 'empty'")).toEqual([{ notes: "Unattributed note" }]);
    await query("UPDATE sophia.users SET notes = '' WHERE id = 'empty'");
    await run(upgradeSophiaDatabase);
    expect(await query("SELECT to_regclass('sophia.users')::text AS old_users, to_regclass('sophia.feedback_delivery')::text AS old_delivery")).toEqual([{ old_users: null, old_delivery: null }]);
    expect(await query("SELECT id, prompt FROM sophia.prospect ORDER BY id")).toEqual([
      { id: "empty", prompt: null }, { id: "existing", prompt: null }, { id: "revoked", prompt: null },
    ]);
    expect(await query("SELECT prospect_id, employer_project, notes, from_transcript, supersedes FROM sophia.prospect_state")).toEqual([
      { prospect_id: "existing", employer_project: "Acme", notes: "Existing continuity", from_transcript: ["10000000-0000-4000-8000-000000000001"], supersedes: null },
    ]);
    expect(await query("SELECT explanation, response, email_status FROM sophia.feedback ORDER BY id")).toEqual([
      { explanation: "Original issue", response: expect.stringContaining("Owner replied"), email_status: "sent" },
      { explanation: "Correction", response: null, email_status: "pending" },
    ]);
    const columns = await query("SELECT column_name FROM information_schema.columns WHERE table_schema = 'sophia' AND table_name = 'feedback'");
    expect(columns).not.toContainEqual({ column_name: "supersedes" });
    expect(columns).not.toContainEqual({ column_name: "superseded_at" });
    expect(await query("SELECT * FROM interview.active_participants WHERE user_id = 'revoked'")).toEqual([]);
    expect(await query("SELECT * FROM interview.active_participants WHERE user_id = 'existing'")).toEqual([{ user_id: "existing", mode: "sophia" }]);
    await expect(run(upgradeSophiaDatabase)).rejects.toBeDefined();
    expect(await query("SELECT id FROM sophia.feedback")).toHaveLength(2);
  });
});
