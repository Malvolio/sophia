import { AuthUserId } from "@shared/participant";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { PgClient } from "@effect/sql-pg";
import { Effect, Schema, ManagedRuntime, Redacted, Layer } from "effect";
import { SqlClient } from "effect/sql";
import { setupDatabase } from "@worker/database/setup";
import { provisionParticipant } from "@worker/participants/provision";
import { Participants, ParticipantsLive } from "@worker/participants/service";

// A NEW disposable database, separate from the transcript suite's database.
describe.skipIf(!process.env.PARTICIPANT_TEST_DATABASE_URL)("participants PostgreSQL integration", () => {
  const database = PgClient.layer({ url: Redacted.make(process.env.PARTICIPANT_TEST_DATABASE_URL ?? "postgres://unused"), prepare: false });
  const runtime = ManagedRuntime.make(Layer.merge(database, ParticipantsLive.pipe(Layer.provide(database))));
  const email = `participant-${crypto.randomUUID()}@example.com`;
  const snapshot = () => runtime.runPromise(Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return (yield* sql`SELECT u.id, u.name, u."updatedAt", c.id AS client_id, c.deleted_at AS client_deleted,
      c.updated_at AS client_updated, p.id AS pitchee_id, p.pitch_prompt, p.deleted_at AS pitchee_deleted,
      p.updated_at AS pitchee_updated FROM auth.users u
      LEFT JOIN match.clients c ON c.id = u.id LEFT JOIN pitch.pitchees p ON p.id = u.id WHERE u.email = ${email}`)[0]!;
  }));
  const lookup = (id: unknown) => runtime.runPromise(Effect.flatMap(Participants, (service) => service.findByUser(Schema.decodeUnknownSync(AuthUserId)(id))));
  beforeAll(() => runtime.runPromise(setupDatabase));
  afterAll(() => runtime.dispose());
  it("creates only auth by default, grants independent participant rows with identical IDs, and preserves omitted flags", async () => {
    await runtime.runPromise(provisionParticipant({ email, name: "Original" }));
    const initial = await snapshot();
    expect(initial).toMatchObject({ client_id: null, pitchee_id: null, name: "Original" });
    await runtime.runPromise(provisionParticipant({ email, match: true }));
    expect(await lookup(initial.id)).toMatchObject({ id: initial.id, client_id: initial.id, pitchee_id: null });
    await runtime.runPromise(provisionParticipant({ email, pitch: true }));
    expect(await lookup(initial.id)).toMatchObject({ client_id: initial.id, pitchee_id: initial.id, pitch_prompt: null });
    const update = { email, name: "Updated", match: true, pitchPrompt: "Speak Spanish" };
    await runtime.runPromise(provisionParticipant(update));
    const updated = await snapshot();
    expect(updated).toMatchObject({ id: initial.id, client_id: initial.id, pitchee_id: initial.id, pitch_prompt: "Speak Spanish", name: "Updated" });
    await runtime.runPromise(provisionParticipant(update));
    expect(await snapshot()).toEqual(updated);
    await runtime.runPromise(provisionParticipant({ email }));
    expect(await snapshot()).toEqual(updated);
    await runtime.runPromise(provisionParticipant({ email, match: false }));
    expect(await lookup(initial.id)).toMatchObject({ client_id: null, pitchee_id: initial.id });
    await runtime.runPromise(provisionParticipant({ email, pitch: false }));
    expect(await lookup(initial.id)).toMatchObject({ client_id: null, pitchee_id: null, pitch_prompt: null });
    await runtime.runPromise(provisionParticipant({ email, match: true, pitch: true }));
    expect(await lookup(initial.id)).toMatchObject({ client_id: initial.id, pitchee_id: initial.id, pitch_prompt: "Speak Spanish" });
  });
  it("provisions Pitch without Match, rejects contradictory input, and rolls back repeated initialization", async () => {
    const pitchOnly = `pitch-${crypto.randomUUID()}@example.com`;
    await runtime.runPromise(provisionParticipant({ email: pitchOnly, pitchPrompt: "" }));
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const user = (yield* sql`SELECT id FROM auth.users WHERE email = ${pitchOnly}`)[0]!;
      const service = yield* Participants;
      expect(yield* service.findByUser(Schema.decodeUnknownSync(AuthUserId)(user.id))).toMatchObject({ id: user.id, client_id: null, pitchee_id: user.id, pitch_prompt: "" });
    }));
    const before = await snapshot();
    await expect(runtime.runPromise(provisionParticipant({ email, pitch: false, pitchPrompt: "conflict" }))).rejects.toBeDefined();
    await expect(runtime.runPromise(setupDatabase)).rejects.toBeDefined();
    expect(await snapshot()).toEqual(before);
  });
  it("enforces participant foreign keys, isolates auth fields, and excludes deleted auth identities", async () => {
    await runtime.runPromise(Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      for (const table of ["match.clients", "pitch.pitchees"]) {
        const attempt = yield* Effect.exit(sql`INSERT INTO ${sql(table)} (id) VALUES ('nonexistent-user')`);
        expect(attempt._tag).toBe("Failure");
      }
      const columns = yield* sql`SELECT column_name FROM information_schema.columns WHERE table_schema = 'auth' AND table_name = 'users'`;
      expect(columns.map((r) => r.column_name)).not.toContain("pitch_prompt");
      expect(columns.map((r) => r.column_name)).not.toContain("can_match");
      expect(yield* sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys'`).toEqual([]);
      const user = (yield* sql`SELECT id FROM auth.users WHERE email = ${email}`)[0]!;
      yield* sql`UPDATE auth.users SET deleted_at = CURRENT_TIMESTAMP WHERE id = ${user.id}`;
      expect(yield* (yield* Participants).findByUser(Schema.decodeUnknownSync(AuthUserId)(user.id))).toBeNull();
      expect(yield* sql`SELECT * FROM interview.active_participants WHERE user_id = ${user.id}`).toEqual([]);
    }));
  });
});
