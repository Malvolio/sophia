import { withCause } from "@shared/diagnostics";
import {
  MatchConsultantMemory,
  MatchMemory,
  consultantTables,
  matchTables,
  type MatchUpdates,
} from "@shared/match";
import { ClientId, type AuthUserId } from "@shared/participant";
import { TranscriptError, type TranscriptId } from "@shared/transcripts";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";

type Table = (typeof matchTables)[number];
const requireClient = (participant: typeof AuthUserId.Type) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows =
      yield* sql`SELECT c.id FROM match.clients c JOIN auth.users u ON u.id = c.id
    WHERE c.id = ${participant} AND c.deleted_at IS NULL AND u.deleted_at IS NULL`;
    if (!rows.length)
      return yield* new TranscriptError({
        message: "Match participation is unavailable.",
      });
    return yield* Schema.decodeUnknownEffect(ClientId)(rows[0]!.id);
  });
const ranges = (table: Table) =>
  table === "facts"
    ? ["more_children_wanted"]
    : table === "requirements" || table === "preferences"
      ? [
          "birth_year",
          "number_of_children",
          "more_children_wanted",
          "height_cm",
        ]
      : [];

/** JSON projections normalize PostgreSQL geography/ranges at the persistence boundary. */
const readTables = (
  participant: typeof AuthUserId.Type,
  tables: readonly Table[],
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const client = yield* requireClient(participant);
    const memory: Record<string, unknown> = {};
    for (const table of tables) {
      const rangeParts = ranges(table).map(
        (
          field,
        ) => sql`${field}::text, CASE WHEN ${sql(field)} IS NULL THEN NULL ELSE
      jsonb_build_object('lower', lower(${sql(field)}), 'upper', upper(${sql(field)}) - 1) END`,
      );
      const location =
        table === "facts"
          ? [
              sql`'location', CASE WHEN location IS NULL THEN NULL ELSE
      jsonb_build_object('longitude', public.ST_X(location::public.geometry), 'latitude', public.ST_Y(location::public.geometry)) END`,
            ]
          : [];
      const parts = [...rangeParts, ...location];
      const rows = yield* sql<{
        record: unknown;
      }>`SELECT to_jsonb(t) ${parts.length ? sql`|| jsonb_build_object(${sql.join(", ", false)(parts)})` : sql``} AS record
      FROM ${sql(`match.${table}`)} t WHERE client_id = ${client} AND superseded_at IS NULL`;
      memory[table] = rows.map((row) => row.record);
    }
    return memory;
  });
/** Consultant capability never queries matcher_notes. */
export const readConsultantMemory = (participant: typeof AuthUserId.Type) =>
  readTables(participant, consultantTables).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(MatchConsultantMemory)),
  );
export const readMatchMemory = (participant: typeof AuthUserId.Type) =>
  readTables(participant, matchTables).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(MatchMemory)),
  );

/** No client identity comes from the model. Every predecessor and source is reauthorized. */
export const applyMatchUpdates = (
  participant: typeof AuthUserId.Type,
  changes: MatchUpdates,
  fromTranscripts: readonly (typeof TranscriptId.Type)[],
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`SELECT id FROM auth.users WHERE id = ${participant} FOR UPDATE`;
        const client = yield* requireClient(participant);
        const batch = new Set<string>(fromTranscripts);
        for (const table of matchTables) {
          const entry = changes[table];
          if (entry === null) continue;
          const current = (yield* sql<{
            id: string;
            from_transcript: string[];
          }>`SELECT id, from_transcript FROM ${sql(`match.${table}`)}
        WHERE client_id = ${client} AND superseded_at IS NULL FOR UPDATE`)[0];
          if ((current?.id ?? null) !== entry.id)
            return yield* new TranscriptError({
              message: `Invalid or superseded ${table} target.`,
            });
          const ids = [...new Set(entry.from_transcript)];
          const historical = new Set(current?.from_transcript ?? []);
          if (
            !ids.some((id) => batch.has(id)) ||
            ids.some((id) => !batch.has(id) && !historical.has(id))
          )
            return yield* new TranscriptError({
              message: "Results must cite supplied transcript evidence.",
            });
          const sources =
            yield* sql`SELECT t.id FROM interview.transcripts t JOIN interview.conversations c ON c.id = t.conversation_id
        WHERE ${sql.in("t.id", ids)} AND c.user_id = ${participant} AND c.mode = 'match' AND c.deleted_at IS NULL AND t.deleted_at IS NULL`;
          if (sources.length !== ids.length)
            return yield* new TranscriptError({
              message: "Invalid transcript evidence.",
            });
          // Values have already crossed the strict mode schema. Only trusted field names become SQL identifiers.
          const values: Record<string, unknown> = {
            ...entry,
            from_transcript: ids,
          };
          delete values.id;
          for (const field of ranges(table)) {
            const value = values[field];
            if (
              value !== null &&
              typeof value === "object" &&
              "lower" in value &&
              "upper" in value
            )
              values[field] = `[${value.lower ?? ""},${value.upper ?? ""}]`;
          }
          if ("location" in entry && entry.location !== null)
            values.location = `SRID=4326;POINT(${entry.location.longitude} ${entry.location.latitude})`;
          const columns = Object.keys(values);
          if (current)
            yield* sql`UPDATE ${sql(`match.${table}`)} SET superseded_at = CURRENT_TIMESTAMP WHERE id = ${current.id}`;
          yield* sql`INSERT INTO ${sql(`match.${table}`)} (client_id, supersedes, ${sql.join(", ", false)(columns.map((key) => sql`${sql(key)}`))})
        SELECT ${client}, ${entry.id}::uuid, ${sql.join(", ", false)(columns.map((key) => sql`${sql(`x.${key}`)}`))}
        FROM jsonb_populate_record(NULL::${sql(`match.${table}`)}, ${JSON.stringify(values)}::jsonb) x`;
        }
      }),
    );
  });

export class MatchMemoryStore extends Context.Service<
  MatchMemoryStore,
  {
    readConsultant: (
      participant: typeof AuthUserId.Type,
    ) => Effect.Effect<MatchConsultantMemory, TranscriptError>;
  }
>()("MatchMemoryStore") {}
export const MatchMemoryStoreLive = Layer.effect(
  MatchMemoryStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return {
      readConsultant: (participant: typeof AuthUserId.Type) =>
        readConsultantMemory(participant).pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.mapError((cause) =>
            withCause(
              new TranscriptError({ message: "Match context is unavailable." }),
              cause,
            ),
          ),
        ),
    };
  }),
);
