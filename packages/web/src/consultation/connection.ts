import { audioActivity } from "./audio-activity";
import { createInactivityPolicy } from "./inactivity";
import { InterviewModes } from "../interview/modes";
import { microphoneErrorMessage } from "./microphone";
import { TranscriptRecorder } from "./recorder";
import type { SessionMode } from "@shared/live";
import { Context, Data, Deferred, Effect, FiberSet, Layer, Schema } from "effect";
import { HttpApiClient } from "effect/http-api";
import type { ImageNumber } from "@shared/images";
import {
  Acknowledgment,
  Closed,
  ConsultantApi,
  EventEnvelope,
  LiveError,
  SessionAnswer,
  Started,
  TranscriptDelta,
} from "@shared/live";
import { ImagePresenter, type DisplayedImage } from "@/images/presenter";
import { makeConversationToolHandler } from "@/images/tool-events";
import { reportEventFailure } from "./diagnostics";
import type { Fragment } from "./transcript";

export type Phase = "idle" | "connecting" | "connected" | "ending" | "ended";
export interface ViewState {
  readonly phase: Phase;
  readonly image: DisplayedImage | null;
  readonly fragments: ReadonlyArray<Fragment>;
  readonly error: string | null;
  readonly notice: string | null;
  readonly saveNotice?: string;
  readonly audioBlocked: boolean;
}
export const initialState: ViewState = {
  phase: "idle",
  image: null,
  fragments: [],
  error: null,
  notice: null,
  audioBlocked: false,
};
export type Signal =
  | { type: "phase"; phase: Phase }
  | { type: "transcript"; event: TranscriptDelta }
  | { type: "error"; message: string }
  | { type: "notice"; message: string }
  | { type: "saveNotice"; message: string }
  | { type: "audio"; blocked: boolean };
export interface Controls {
  readonly end: () => void;
  readonly play: () => void;
  readonly demoShowImage?: (number: ImageNumber) => void;
}
export interface ConnectionOptions {
  readonly mode: SessionMode;
  readonly emit: (signal: Signal) => void;
  readonly controls: (controls: Controls) => void;
  readonly audio: HTMLAudioElement;
}
export class ConnectionError extends Data.TaggedError("ConnectionError")<{
  message: string;
}> {}
export class Signaling extends Context.Service<
  Signaling,
  {
    readonly exchange: (
      sdp: string,
      mode: SessionMode,
    ) => Effect.Effect<SessionAnswer, ConnectionError>;
  }
>()("Signaling") {}
const failure = (message: string) => new ConnectionError({ message });
export const SignalingLive = Layer.effect(
  Signaling,
  Effect.gen(function* () {
    const client = yield* HttpApiClient.make(ConsultantApi);
    return {
      exchange: (sdp: string, mode: SessionMode) =>
        client.live.create({ payload: { sdp, mode } }).pipe(
          Effect.mapError((error) => {
            switch (error._tag) {
              case "ParticipantAccessError":
              case "ParticipantLookupError":
              case "AuthenticationError":
              case "AuthenticationUnavailableError":
              case "SessionError":
                return failure(error.message);
              case "SchemaError":
                return failure(
                  "The server returned an invalid Live session answer.",
                );
              case "HttpClientError":
                if (
                  error.response &&
                  (error.response.status < 200 || error.response.status >= 300)
                )
                  return failure(
                    `Session setup failed (HTTP ${error.response.status}).`,
                  );
                if (error.reason._tag === "DecodeError")
                  return failure("The server returned an unreadable response.");
                return failure(
                  "The server could not be reached. Check your connection and try again.",
                );
            }
          }),
          Effect.timeoutOrElse({
            duration: "30 seconds",
            orElse: () =>
              Effect.fail(
                failure("Session setup timed out. Please try again."),
              ),
          }),
        ),
    };
  }),
);

const boundary = <A>(operation: () => Promise<A>, message: string) =>
  Effect.tryPromise({ try: operation, catch: () => failure(message) });
