import type { SessionMode } from "@shared/live";
import { useEffect, useMemo, useRef } from "react";
import { useAtom } from "@effect/atom-react";
import { Effect, Fiber } from "effect";
import { Atom } from "effect/reactivity";
import { Consultant } from "./Consultant";
import { Conversation, initialState, type Controls, type Signal, type ViewState } from "./connection";
import { useRuntime } from "@/runtime/RuntimeContext";
import { ImagePresenter } from "@/images/presenter";
import { useImagePresenter } from "@/images/useImagePresenter";
import { appendFragment } from "./transcript";

function update(state: ViewState, signal: Signal): ViewState {
  switch (signal.type) {
    case "phase": return { ...state, phase: signal.phase, image: signal.phase === "ending" || signal.phase === "ended" ? null : state.image };
    case "transcript": return { ...state, fragments: appendFragment(state.fragments, signal.event) };
    case "error": return { ...state, error: signal.message };
    case "saveNotice": return { ...state, saveNotice: signal.message };
    case "notice": return { ...state, notice: signal.message };
    case "audio": return { ...state, audioBlocked: signal.blocked };
  }
}

export function App({ mode }: { mode: SessionMode }) {
  const runtime = useRuntime();
  const atom = useMemo(() => Atom.make(initialState), []);
  const [state, setState] = useAtom(atom);
  const images = useImagePresenter(setState);
  const audio = useRef<HTMLAudioElement>(null);
  const controls = useRef<Controls | null>(null);
  const running = useRef<Fiber.Fiber<void> | null>(null);
  const generation = useRef(0);
  const demo = useMemo(() => new URLSearchParams(window.location.search).get("demo") === "1", []);

  useEffect(() => {
    const leave = () => {
      generation.current++;
      if (running.current) runtime.runFork(Fiber.interrupt(running.current));
      running.current = null;
      controls.current = null;
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setState((s) => ({ ...s, phase: "ended", notice: "The page was left. The voice connection has ended." }));
    };
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", restored);
    return () => { window.removeEventListener("pagehide", leave); window.removeEventListener("pageshow", restored); leave(); };
  }, [runtime, setState]);

  const start = () => {
    if (running.current || !audio.current) return;
    const id = ++generation.current;
    const audioElement = audio.current;
    controls.current = null;
    setState({ ...initialState, phase: "connecting" });
    const emit = (signal: Signal) => { if (generation.current === id) setState((s) => update(s, signal)); };
    const program = Effect.gen(function* () {
      const conversation = yield* Conversation;
      yield* conversation.run({ mode, audio: audioElement, emit, controls: (next) => { if (generation.current === id) controls.current = next; } });
    }).pipe(
      Effect.provideService(ImagePresenter, images.presenter),
      Effect.catch((error) => Effect.sync(() => emit({ type: "error", message: error.message }))),
      Effect.catchDefect(() => Effect.sync(() => emit({ type: "error", message: "The browser could not complete the voice connection. Please try again." }))),
      Effect.ensuring(Effect.sync(() => {
        if (generation.current !== id) return;
        controls.current = null;
        running.current = null;
        emit({ type: "phase", phase: "ended" });
      })),
    );
    // fork starts on the next scheduler tick, so the handle exists even for immediate failures.
    running.current = runtime.runFork(Effect.yieldNow.pipe(Effect.andThen(program)));
  };
  const end = () => {
    if (state.phase === "connecting") {
      if (running.current) runtime.runFork(Fiber.interrupt(running.current));
    } else controls.current?.end();
  };
  return <Consultant mode={mode} state={state} demoShowImage={(number) => controls.current?.demoShowImage?.(number)} imageResult={images.result} demo={demo} audioRef={audio} start={start} end={end} play={() => controls.current?.play()} />;
}
