import { endConversationTool } from "@shared/conversation-tools";
import { SophiaUpdates } from "@shared/sophia";
import { TranscriptError } from "@shared/transcripts";
import { withCause } from "@shared/diagnostics";
import { Effect } from "effect";
import { Prompt } from "effect/ai";
import type { InterviewMode } from "../mode";
import { applySophiaUpdates, readSophiaMemory, type SophiaMemoryStore } from "./store";
import { sophiaInstructions, sophiaMemoryContext } from "./prompt";
import { sophiaSummarizerPrompt } from "./summary-prompt";
export const makeSophiaMode = (memory: typeof SophiaMemoryStore.Service): InterviewMode<typeof SophiaUpdates> => ({
  modeName: "sophia", summarizationEnabled: true, resultsSchema: SophiaUpdates, resultObjectName: "sophia_updates",
  prepareConsultantPrompt: (user) => memory.read(user.id).pipe(Effect.map((saved) => ({
    instructions: sophiaInstructions(user.name, saved), initialContext: sophiaMemoryContext(saved),
    delegationInstructions: `${sophiaInstructions(user.name, saved)}\n${sophiaMemoryContext(saved)}`, tools: [endConversationTool],
  }))),
  prepareSummarizerPrompt: (user, transcripts) => readSophiaMemory(user).pipe(
    Effect.map((saved): Prompt.RawInput => [sophiaSummarizerPrompt, Prompt.userMessage({ content: [
      Prompt.textPart({ text: JSON.stringify({ history: transcripts, memory: saved }) }),
    ] })]),
    Effect.mapError((cause) => withCause(new TranscriptError({ message: "Could not prepare Sophia summary." }), cause)),
  ),
  saveSummaryResults: (user, results, sources) => applySophiaUpdates(user, results, sources).pipe(
    Effect.mapError((cause) => withCause(new TranscriptError({ message: "Could not save Sophia results." }), cause)),
  ),
});
