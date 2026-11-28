import type { IntroductionProps } from "./types";
export function PitchIntroduction({ state, labels }: IntroductionProps) {
 const active = state.phase === "connected";
 return (          <>
            <div role="status">
              <h1 id="title" className="font-serif text-[clamp(2.7rem,7vw,4.5rem)] leading-[1.1] tracking-tight text-teal-950">
                {state.phase === "idle" ? "Talk about Project Yente" : labels[state.phase]}
              </h1>
            </div>
            {state.phase !== "connecting" && state.phase !== "ending" && (
              <p className="mx-auto mt-6 max-w-md text-base leading-7 text-stone-600">
                {active ? "Speak normally. You can ask questions or interrupt at any time."
                  : state.phase === "ended" ? "Your transcript is below. Start a new conversation whenever you’re ready."
                  : "This is a pitch conversation with our AI. We’ll talk back and forth about what interests you. Press Start conversation to begin."}
              </p>
            )}
          </>
);
}
