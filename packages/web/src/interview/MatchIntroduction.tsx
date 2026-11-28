import type { IntroductionProps } from "./types";
export function MatchIntroduction({ state, labels }: IntroductionProps) {
 const active = state.phase === "connected";
 return (          <>
            {!active && state.phase !== "ending" && <div
              className="orb"
              aria-hidden="true"
            >
              <span />
              <span />
              <span />
            </div>}
            <p
              className="mb-5 text-xs font-medium uppercase tracking-[.18em] text-teal-800"
              role="status"
            >
              {labels[state.phase]}
            </p>
            <h1
              id="title"
              className="font-serif text-[clamp(2.7rem,7vw,4.5rem)] leading-[1.1] tracking-tight text-teal-950"
            >
              {state.phase === "ended"
                ? "Thank you for sharing."
                : "Let's start with you."}
            </h1>
            <p className="mx-auto mt-6 max-w-md text-base leading-7 text-stone-600">
              {active
                ? "Make yourself comfortable. Talk naturally, take your time, and interrupt whenever you like."
                : state.phase === "ended"
                  ? "Your conversation is below, just as it unfolded."
                  : "Have a short conversation with our AI consultant about yourself and what you're looking for in a partner."}
            </p>
          </>
);
}
