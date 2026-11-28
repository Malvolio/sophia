import { acquireDraftLock } from "./draft-lock";
import { participantRequestError } from "@/auth/participant-error";
import { AuthUserId } from "@shared/participant";
import { Context, Effect, Layer, Schema, Scope, Data, type Fiber } from "effect";
import { HttpApiClient } from "effect/http-api";
import { ConsultantApi, type TranscriptDelta, type LiveEventId } from "@shared/live";
import { StoredSegment, TranscriptChunk, ConversationId, type ConversationRef } from "@shared/transcripts";


const Entry = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("segment"), participant: AuthUserId, segment: StoredSegment }),
  Schema.Struct({ kind: Schema.Literal("close"), participant: AuthUserId, conversation_id: ConversationId }),
]);
type Entry = typeof Entry.Type;
const draftPrefix = "yente-conversation-draft-v1:";
const chunkTargetBytes = 48000;
const encodedSize = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
const storageKey = "yente-conversation-outbox-v3";
const keyFor = (entry: Entry) => `${storageKey}:${entry.kind}:${entry.kind === "segment" ? entry.segment.id : entry.conversation_id}`;
export class RecordingError extends Data.TaggedError("RecordingError")<{ message: string }> {}
export interface Recording {
  bind: (conversation: ConversationRef) => Effect.Effect<void, Error>;
  append: (event: TranscriptDelta) => Effect.Effect<void, RecordingError>;
  close: Effect.Effect<void>;
}
export class TranscriptRecorder extends Context.Service<TranscriptRecorder, {
  begin: (notice: (message: string) => void) => Effect.Effect<Recording, Error>;
}>()("TranscriptRecorder") {}
export const TranscriptRecorderLive = Layer.effect(TranscriptRecorder, Effect.gen(function* () {
  const api = yield* HttpApiClient.make(ConsultantApi);
  const scope = yield* Scope.Scope;
  let queue: readonly Entry[] = [];
  let busy = false;
  let flushRequested = false;
  const retained = new Map<string, Entry>();
  let owner: typeof AuthUserId.Type | undefined;
  const rejected = new Set<string>();
  const rejectedPrefix = "yente-conversation-rejected-v2:";
  const conversationOf = (entry: Entry) => entry.kind === "segment" ? entry.segment.conversation_id : entry.conversation_id;
  const rejectionKey = (entry: Entry) => `${entry.participant}:${conversationOf(entry)}`;
  const active = new Map<typeof ConversationId.Type, Effect.Effect<void>>();
  const persistAt = (key: string, entry: Entry, notice: (message: string) => void) => Effect.try(() => {
    localStorage.setItem(key, JSON.stringify(entry));
    return true;
  }).pipe(Effect.catch(() => Effect.sync(() => {
    notice("Browser storage is unavailable. Keep this page open until the transcript has saved.");
    return false;
  })));
  const persist = (entry: Entry, notice: (message: string) => void) => persistAt(
    rejected.has(rejectionKey(entry)) ? rejectedPrefix + keyFor(entry) : keyFor(entry), entry, notice,
  );
  const enqueue = (entry: Entry, notice: (message: string) => void) => Effect.gen(function* () {
    if (!rejected.has(rejectionKey(entry)) && !queue.some((q) => keyFor(q) === keyFor(entry))) queue = [...queue, entry];
    if (rejected.has(rejectionKey(entry))) retained.set(keyFor(entry), entry);
    return yield* persist(entry, notice);
  });
  yield* Effect.try(() => Object.keys(localStorage).filter((key) => key.startsWith(rejectedPrefix)).forEach((key) => {
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))(localStorage.getItem(key));
    if (decoded._tag === "Some") rejected.add(rejectionKey(decoded.value));
  })).pipe(Effect.ignore);
  queue = yield* Effect.try(() => Object.keys(localStorage).filter((key) => key.startsWith(`${storageKey}:`)).map((key) => localStorage.getItem(key))).pipe(
    Effect.flatMap((values) => Effect.forEach(values, (raw) => Schema.decodeUnknownEffect(Schema.fromJsonString(Entry))(raw).pipe(Effect.option))),
    Effect.map((values) => values.flatMap((value) => value._tag === "Some" && !rejected.has(rejectionKey(value.value)) ? [value.value] : [])),
    Effect.catch(() => Effect.succeed([])),
  );
  // Recover an unfinished chunk with its original ID before sending anything.
  // A crash between persisting the sealed row and deleting its draft must not
  // replace the sealed row with an older snapshot.
  const drafts = yield* Effect.try(() => Object.keys(localStorage).filter((key) => key.startsWith(draftPrefix)).map((key) => ({ key, raw: localStorage.getItem(key) }))).pipe(Effect.catch(() => Effect.succeed([])));
  for (const { key, raw } of drafts) {
    const snapshot = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))(raw);
    if (snapshot._tag === "None" || snapshot.value.kind !== "segment") continue;
    const conversation = snapshot.value.segment.conversation_id;
    yield* Effect.scoped(Effect.gen(function* () {
      const release = yield* acquireDraftLock(conversation);
      if (!release) return; // Another tab is still extending this draft.
      // Re-read after acquisition: the live writer might have finalized meanwhile.
      const current = yield* Effect.try(() => localStorage.getItem(key));
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))(current);
      if (decoded._tag === "None" || decoded.value.kind !== "segment") return;
      const entry = decoded.value;
      const sealed = yield* Effect.try(() => localStorage.getItem(keyFor(entry)));
      const existing = Schema.decodeUnknownOption(Schema.fromJsonString(Entry))(sealed);
      const recovered = existing._tag === "Some" ? existing.value : entry;
      if (queue.some((q) => keyFor(q) === keyFor(recovered)) || (yield* enqueue(recovered, () => {})))
        yield* Effect.try(() => localStorage.removeItem(key)).pipe(Effect.ignore);
    })).pipe(Effect.ignore); // Leave inaccessible drafts untouched for a later retry.
  }
  const acknowledge = (entries: readonly Entry[]) => Effect.gen(function* () {
    const keys = new Set(entries.map(keyFor));
    queue = queue.filter((q) => !keys.has(keyFor(q)));
    yield* Effect.try(() => entries.forEach((entry) => localStorage.removeItem(keyFor(entry)))).pipe(Effect.ignore);
  });
  const flush: (notice?: (message: string) => void) => Effect.Effect<void> = (notice = () => {}) => Effect.gen(function* () {
    if (busy) { flushRequested = true; return; }
    if (!owner) return;
    flushRequested = false;
    const participant = owner;
    busy = true;
    let pending = false;
    yield* Effect.gen(function* () {
      const conversations = [...new Set(queue.filter((entry) => entry.participant === participant).map(conversationOf))];
      for (const id of conversations) yield* Effect.gen(function* () {
        const belongs = (entry: Entry) => entry.participant === participant && conversationOf(entry) === id;
        while (true) {
          const batch = queue.filter((entry) => belongs(entry) && entry.kind === "segment").slice(0, 50);
          if (!batch.length) break;
          yield* api.live.saveTranscript({ payload: { user_id: participant, segments: batch.flatMap((q) => q.kind === "segment" ? [q.segment] : []) } }).pipe(Effect.timeout("15 seconds"));
          yield* acknowledge(batch);
        }
        const close = queue.find((entry) => belongs(entry) && entry.kind === "close");
        if (close?.kind === "close") {
          yield* api.live.closeConversation({ payload: { user_id: participant, conversation_id: id } }).pipe(Effect.timeout("15 seconds"));
          yield* acknowledge([close]);
        }
      }).pipe(
        Effect.catchTag("TranscriptRejected", () => Effect.gen(function* () {
          const entries = queue.filter((entry) => entry.participant === participant && conversationOf(entry) === id);
          rejected.add(`${participant}:${id}`);
          for (const entry of entries) retained.set(keyFor(entry), entry);
          // Preserve rejected text separately for recovery. Never acknowledge/drop it as delivered.
          yield* Effect.try(() => {
            for (const entry of entries) {
              localStorage.setItem(rejectedPrefix + keyFor(entry), JSON.stringify(entry));
              localStorage.removeItem(keyFor(entry));
            }
          }).pipe(Effect.ignore);
          queue = queue.filter((entry) => !entries.includes(entry));
        })),
        Effect.catch(() => Effect.sync(() => { pending = true; })),
      );
      notice(rejected.size > 0
        ? "Some transcripts were rejected by the server. Their copies are retained for recovery; other conversations can still save."
        : pending ? "Transcript delivery or conversation closure is pending. Browser copies will retry when you reconnect or start another conversation." : "");
    }).pipe(Effect.ensuring(Effect.sync(() => { busy = false; })));
    if (flushRequested) yield* flush(notice);
  });
  const launch = () => Effect.runFork(flush().pipe(Effect.forkIn(scope)));
  const leave = () => {
    if (!owner) return;
    for (const finish of [...active.values()]) Effect.runSync(finish);
    // Sending the final segments is best effort. Closure remains queued until acknowledgment.
    const segments: StoredSegment[] = [];
    for (const q of queue) {
      if (q.participant !== owner || q.kind !== "segment") continue;
      if (segments.length >= 100 || encodedSize({ user_id: owner, segments: [...segments, q.segment] }) > 60000) break;
      segments.push(q.segment);
    }
    if (segments.length) {
      const body = JSON.stringify({ user_id: owner, segments });
      if (new TextEncoder().encode(body).length <= 60000) void fetch("/api/transcripts", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => undefined);
    } else if (!queue.some((q) => q.participant === owner && q.kind === "segment")) {
      for (const entry of queue) if (entry.participant === owner && entry.kind === "close") {
        void fetch("/api/conversations/close", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user_id: entry.participant, conversation_id: entry.conversation_id }), keepalive: true }).catch(() => undefined);
      }
    }
  };
  window.addEventListener("online", launch);
  window.addEventListener("pagehide", leave);
  yield* Effect.addFinalizer(() => Effect.gen(function* () {
    window.removeEventListener("online", launch); window.removeEventListener("pagehide", leave);
    for (const finish of [...active.values()]) yield* finish;
  }));
  return { begin: (report: (message: string) => void) => Effect.gen(function* () {
    const participant = yield* api.live.participant().pipe(Effect.mapError(participantRequestError));
    if (!participant) return yield* Effect.fail(new Error("Participation is required to save transcripts."));
    owner = participant.id;
    let conversation: typeof ConversationId.Type | undefined;
    let sequence = 0;
    let ended = false;
    let releaseLock: (() => void) | undefined;
    let draft: TranscriptChunk | undefined;
    let maxTimer: Fiber.Fiber<void> | undefined;
    let idleTimer: Fiber.Fiber<void> | undefined;
    const seen = new Set<typeof LiveEventId.Type>();
    // Cancellation is synchronous so pagehide can seal/persist before returning
    // control to the browser; timer fibers still belong to the application scope.
    const cancelTimers = () => {
      maxTimer?.interruptUnsafe(); idleTimer?.interruptUnsafe();
      maxTimer = undefined; idleTimer = undefined;
    };
    const seal = Effect.gen(function* () {
      cancelTimers();
      if (!draft) return;
      const chunk = draft;
      draft = undefined;
      const saved = yield* enqueue({ kind: "segment", participant: participant.id, segment: chunk }, report);
      if (saved) yield* Effect.try(() => localStorage.removeItem(draftPrefix + chunk.id)).pipe(Effect.ignore);
    });
    const finish = Effect.gen(function* () {
      if (ended || !conversation) return;
      ended = true;
      yield* seal;
      active.delete(conversation);
      yield* enqueue({ kind: "close", participant: participant.id, conversation_id: conversation }, report);
      releaseLock?.();
      releaseLock = undefined;
    });
    const schedule = (kind: "max" | "idle", milliseconds: number) => Effect.sleep(milliseconds).pipe(
      Effect.andThen(Effect.gen(function* () {
        // Do not interrupt the timer that is currently doing the sealing.
        if (kind === "max") maxTimer = undefined; else idleTimer = undefined;
        yield* seal;
        yield* flush(report);
      })), Effect.forkIn(scope, { startImmediately: true }),
    );
    yield* flush(report).pipe(Effect.forkIn(scope));
    return {
      bind: (ref: ConversationRef) => Effect.gen(function* () {
        if (ref.user_id !== participant.id) return yield* Effect.fail(new Error("The signed-in participant changed. Refresh before starting a conversation."));
        if (conversation || ended) return yield* Effect.fail(new Error("This recording is already bound to a conversation."));
        const release = yield* acquireDraftLock(ref.id).pipe(Effect.provideService(Scope.Scope, scope));
        if (!release) return yield* Effect.fail(new Error("This conversation is already recording in another tab."));
        releaseLock = release;
        conversation = ref.id;
        active.set(ref.id, finish);
      }),
      append: (event: TranscriptDelta) => Effect.gen(function* () {
        if (ended || seen.has(event.event_id) || !conversation) return;
        // Exceptionally large bursts seal early to keep durable chunks bounded.
        if (draft && (draft.event.events.length >= 1000 || encodedSize([...draft.event.events, event]) > chunkTargetBytes)) {
          yield* seal;
          yield* flush(report).pipe(Effect.forkIn(scope));
        }
        const isNew = !draft;
        const chunk = yield* Schema.decodeUnknownEffect(TranscriptChunk)(draft
          ? { ...draft, event: { type: "transcript.chunk", events: [...draft.event.events, event] } }
          : { id: crypto.randomUUID(), conversation_id: conversation, sequence, created_at: new Date().toISOString(), event: { type: "transcript.chunk", events: [event] } },
        ).pipe(Effect.mapError(() => new RecordingError({ message: "A transcript event could not be recorded." })));
        draft = chunk;
        if (isNew) sequence++;
        seen.add(event.event_id);
        // Update only the draft. Sealed/outstanding rows never change on retry.
        yield* persistAt(draftPrefix + chunk.id, { kind: "segment", participant: participant.id, segment: chunk }, report);
        if (isNew) maxTimer = yield* schedule("max", 30000);
        idleTimer?.interruptUnsafe();
        idleTimer = yield* schedule("idle", 10000);
        if (encodedSize(chunk) >= chunkTargetBytes) {
          yield* seal;
          yield* flush(report).pipe(Effect.forkIn(scope));
        }
      }),
      close: finish.pipe(Effect.andThen(flush(report).pipe(Effect.forkIn(scope))), Effect.asVoid),
    };
  }) };
}));
