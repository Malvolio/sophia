import { createInactivityPolicy } from "@shared/inactivity";
import { reflectedActivity } from "./audio";
import type { DurableObjectState } from "@cloudflare/workers-types";
import { Effect, Schema, Semaphore } from "effect";
import { TelephoneCallId, TelephoneIdentity } from "@shared/telephone";
import { LiveSessionId, TranscriptDelta } from "@shared/voice-events";
import { ConversationRef, StoredSegment, TranscriptId } from "@shared/transcripts";
import { EventEnvelope, Acknowledgment } from "@shared/live";
import { EndConversationArguments } from "@shared/conversation-tools";
import { TelephoneBackend, TelephoneGateway } from "./backend";
import type { SessionSocket } from "./gateway";
import { telephoneServices } from "./layers";
import { TelephoneSettings } from "./config";

export const StartCall = Schema.Struct({ call: TelephoneCallId, session: LiveSessionId });
const CallState = Schema.Struct({
  ...StartCall.fields, identity: TelephoneIdentity, conversation: ConversationRef,
  accepted: Schema.Boolean, acceptAttempted: Schema.Boolean, greetingSent: Schema.Boolean,
  startedAt: Schema.Number, hangupRequestedAt: Schema.optional(Schema.Number), endingAt: Schema.optional(Schema.Number), closed: Schema.Boolean,
  sequence: Schema.Number, seen: Schema.Array(Schema.String),
  incomplete: Schema.Boolean, tools: Schema.Array(Schema.String),
  pendingTools: Schema.Array(Schema.Struct({ delegation: Schema.String, call_id: Schema.String, name: Schema.String, arguments: Schema.String })),
});
type CallState = typeof CallState.Type;
const ToolEnvelope = Schema.Struct({ delegation_id: Schema.String, event: Schema.Struct({
  type: Schema.String, item: Schema.optional(Schema.Unknown),
}) });
const FunctionCall = Schema.Struct({ type: Schema.Literal("function_call"), call_id: Schema.String, name: Schema.String, arguments: Schema.String });
const isHangup = (call: typeof FunctionCall.Type | { name: string; arguments: string }) => call.name === "end_conversation" &&
  Schema.decodeUnknownOption(Schema.fromJsonString(EndConversationArguments), { onExcessProperty: "error" })(call.arguments)._tag === "Some";

