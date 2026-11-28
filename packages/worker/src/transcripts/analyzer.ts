import { Context, Effect, Layer } from "effect";
import { LanguageModel, type Prompt } from "effect/ai";
import { TranscriptError } from "@shared/transcripts";
import { reportFailure, withCause } from "@shared/diagnostics";
import type { ResultsSchema } from "../interview/mode";

export interface SummaryRequest {
  readonly prompt: Prompt.RawInput;
  readonly schema: ResultsSchema;
  readonly objectName: string;
}
/** Shared LLM boundary: the mode supplies instructions/schema, the LLM interprets. */
export class SummaryModel extends Context.Service<SummaryModel, {
  generate: (request: SummaryRequest) => Effect.Effect<string, TranscriptError>;
}>()("SummaryModel") {}
export const SummaryModelLive = Layer.effect(SummaryModel, Effect.gen(function* () {
  const model = yield* LanguageModel.LanguageModel;
  return { generate: Effect.fn("SummaryModel.generate")(function* (request: SummaryRequest) {
    const result = yield* model.generateObject(request);
    if (result.finishReason !== "stop") return yield* new TranscriptError({ message: "Summary was incomplete." });
    return result.text;
  }, Effect.timeout("90 seconds"), Effect.tapError(reportFailure("SummaryModel.generate")),
  Effect.mapError((cause) => withCause(new TranscriptError({ message: "Summary failed; transcripts remain pending." }), cause))) };
}));
