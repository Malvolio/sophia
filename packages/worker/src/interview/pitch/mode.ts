import { withCause } from "@shared/diagnostics";
import {
  interviewToolDelegationInstructions,
  interviewTools,
} from "@shared/interview-tools";
import { PitchUpdates } from "@shared/pitch";
import { TranscriptError } from "@shared/transcripts";
import { Effect } from "effect";
import { Prompt } from "effect/ai";
import type { InterviewMode } from "../mode";
import {
  pitchConversationInstructions,
  pitchInstructions,
  pitchMemoryContext,
} from "./prompt";
import { applyUpdates, readMemory, type PitchMemoryStore } from "./store";
import { summarizerPrompt } from "./summary-prompt";

export const makePitchMode = (
  memory: typeof PitchMemoryStore.Service,
): InterviewMode<typeof PitchUpdates> => ({
  modeName: "pitch",
  summarizationEnabled: true,
  resultsSchema: PitchUpdates,
  resultObjectName: "pitch_updates",
  prepareConsultantPrompt: (user) =>
    memory.read(user.id).pipe(
      Effect.map((saved) => {
        const prompt = pitchInstructions(user, saved);
        return {
          instructions: pitchConversationInstructions(user, saved),
          initialContext: pitchMemoryContext(saved),
          delegationInstructions: `${prompt}\n${interviewToolDelegationInstructions}`,
          tools: interviewTools,
        };
      }),
    ),
  prepareSummarizerPrompt: (user, transcripts) =>
    readMemory(user).pipe(
      Effect.map(
        (memory): Prompt.RawInput => [
          summarizerPrompt,
          Prompt.userMessage({
            content: [
              Prompt.textPart({
                text: JSON.stringify({ history: transcripts, memory }),
              }),
            ],
          }),
        ],
      ),
      Effect.mapError((cause) =>
        withCause(
          new TranscriptError({
            message: "Could not prepare Pitch summarization.",
          }),
          cause,
        ),
      ),
    ),
  saveSummaryResults: (user, results, fromTranscripts) =>
    applyUpdates(user, results, fromTranscripts).pipe(
      Effect.mapError((cause) =>
        withCause(
          new TranscriptError({ message: "Could not save Pitch results." }),
          cause,
        ),
      ),
    ),
});