const iceReady = (peer: RTCPeerConnection) =>
  Effect.callback<void>((resume) => {
    const check = () => {
      if (peer.iceGatheringState === "complete") resume(Effect.void);
    };
    peer.addEventListener("icegatheringstatechange", check);
    check();
    return Effect.sync(() =>
      peer.removeEventListener("icegatheringstatechange", check),
    );
  }).pipe(
    Effect.timeoutOrElse({
      duration: "10 seconds",
      orElse: () =>
        Effect.fail(failure("WebRTC could not gather connection candidates.")),
    }),
  );

export class Conversation extends Context.Service<
  Conversation,
  {
    readonly run: (
      options: ConnectionOptions,
    ) => Effect.Effect<void, ConnectionError, ImagePresenter>;
  }
>()("Conversation") {}

export const ConversationLive = Layer.effect(
  Conversation,
  Effect.gen(function* () {
    const signaling = yield* Signaling;
    const recorder = yield* TranscriptRecorder;
    return {
      run: ({ emit, controls, audio, mode }: ConnectionOptions) =>
        Effect.scoped(
          Effect.gen(function* () {
            // View-bound state belongs to this run, not the app-lifetime Layer.
            const launch = yield* FiberSet.makeRuntime();
            const recording = yield* recorder.begin( (message) => emit({ type: "saveNotice", message })).pipe(Effect.mapError((e) => failure(e.message)));
            yield* Effect.addFinalizer(() => recording.close);
            const presenter = yield* ImagePresenter;
            if (
              !navigator.mediaDevices?.getUserMedia ||
              !window.RTCPeerConnection
            ) {
              return yield* failure(
                "Voice requires a WebRTC browser on HTTPS or localhost with microphone access.",
              );
            }
            const done = yield* Deferred.make<void>();
            const ready = yield* Deferred.make<void>();

            let finishing = false;
            let started = false;
            let finalized = false;
            let closing = false;
            let closeTimer: ReturnType<typeof setTimeout> | undefined;
            const peer = yield* Effect.acquireRelease(
              Effect.try({
                try: () => new RTCPeerConnection(),
                catch: () =>
                  failure("Could not initialize WebRTC in this browser."),
              }),
              (peer) =>
                Effect.sync(() => {
                  closing = true;
                  clearTimeout(closeTimer);
                  peer.close();
                  audio.pause();
                  audio.srcObject = null;
                }),
            );
            // getUserMedia cannot be aborted. Stop a late-granted stream if the scope was cancelled.
            const microphone = yield* Effect.acquireRelease(
              Effect.callback<MediaStream, ConnectionError>((resume) => {
                let cancelled = false;
                void navigator.mediaDevices
                  .getUserMedia({
                    audio: { echoCancellation: true, noiseSuppression: true },
                  })
                  .then(
                    (stream) => {
                      if (cancelled)
                        stream.getTracks().forEach((track) => track.stop());
                      else resume(Effect.succeed(stream));
                    },
                    (error: unknown) =>
                      resume(
                        Effect.fail(
                          failure(
                            microphoneErrorMessage(error, window.location.origin),
                          ),
                        ),
                      ),
                  );
                return Effect.sync(() => {
                  cancelled = true;
                });
              }).pipe(Effect.interruptible),
              (stream) =>
                Effect.sync(() =>
                  stream.getTracks().forEach((track) => track.stop()),
                ),
            );
            microphone
              .getAudioTracks()
              .forEach((track) => peer.addTrack(track, microphone));
            const events = yield* Effect.acquireRelease(
              Effect.sync(() => peer.createDataChannel("oai-events")),
              (channel) =>
                Effect.sync(() => {
                  closing = true;
                  channel.close();
                }),
            );
            const settle = () => {
              Effect.runSync(Deferred.succeed(done, undefined));
            };
            const fail = (message: string) => {
              if (closing) return;
              emit({ type: "error", message });
              settle();
            };
            const send = (event: object) =>
              Effect.try({
                try: () => events.send(JSON.stringify(event)),
                catch: () =>
                  failure(
                    "Could not send a Live command. The connection may have closed.",
                  ),
              });
            const endConversation = () => {
              if (finishing || closing || finalized) return;
              finishing = true;
              emit({ type: "phase", phase: "ending" });
              // Keep microphone and event channel alive until session.closed drains final fragments.
              launch(
                send({ type: "session.close" }).pipe(
                  Effect.catch((error) => Effect.sync(() => fail(error.message))),
                ),
              );
              closeTimer = setTimeout(
                () => fail("Live did not confirm completion within 15 seconds. The transcript may be incomplete."),
                15_000,
              );
            };
            const idle = createInactivityPolicy();
            const meter = yield* audioActivity(microphone, audio);
            meter.resume();
            let toolsBusy = false;
            let lastPoll = performance.now();
            const poll = setInterval(() => {
              const now = performance.now();
              // A suspended/background-throttled browser has not measured the gap.
              if (now - lastPoll > 3000) idle.activity();
              lastPoll = now;
              if (!started || finishing || closing || finalized) return;
              const action = idle.tick(now, { ...meter.sample(), busy: toolsBusy });
              if (action === "end") endConversation();
              if (action === "check") launch(send({
                type: "session.commentary.append", delegation_id: null,
                content: "There has been a minute of measured silence. Briefly ask whether the listener is still there, in the resolved conversation language. Say you will end the call if there is no response in another minute, then pause and listen. Do not call a tool for this check-in.",
              }).pipe(Effect.catch(() => Effect.sync(() => idle.activity()))));
            }, 250);
            const interaction = () => idle.activity();
            window.addEventListener("pointerdown", interaction);
            window.addEventListener("keydown", interaction);
            yield* Effect.addFinalizer(() => Effect.sync(() => {
              clearInterval(poll);
              window.removeEventListener("pointerdown", interaction);
              window.removeEventListener("keydown", interaction);
            }));
            const handleToolEvent = yield* makeConversationToolHandler({
              send,
              endConversation: () => idle.requestEnd(performance.now()),
              busy: (busy) => { toolsBusy = busy; },
              active: () => !finishing && !closing && !finalized,
              notice: (message) => emit({ type: "notice", message }),
            }).pipe(Effect.provideService(ImagePresenter, presenter));
            const play = () => {
              meter.resume();
              return launch(
                boundary(
                  () => audio.play(),
                  "Audio playback needs a tap.",
                ).pipe(
                  Effect.match({
                    onFailure: () => emit({ type: "audio", blocked: true }),
                    onSuccess: () => emit({ type: "audio", blocked: false }),
                  }),
                ),
              );
            };
            peer.ontrack = ({ track }) => {
              if (closing) return;
              audio.srcObject = new MediaStream([track]);
              play();
            };
            peer.onconnectionstatechange = () => {
              if (import.meta.env.DEV)
                console.debug("[Live WebRTC]", peer.connectionState);
              if (
                peer.connectionState === "failed" ||
                peer.connectionState === "disconnected"
              ) {
                fail(
                  "The voice connection was lost. The transcript received so far is below; the final words may be missing.",
                );
              }
            };
            events.onclose = () => {
              if (!finalized && !closing)
                fail(
                  "Disconnected before Live confirmed completion. The transcript may be incomplete.",
                );
            };
            events.onerror = () =>
              fail(
                "The Live event channel failed. The transcript received so far is preserved.",
              );
            const greetingId = crypto.randomUUID();
            const receive = (data: unknown) =>
              Effect.gen(function* () {
                const value = yield* Schema.decodeUnknownEffect(
                  Schema.fromJsonString(Schema.Unknown),
                )(data);
                const envelope =
                  yield* Schema.decodeUnknownEffect(EventEnvelope)(value);
                if (import.meta.env.DEV)
                  console.debug("[Live event]", envelope.type); // Never log SDP, instructions, or transcript content.
                switch (envelope.type) {
                  case "session.started": {
                    yield* Schema.decodeUnknownEffect(Started)(value);
                    if (started || finishing) break;
                    started = true;
                    yield* Deferred.succeed(ready, undefined);
                    emit({ type: "phase", phase: "connected" });
                    yield* send({
                      type: "session.instructions.append",
                      event_id: greetingId,
                      delegation_id: null,
                      content: InterviewModes[mode].openingInstruction,
                    });
                    break;
                  }
                  case "session.instructions.appended": {
                    const ack =
                      yield* Schema.decodeUnknownEffect(Acknowledgment)(value);
                    if (ack.client_event_id === greetingId && !finishing)
                      yield* send({
                        type: "session.commentary.append",
                        delegation_id: null,
                        content:
                          "Begin the conversation now, following the introduction instructions provided.",
                      });
                    break;
                  }
                  case "session.input_transcript.delta":
                  case "session.output_transcript.delta":
                    {
                      const event = yield* Schema.decodeUnknownEffect(TranscriptDelta)(value);
                      if (event.type === "session.input_transcript.delta") idle.activity();
                      yield* recording.append(event).pipe(Effect.mapError((error) => failure(error.message)));
                      emit({ type: "transcript", event });
                    }
                    break;
                  case "session.closed": {
                    const closed =
                      yield* Schema.decodeUnknownEffect(Closed)(value);
                    finalized = true;
                    if (closed.reason !== "close_requested")
                      emit({
                        type: "notice",
                        message: `Live ended the session (${closed.reason.replaceAll("_", " ")}).`,
                      });
                    settle();
                    break;
                  }
                  case "error": {
                    const event =
                      yield* Schema.decodeUnknownEffect(LiveError)(value);
                    emit({
                      type: "notice",
                      message: `Live reported: ${event.error.message}`,
                    });
                    break;
                  }
                  case "response.event":
                    yield* handleToolEvent(value);
                    break;
                  // Unknown events are expected as the API evolves. No Realtime response/turn assumptions.
                }
              });
            events.onmessage = ({ data }: MessageEvent<unknown>) => {
              if (closing) return;
              launch(
                receive(data).pipe(
                  Effect.catch((error) =>
                    Effect.sync(() => {
                      if (error instanceof ConnectionError) {
                        fail(error.message);
                        return;
                      }
                      emit({
                        type: "notice",
                        message: reportEventFailure(data, error),
                      });
                    }),
                  ),
                ),
              );
            };
            controls({
              play: () => {
                play();
              },
              end: endConversation,
            });
            yield* Effect.raceFirst(
              Effect.gen(function* () {
                const offer = yield* boundary(
                  () => peer.createOffer(),
                  "Could not create a WebRTC offer.",
                );
                yield* boundary(
                  () => peer.setLocalDescription(offer),
                  "Could not prepare the microphone connection.",
                );
                yield* iceReady(peer);
                const sdp = peer.localDescription?.sdp;
                if (!sdp)
                  return yield* failure(
                    "WebRTC did not produce a connection offer.",
                  );
                const answer = yield* signaling.exchange(sdp, mode);
                yield* recording.bind(answer.conversation).pipe(Effect.mapError((e) => failure(e.message)));

                yield* boundary(
                  () =>
                    peer.setRemoteDescription({
                      type: "answer",
                      sdp: answer.transport.sdp,
                    }),
                  "OpenAI's WebRTC answer could not be applied.",
                );
                // HTTP already started the session. Never send session.start; response.create is only used to continue delegated tool work.
                yield* Deferred.await(ready).pipe(
                  Effect.timeoutOrElse({
                    duration: "20 seconds",
                    orElse: () =>
                      Effect.fail(
                        failure(
                          "OpenAI did not confirm that the Live session started.",
                        ),
                      ),
                  }),
                );
              }),
              Deferred.await(done),
            );
            yield* Deferred.await(done);
          }),
        ).pipe(
          Effect.ensuring(
            Effect.sync(() => emit({ type: "phase", phase: "ended" })),
          ),
        ),
    };
  }),
);