/** Cloudflare boundary. Call state and pending writes survive an instance restart. */
export class TelephoneCall {
  private readonly mutex = Semaphore.makeUnsafe(1);
  private socket: SessionSocket | undefined;
  private connectionGeneration = 0;
  private readonly idle = createInactivityPolicy();
  private inputAudioAt = 0;
  private inputActiveAt = 0;
  private outputActiveAt = 0;
  private readonly busyDelegations = new Set<string>();
  private readonly services;
  private readonly maxCallMs: number;
  constructor(private readonly ctx: DurableObjectState, bindings: unknown, services?: ReturnType<typeof telephoneServices>) {
    // Validate configuration at construction. Database pools are scoped to operations.
    this.maxCallMs = Schema.decodeUnknownSync(TelephoneSettings)(bindings).TELEPHONE_MAX_CALL_SECONDS * 1000;
    this.services = services ?? telephoneServices(bindings);
  }
  private run = <A, E>(effect: Effect.Effect<A, E, TelephoneBackend | TelephoneGateway>) =>
    Effect.runPromise(effect.pipe(Effect.provide(this.services)));
  private read = Effect.promise(() => this.ctx.storage.get("state")).pipe(
    Effect.flatMap((value) => Schema.decodeUnknownEffect(Schema.NullOr(CallState))(value ?? null)),
  );
  private put = (state: CallState) => Effect.promise(() => this.ctx.storage.put("state", state));
  private schedule = () => Effect.promise(() => this.ctx.storage.setAlarm(Date.now() + 5000));
  private logFailure = () => console.warn("[TelephoneCall] Operation failed; durable state retained for retry.");
  private receive = (value: string) => {
    const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(value);
    if (decoded._tag === "None") { this.logFailure(); return; }
    const raw = decoded.value;
    const envelope = Schema.decodeUnknownOption(EventEnvelope)(raw);
    if (envelope._tag === "None") { this.logFailure(); return; }
    const event = envelope.value;
    if (event.type === "session.input_audio.append" || event.type === "session.output_audio.delta") {
      const activity = reflectedActivity(raw);
      if (activity) {
        const now = Date.now();
        if (!activity.output) this.inputAudioAt = now;
        if (activity.active) {
          if (activity.output) this.outputActiveAt = now;
          else { this.inputActiveAt = now; this.idle.activity(); }
        }
      }
      return;
    }
    if (!["session.input_transcript.delta", "session.output_transcript.delta", "session.instructions.appended", "response.event", "session.closed", "transport.failed", "error"].includes(event.type)) return;
    this.ctx.waitUntil(this.run(this.mutex.withPermit(Effect.gen({ self: this }, function* () {
      let state = yield* this.read;
      if (!state || state.closed) return;
      if (event.type === "session.input_transcript.delta" || event.type === "session.output_transcript.delta") {
        const delta = yield* Schema.decodeUnknownEffect(TranscriptDelta)(raw);
        if (state.seen.includes(delta.event_id)) return;
        const segment = yield* Schema.decodeUnknownEffect(StoredSegment)({
          id: Schema.decodeUnknownSync(TranscriptId)(crypto.randomUUID()), conversation_id: state.conversation.id,
          created_at: new Date().toISOString(), sequence: state.sequence, event: delta,
        });
        state = { ...state, sequence: state.sequence + 1, seen: [...state.seen, delta.event_id].slice(-256) };
        const next = state;
        yield* Effect.promise(() => this.ctx.storage.transaction(async (transaction) => {
          await transaction.put(`segment:${String(segment.sequence).padStart(12, "0")}`, segment);
          await transaction.put("state", next);
        }));
      } else if (event.type === "session.instructions.appended") {
        const acknowledgment = yield* Schema.decodeUnknownEffect(Acknowledgment)(raw);
        if (acknowledgment.client_event_id === `telephone-opening-${state.session}` && !state.greetingSent && this.socket) {
          // Persist the decision before sending. A restart may lose the greeting, never duplicates it intentionally.
          state = { ...state, greetingSent: true };
          yield* this.put(state);
          yield* this.socket.send({ type: "session.commentary.append", event_id: `telephone-greeting-${state.session}`, delegation_id: null, content: "Begin the conversation now, following the opening instructions." });
        }
      } else if (event.type === "response.event") {
        const envelope = yield* Schema.decodeUnknownEffect(ToolEnvelope)(raw);
        if (envelope.event.type === "response.created") this.busyDelegations.add(envelope.delegation_id);
        if (["response.completed", "response.failed", "response.incomplete"].includes(envelope.event.type)) this.busyDelegations.delete(envelope.delegation_id);
        if (envelope.event.type === "response.failed" || envelope.event.type === "response.incomplete") {
          state = { ...state, pendingTools: state.pendingTools.filter((call) => call.delegation !== envelope.delegation_id) };
          yield* this.put(state);
        }
        if (envelope.event.type === "response.output_item.done") {
          const decoded = Schema.decodeUnknownOption(FunctionCall)(envelope.event.item);
          if (decoded._tag === "Some" && !state.tools.includes(decoded.value.call_id) && !state.pendingTools.some((call) => call.call_id === decoded.value.call_id)) {
            state = { ...state, pendingTools: [...state.pendingTools, { ...decoded.value, delegation: envelope.delegation_id }] };
            yield* this.put(state);
          }
        } else if (envelope.event.type === "response.completed" && this.socket) {
          const calls = state.pendingTools.filter((call) => call.delegation === envelope.delegation_id);
          if (calls.length) {
            const ending = calls.some((call) => isHangup(call));
            state = { ...state, tools: [...state.tools, ...calls.map((call) => call.call_id)],
              pendingTools: state.pendingTools.filter((call) => call.delegation !== envelope.delegation_id),
              endingAt: ending ? Date.now() + 10000 : state.endingAt };
            yield* this.put(state);
            for (const call of calls) {
              const valid = isHangup(call);
              yield* this.socket.send({ type: "response.item.create", event_id: crypto.randomUUID(), item: {
                type: "function_call_output", call_id: call.call_id,
                output: JSON.stringify(valid ? { status: "ending", message: "Hangup accepted. Finish without more speech." } : { status: "failed", error: "Tool unavailable." }),
              } });
            }
            yield* this.socket.send({ type: "response.create", event_id: crypto.randomUUID() });
          }
        }
      } else if (event.type === "error") {
        yield* this.put({ ...state, incomplete: true });
        this.logFailure();
      } else if (event.type === "session.closed" || event.type === "transport.failed") {
        state = { ...state, closed: true, incomplete: state.incomplete || event.type === "transport.failed" };
        yield* this.put(state);
        yield* this.flush(state);
        this.socket?.close(); this.socket = undefined;
      }
    }))).catch(() => {
      this.logFailure();
      return this.run(this.mutex.withPermit(Effect.gen({ self: this }, function* () {
        const state = yield* this.read;
        if (state) yield* this.put({ ...state, incomplete: true });
      }))).catch(() => this.logFailure());
    }));
  };
  private attach = (state: CallState) => Effect.gen({ self: this }, function* () {
    const gateway = yield* TelephoneGateway;
    const generation = ++this.connectionGeneration;
    this.socket = yield* gateway.attach(state.session, (value) => {
      if (this.connectionGeneration === generation) this.receive(value);
    }, () => {
      if (this.connectionGeneration !== generation) return;
      const previous = this.socket;
      this.socket = undefined;
      previous?.close();
      this.ctx.waitUntil(Effect.runPromise(this.schedule()).catch(() => this.logFailure()));
    });
    yield* this.socket.send({ type: "session.instructions.append", event_id: `telephone-opening-${state.session}`,
      delegation_id: null, content: "Follow the telephone channel and opening instructions established at session acceptance." });
  });
  private connect = (initial: CallState) => Effect.gen({ self: this }, function* () {
    let state = initial;
    const backend = yield* TelephoneBackend;
    const gateway = yield* TelephoneGateway;
    if (!state.accepted && state.acceptAttempted) {
      // Acceptance may have succeeded before a lost response/restart. Probe the existing session first.
      const attached = yield* this.attach(state).pipe(Effect.match({ onFailure: () => false, onSuccess: () => true }));
      if (attached) {
        state = { ...state, accepted: true, incomplete: true };
        yield* this.put(state);
      }
    }
    if (!state.accepted) {
      const prepared = yield* backend.prepare(state.call, state.session);
      state = { ...state, acceptAttempted: true };
      yield* this.put(state);
      yield* gateway.accept(state.session, prepared.configuration);
      state = { ...state, accepted: true };
      yield* this.put(state);
    }
    if (!this.socket) {
      if (initial.accepted) {
        state = { ...state, incomplete: true };
        yield* this.put(state);
      }
      yield* this.attach(state);
    }
    yield* this.schedule();
  });
  private flush = (state: CallState) => Effect.gen({ self: this }, function* () {
    const backend = yield* TelephoneBackend;
    // A separate durable key per segment bounds individual values even during an outage.
    let pending = yield* Effect.promise(() => this.ctx.storage.list({ prefix: "segment:", limit: 100 }));
    while (pending.size) {
      const segments = yield* Schema.decodeUnknownEffect(Schema.Array(StoredSegment))([...pending.values()]);
      yield* backend.save(state.identity, segments);
      yield* Effect.promise(() => this.ctx.storage.delete([...pending.keys()]));
      pending = yield* Effect.promise(() => this.ctx.storage.list({ prefix: "segment:", limit: 100 }));
    }
    if (state.closed) yield* backend.finish(state.call, state.conversation);
  });
  fetch = (request: Request): Promise<Response> => this.run(this.mutex.withPermit(Effect.gen({ self: this }, function* () {
    const url = new URL(request.url);
    let state = yield* this.read;
    if (url.pathname === "/finish") {
      if (state && !state.closed) {
        state = { ...state, hangupRequestedAt: Date.now() };
        yield* this.put(state);
        yield* this.schedule();
      }
      return new Response("OK");
    }
    const input = yield* Schema.decodeUnknownEffect(StartCall)(yield* Effect.tryPromise(() => request.json()));
    if (state && (state.call !== input.call || state.session !== input.session)) return new Response("Conflict", { status: 409 });
    const backend = yield* TelephoneBackend;
    if (!state) {
      const prepared = yield* backend.prepare(input.call, input.session);
      state = { ...input, identity: prepared.identity, conversation: prepared.conversation, accepted: false, acceptAttempted: false, greetingSent: false, startedAt: Date.now(), closed: false,
        sequence: 0, seen: [], incomplete: false, tools: [], pendingTools: [] };
      yield* this.put(state);
      yield* this.schedule();
    }
    if (state.closed) return new Response("OK");
    // Persist and acknowledge the webhook before slow provider setup. The object and alarm own the work.
    this.ctx.waitUntil(this.run(this.mutex.withPermit(Effect.gen({ self: this }, function* () {
      const current = yield* this.read;
      if (current && !current.closed) yield* this.connect(current);
    }))).catch(() => this.logFailure()));
    return new Response("OK");
  }))).catch(() => { this.logFailure(); return new Response("Call setup unavailable", { status: 503 }); });
  alarm = (): Promise<void> => this.run(this.mutex.withPermit(Effect.gen({ self: this }, function* () {
    let state = yield* this.read;
    if (!state) return;
    // Schedule before I/O so downstream outages cannot exhaust alarm retries.
    yield* this.schedule();
    const backend = yield* TelephoneBackend;
    const gateway = yield* TelephoneGateway;
    if (state.closed) {
      yield* this.flush(state);
      yield* Effect.promise(() => this.ctx.storage.deleteAlarm());
      return;
    }
    if (state.hangupRequestedAt !== undefined) {
      if (Date.now() - state.hangupRequestedAt >= 15_000) {
        state = { ...state, closed: true, incomplete: true };
        yield* this.put(state);
        this.socket?.close(); this.socket = undefined;
      }
      yield* this.flush(state);
      return;
    }
    const now = Date.now();
    if (state.endingAt !== undefined) this.idle.requestEnd(state.endingAt - 10000);
    const idleAction = this.idle.tick(now, { reliable: now - this.inputAudioAt < 3000,
      input: now - this.inputActiveAt < 5000, output: now - this.outputActiveAt < 5000,
      busy: this.busyDelegations.size > 0 });
    if (idleAction === "check" && this.socket) yield* this.socket.send({ type: "session.commentary.append", delegation_id: null,
      content: "There has been a minute of measured silence. Briefly ask whether the caller is still there in their preferred language. Explain that the call will end after another minute without a response, then listen." });
    if (idleAction === "end" || (state.endingAt !== undefined && Date.now() >= state.endingAt) || Date.now() - state.startedAt >= (state.accepted ? this.maxCallMs : 30_000) || !(yield* backend.authorized(state.call))) {
      const session = state.session;
      yield* (state.accepted ? gateway.hangup(session) : gateway.reject(session).pipe(Effect.catch(() => gateway.hangup(session))));
      state = { ...state, hangupRequestedAt: Date.now() };
      yield* this.put(state);
      yield* this.flush(state);
      return;
    }
    yield* this.connect(state);
    yield* this.flush(state);
  }))).catch(() => this.logFailure());
}

