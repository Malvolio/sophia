import { InterviewModes } from "../interview/modes";
import { Effect, FiberSet, Layer, Schema } from "effect";
import { ImagePresenter } from "@/images/presenter";
import { Conversation } from "./connection";
import { TranscriptDelta } from "@shared/live";

// Explicit UI demo, selected at the composition root. Never used as a Live fallback.
export const ConversationDemo = Layer.effect(Conversation, Effect.gen(function* () {
  return {
  run: ({ emit, controls, mode }) => Effect.scoped(Effect.gen(function* () {
    const presenter = yield* ImagePresenter;
    const launch = yield* FiberSet.makeRuntime();
    yield* Effect.callback<void>((resume) => {
    let index = 0;
    const fragments = InterviewModes[mode].demoFragments;
    emit({ type: "phase", phase: "connected" });
    const timer = setInterval(() => {
      const value = fragments[index++];
      if (!value) { clearInterval(timer); return; }
      const event = Schema.decodeUnknownSync(TranscriptDelta)(value);
      emit({ type: "transcript", event });
    }, 350);
    controls({ end: () => { emit({ type: "phase", phase: "ended" }); resume(Effect.void); }, play: () => {}, demoShowImage: (number) => { launch(presenter.show(number)); } });
    return Effect.sync(() => clearInterval(timer));
    });
  })),
  };
}));
