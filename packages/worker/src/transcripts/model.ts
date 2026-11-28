import { Effect, Layer, Redacted, Schema } from "effect";
import { OpenAiClient, OpenAiLanguageModel } from "@effect/ai-openai";
import { HttpClient, HttpClientError } from "effect/http";
import { OpenAiConfig } from "../session";

const CompletedResponse = Schema.Struct({ status: Schema.Literal("completed"), error: Schema.optional(Schema.Null) });
/** RC.116's provider response schema omits top-level status. Retain our fail-closed
 * check at the HTTP boundary, while the official provider owns all AI encoding/decoding.
 */
const completedOnly = HttpClient.tap((response) => response.json.pipe(
  Effect.flatMap(Schema.decodeUnknownEffect(CompletedResponse)),
  Effect.mapError((cause) => new HttpClientError.HttpClientError({ reason: new HttpClientError.DecodeError({
    request: response.request, response, description: "Analysis response was not completed", cause: Redacted.make(cause),
  }) })),
));
/** Provider configuration is constructed once, outside application operations. */
export const SummaryLanguageModelLive = OpenAiLanguageModel.layer({ model: "gpt-5-mini", config: { store: false } }).pipe(
  Layer.provide(Layer.unwrap(Effect.map(OpenAiConfig, ({ key }) => OpenAiClient.layer({ apiKey: key, transformClient: completedOnly })))),
);
