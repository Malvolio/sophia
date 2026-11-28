import { makeSophiaMode } from "./sophia/mode";
import { SophiaMemoryStore } from "./sophia/store";
import { Context, Effect, Layer } from "effect";
import type { InterviewModeName } from "@shared/interview";
import { registerInterviewMode, type RegisteredInterviewMode } from "./mode";
import { makePitchMode } from "./pitch/mode";
import { makeMatchMode } from "./match/mode";
import { MatchMemoryStore } from "./match/store";
import { PitchMemoryStore } from "./pitch/store";

export class InterviewModes extends Context.Service<InterviewModes,
  Readonly<Record<InterviewModeName, RegisteredInterviewMode>>
>()("InterviewModes") {}
export const InterviewModesLive = Layer.effect(InterviewModes, Effect.gen(function* () {
  const memory = yield* PitchMemoryStore;
  const matchMemory = yield* MatchMemoryStore;
  const sophiaMemory = yield* SophiaMemoryStore;
  return { sophia: registerInterviewMode(makeSophiaMode(sophiaMemory)), pitch: registerInterviewMode(makePitchMode(memory)), match: registerInterviewMode(makeMatchMode(matchMemory)) };
}));
