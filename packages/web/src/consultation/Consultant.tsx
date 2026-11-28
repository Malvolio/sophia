import { InterviewModes } from "../interview/modes";
import { ImageRequestId } from "@shared/images";
import type { SessionMode } from "@shared/live";
import type { RefObject } from "react";
import { ImageNumber } from "@shared/images";
import { Button } from "@/components/ui/button";
import { ImagePanel } from "@/images/ImagePanel";
import type { ViewState } from "./connection";
import { Transcript } from "./TranscriptView";
import { ConnectingIndicator } from "./ConnectingIndicator";
import { VoiceSessionIndicator } from "./VoiceSessionIndicator";

export function Consultant({
  mode,
  state,
  demo,
  audioRef,
  start,
  end,
  play,
  imageResult,
  demoShowImage,
}: {
  mode: SessionMode;
  state: ViewState;
  demo: boolean;
  audioRef: RefObject<HTMLAudioElement | null>;
  demoShowImage: (number: typeof ImageNumber.Type) => void;
  imageResult: (id: ImageRequestId, success: boolean) => void;
  start: () => void;
  end: () => void;
  play: () => void;
}) {
  const presentation = InterviewModes[mode];
  const active = state.phase === "connected";
  const busy =
    state.phase === "connecting" || active || state.phase === "ending";
  const labels = {
    idle: presentation.idleLabel,
    connecting: <ConnectingIndicator />,
    connected: <VoiceSessionIndicator label={presentation.connectedLabel} />,
    ending: <><VoiceSessionIndicator label="Voice session active" /><span className="block text-sm">Finishing the conversation…</span></>,
    ended: "Conversation ended",
  };
  return (
    <main>
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-7 sm:px-10">
        <span className="font-serif text-xl tracking-tight text-teal-950">
          {presentation.assistantLabel}<span className="ml-1 text-teal-600">.</span>
        </span>
        <span className="text-[10px] font-medium uppercase tracking-[.2em] text-stone-500">
          {demo ? "UI demo · simulated" : presentation.badge}
        </span>
      </header>
      <section
        className={`conversation ${state.phase === "ended" || state.image ? "conversation-ended" : ""}`}
        aria-labelledby="title"
      >
        {!state.image && <presentation.Introduction state={state} labels={labels} />}
        {state.image && (
          <>
            <h1 id="title" className="sr-only">
              {presentation.name} image viewer
            </h1>
            <p role="status" className="text-xs font-medium text-teal-800">
              {labels[state.phase]}
            </p>
            <ImagePanel image={state.image} onResult={imageResult} />
          </>
        )}
        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          {!busy && (
            <Button onClick={start}>
              {state.phase === "ended"
                ? "Start a new conversation"
                : "Start conversation"}
            </Button>
          )}
          {busy && (
            <Button
              variant="outline"
              onClick={end}
              disabled={state.phase === "ending"}
            >
              {state.phase === "connecting"
                ? "Cancel"
                : state.phase === "ending"
                  ? "Finishing…"
                  : "End conversation"}
            </Button>
          )}
          {state.audioBlocked && busy && (
            <Button onClick={play}>Enable sound</Button>
          )}
        </div>
        {demo && active && (
          <div
            className="mt-5 flex flex-wrap justify-center gap-2"
            aria-label="Simulated image tool"
          >
            {ImageNumber.literals.map((number) => (
              <Button
                key={number}
                variant="outline"
                onClick={() => demoShowImage(number)}
              >
                {number === 0 ? "Close image" : `Image ${number}`}
              </Button>
            ))}
          </div>
        )}
        {!busy && (
          <p className="mt-5 text-xs text-stone-500">
            {demo
              ? "Simulated transcript. No microphone or OpenAI connection."
              : "Microphone required · Transcript saved automatically"}
          </p>
        )}
        {active && presentation.activeHint && (
          <p className="mt-5 text-xs text-stone-500">
            {presentation.activeHint}
          </p>
        )}
        {state.error && (
          <p
            role="alert"
            className="notice border-red-200 bg-red-50 text-red-900"
          >
            {state.error}
          </p>
        )}
        {state.notice && (
          <p
            role="status"
            className="notice border-amber-200 bg-amber-50 text-amber-950"
          >
            {state.notice}
          </p>
        )}
        {state.saveNotice && <p role="status" className="notice border-amber-200 bg-amber-50 text-amber-950">{state.saveNotice}</p>}
        <audio ref={audioRef} autoPlay playsInline />
      </section>
      {state.phase === "ended" && <Transcript fragments={state.fragments} assistantLabel={presentation.assistantLabel} filename={presentation.transcriptFilename} />}
      {presentation.footer && <footer className="mx-auto max-w-5xl px-6 py-8 text-center text-xs leading-6 text-stone-400">
        {presentation.footer}
      </footer>}
    </main>
  );
}
