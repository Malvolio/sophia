import type { AuthUserId, Participant } from "@shared/participant";
import {
  TranscriptError,
  type Segment,
  type TranscriptId,
} from "@shared/transcripts";
import { Effect, Schema } from "effect";
import type { Prompt } from "effect/ai";
import type { SqlClient } from "effect/sql";

export interface ConsultantPrompt {
  readonly instructions: string;
  /** Application-supplied context available when the voice session starts. */
  readonly initialContext?: string;
  readonly delegationInstructions: string;
  readonly tools: readonly {
    readonly type: "function";
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
    readonly strict: boolean;
  }[];
}
/** JSON object schemas with no ambient decoding/encoding dependencies. */
export type ResultsSchema = Schema.Codec<
  unknown,
  Record<string, unknown>,
  never,
  never
>;
export interface InterviewMode<
  S extends ResultsSchema,
  R = SqlClient.SqlClient,
> {
  /** Database mode discriminator, matching the shared mode name. */
  readonly modeName: string;
  readonly summarizationEnabled: boolean;
  readonly resultsSchema: S;
  readonly resultObjectName: string;
  readonly prepareConsultantPrompt: (
    user: Participant,
  ) => Effect.Effect<ConsultantPrompt, TranscriptError>;
  readonly prepareSummarizerPrompt: (
    user: typeof AuthUserId.Type,
    transcripts: readonly Segment[],
  ) => Effect.Effect<Prompt.RawInput, TranscriptError, R>;
  /** Called within the shared transaction after schema validation. The mode owns
   * provenance validation and supersession of its domain records. fromTranscripts
   * is the trusted set of stored transcript rows supplied in this attempt. */
  readonly saveSummaryResults: (
    user: typeof AuthUserId.Type,
    results: S["Type"],
    fromTranscripts: readonly (typeof TranscriptId.Type)[],
  ) => Effect.Effect<void, TranscriptError, R>;
}
/** The heterogeneous registry crosses a JSON boundary, never an asserted domain type.
 * The closure preserves the relationship between each schema and its typed writer. */
export const registerInterviewMode = <S extends ResultsSchema, R>(
  mode: InterviewMode<S, R>,
) => ({
  modeName: mode.modeName,
  summarizationEnabled: mode.summarizationEnabled,
  resultsSchema: mode.resultsSchema,
  resultObjectName: mode.resultObjectName,
  prepareConsultantPrompt: mode.prepareConsultantPrompt,
  prepareSummarizerPrompt: mode.prepareSummarizerPrompt,
  saveSummaryResults: (
    user: typeof AuthUserId.Type,
    json: string,
    fromTranscripts: readonly (typeof TranscriptId.Type)[],
  ) =>
    Schema.decodeUnknownEffect(Schema.fromJsonString(mode.resultsSchema), {
      onExcessProperty: "error",
    })(json).pipe(
      Effect.mapError(
        () =>
          new TranscriptError({
            message: "Summarizer returned invalid results.",
          }),
      ),
      Effect.flatMap((results) =>
        mode.saveSummaryResults(user, results, fromTranscripts),
      ),
    ),
});
export type RegisteredInterviewMode = ReturnType<
  typeof registerInterviewMode<ResultsSchema, SqlClient.SqlClient>
>;
