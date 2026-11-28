import { reportFailure, withCause } from "@shared/diagnostics";
import { Context, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Participant, ParticipantLookupError, AuthUserId } from "@shared/participant";

export class Participants extends Context.Service<Participants, {
  readonly findByUser: (userId: typeof AuthUserId.Type) => Effect.Effect<Participant | null, ParticipantLookupError>;
}>()("Participants") {}
export const ParticipantsLive = Layer.effect(Participants, Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return { findByUser: (userId: typeof AuthUserId.Type) => Effect.gen(function* () {
    const rows = yield* sql`SELECT u.id, u.name, c.id AS client_id, p.id AS pitchee_id, p.pitch_prompt, s.id AS sophia_id
      FROM auth.users u
      LEFT JOIN match.clients c ON c.id = u.id AND c.deleted_at IS NULL
      LEFT JOIN pitch.pitchees p ON p.id = u.id AND p.deleted_at IS NULL
      LEFT JOIN sophia.prospect s ON s.id = u.id AND s.deleted_at IS NULL
      WHERE u.id = ${userId} AND u.deleted_at IS NULL`;
    return rows[0] ? yield* Schema.decodeUnknownEffect(Participant)(rows[0]) : null;
  }).pipe(Effect.withSpan("Participants.findByUser"), Effect.tapError(reportFailure("Participants.findByUser")), Effect.mapError((cause) => withCause(new ParticipantLookupError({ message: "The database could not load your mode access. Please try again; if this continues, check the server database connection." }), cause))) };
}));
