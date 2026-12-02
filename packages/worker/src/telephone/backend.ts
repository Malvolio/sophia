import { Context, Effect, Layer, Schema } from "effect";
import { TelephoneAccess } from "./access";
import { TelephoneError, TelephoneCallId, type TelephoneIdentity } from "@shared/telephone";
import { LiveSessionId } from "@shared/voice-events";
import { ConversationRef, type StoredSegment } from "@shared/transcripts";
import { TelephoneGateway } from "./gateway";
import { telephoneSession } from "./prompt";
import { Participants } from "../participants/service";
import { InterviewModes } from "../interview/modes";
import { TranscriptStore } from "../transcripts/store";
import { enqueueSummary, SummaryQueue } from "../transcripts/queue";
import { SqlClient } from "effect/sql";

export class TelephoneBackend extends Context.Service<TelephoneBackend, {
  prepare: (call: typeof TelephoneCallId.Type, session: typeof LiveSessionId.Type) => Effect.Effect<{ identity: TelephoneIdentity; conversation: ConversationRef; configuration: ReturnType<typeof telephoneSession> }, unknown>;
  authorized: (call: typeof TelephoneCallId.Type) => Effect.Effect<boolean, unknown>;
  save: (identity: TelephoneIdentity, segments: readonly StoredSegment[]) => Effect.Effect<void, unknown>;
  finish: (call: typeof TelephoneCallId.Type, conversation: ConversationRef) => Effect.Effect<void, unknown>;
}>()("TelephoneBackend") {}
export const TelephoneBackendLive = Layer.effect(TelephoneBackend, Effect.gen(function* () {
  const access = yield* TelephoneAccess;
  const participants = yield* Participants;
  const modes = yield* InterviewModes;
  const store = yield* TranscriptStore;
  const sql = yield* SqlClient.SqlClient;
  const queue = yield* SummaryQueue;
  return {
    prepare: (call, session) => Effect.gen(function* () {
      const identity = yield* access.current(call);
      if (!identity) return yield* new TelephoneError({ message: "Telephone authorization unavailable." });
      const participant = yield* participants.findByUser(identity.user_id);
      if (!participant) return yield* new TelephoneError({ message: "Telephone participant unavailable." });
      const prompt = yield* modes[identity.mode].prepareConsultantPrompt(participant);
      const rows = yield* sql`INSERT INTO interview.conversations (user_id, mode, openai_session_id)
        VALUES (${identity.user_id}, ${identity.mode}, ${session})
        ON CONFLICT (openai_session_id) DO UPDATE SET openai_session_id = EXCLUDED.openai_session_id
        WHERE conversations.user_id = EXCLUDED.user_id AND conversations.mode = EXCLUDED.mode AND conversations.deleted_at IS NULL
        RETURNING id, user_id`;
      if (!rows.length) return yield* new TelephoneError({ message: "Telephone conversation unavailable." });
      const conversation = yield* Schema.decodeUnknownEffect(ConversationRef)(rows[0]);
      return { identity, conversation, configuration: telephoneSession(prompt, identity.mode) };
    }),
    authorized: (call) => access.current(call).pipe(Effect.map((identity) => identity !== null)),
    save: (identity, segments) => Effect.gen(function* () {
      if (!segments.length) return;
      const count = yield* store.save(identity.user_id, segments);
      if (count) yield* enqueueSummary(identity.user_id).pipe(Effect.provideService(SummaryQueue, queue));
    }),
    finish: (call, conversation) => Effect.gen(function* () {
      yield* store.close(conversation.user_id, conversation.id);
      yield* enqueueSummary(conversation.user_id).pipe(Effect.provideService(SummaryQueue, queue));
      yield* access.close(call);
    }),
  };
}));
export { TelephoneGateway };
