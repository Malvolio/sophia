import type { IntroductionProps } from "./types";
export function SophiaIntroduction({ state, labels }: IntroductionProps) {
  return <>
    <p role="status" className="mb-5 text-xs font-medium uppercase tracking-[.18em] text-teal-800">{labels[state.phase]}</p>
    <h1 id="title" className="font-serif text-[clamp(2.7rem,7vw,4.5rem)] leading-[1.1] tracking-tight text-teal-950">
      {state.phase === "ended" ? "A conversation to build on." : "Let's talk about Sophia."}
    </h1>
    <p className="mx-auto mt-6 max-w-md text-base leading-7 text-stone-600">
      {state.phase === "ended" ? "Your conversation is below, just as it unfolded."
        : "Explore the architecture behind conversations that learn over time. Discuss your project, ask questions, or share feedback."}
    </p>
    {state.phase === "idle" && <p className="mx-auto mt-4 max-w-md text-sm leading-6 text-stone-500">Your notes and feedback help the next conversation pick up where you left off.</p>}
  </>;
}
