import { AuthUserId } from "@shared/participant";
import { expect, it, vi } from "vitest";
import { Schema, Effect, Layer } from "effect";
import { makeApi, TranscriptInserted } from "@worker/api";
import { Authentication } from "@worker/auth/service";
import { Participants } from "@worker/participants/service";
import { SessionGateway } from "@worker/session";
import { TranscriptStore } from "@worker/transcripts/store";
import { TranscriptError } from "@shared/transcripts";

import { participantFixture } from "./participant-fixture";
import { segmentFixture, storeFixture } from "./transcript-fixture";
it("derives ownership from authentication, enforces permissions, and only triggers on committed inserts", async () => {
  let inserts = 1;
  const notify = vi.fn();
  const save = vi.fn((participant: string) => { expect(participant).toBe(participantFixture.id); return inserts < 0 ? Effect.fail(new TranscriptError({ message: "Failed" })) : Effect.succeed(inserts); });
  const api = makeApi(Layer.mergeAll(
    Layer.succeed(Authentication, { handle: () => Effect.succeed(new Response()), requireSession: () => Effect.succeed(Schema.decodeUnknownSync(AuthUserId)("trusted")) }),
    Layer.succeed(Participants, { findByUser: (user) => { expect(user).toBe("trusted"); return Effect.succeed({ ...participantFixture, client_id: null }); } }),
    Layer.succeed(SessionGateway, { create: () => Effect.die("unused") }),
    Layer.succeed(TranscriptStore, { ...storeFixture, save }),
    Layer.succeed(TranscriptInserted, { notify }),
  ));
  const post = (body: unknown) => api.handler(new Request("http://localhost/api/transcripts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const body = { user_id: participantFixture.id, segments: [segmentFixture] };
  try {
    expect((await post(body)).status).toBe(200);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith(participantFixture.id);
    inserts = 0;
    expect((await post(body)).status).toBe(200);
    inserts = -1;
    expect((await post(body)).status).toBe(503);
    expect(notify).toHaveBeenCalledTimes(1);
    expect((await post({ ...body, user_id: "other-participant" })).status).toBe(403);
    expect((await post({ ...body, segments: [{ ...segmentFixture, id: "not-a-uuid" }] })).status).toBe(400);
    expect(save).toHaveBeenCalledTimes(3);
    inserts = 1;
    const chunk = { ...segmentFixture, event: { type: "transcript.chunk", events: [segmentFixture.event] } };
    expect((await post({ ...body, segments: [chunk] })).status).toBe(200);
    expect(save).toHaveBeenLastCalledWith(participantFixture.id, [chunk]);
    expect((await post({ ...body, segments: [{ ...chunk, event: { type: "transcript.chunk", events: [] } }] })).status).toBe(400);
    const close = (user_id: string) => api.handler(new Request("http://localhost/api/conversations/close", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id, conversation_id: segmentFixture.conversation_id }) }));
    expect((await close("other-participant")).status).toBe(403);
    expect((await close(participantFixture.id)).status).toBe(200);
    expect(notify).toHaveBeenCalledTimes(3);
    expect(notify).toHaveBeenLastCalledWith(participantFixture.id);
  } finally { await api.dispose(); }
});
