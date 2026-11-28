import { EndConversationArguments } from "@shared/conversation-tools";
import { Effect, Schema } from "effect";
import { ShowImageArguments } from "@shared/images";
import { EventEnvelope } from "@shared/live";
import { ImagePresenter } from "./presenter";

const ResponseId = Schema.NonEmptyString.pipe(Schema.brand("ResponseId"));
const DelegationId = Schema.NonEmptyString.pipe(Schema.brand("DelegationId"));
const CallId = Schema.NonEmptyString.pipe(Schema.brand("CallId"));
const Envelope = Schema.Struct({
  delegation_id: DelegationId,
  event: Schema.Unknown,
});
const Lifecycle = Schema.Struct({
  response: Schema.Struct({ id: ResponseId, status: Schema.String }),
});
const OutputItem = Schema.Struct({
  response_id: Schema.optional(ResponseId),
  item: Schema.Unknown,
});
const FunctionCall = Schema.Struct({
  type: Schema.Literal("function_call"),
  call_id: CallId,
  name: Schema.String,
  arguments: Schema.String,
});
type Batch = {
  delegation: typeof DelegationId.Type;
  calls: Array<typeof FunctionCall.Type>;
  finished: boolean;
};

// One handler per Live session. Responses events are wrapped in response.event;
// completed responses have empty output arrays, so retain completed output items.
export const makeConversationToolHandler = <E>(options: {
  send: (event: object) => Effect.Effect<void, E>;
  active: () => boolean;
  notice: (message: string) => void;
  endConversation?: () => void;
  busy?: (busy: boolean) => void;
}) =>
  Effect.gen(function* () {
    const presenter = yield* ImagePresenter;
    const scope = yield* Effect.scope;
    const batches = new Map<typeof ResponseId.Type, Batch>();
    const activeResponses = new Map<
      typeof DelegationId.Type,
      typeof ResponseId.Type
    >();
    const endingDelegations = new Set<typeof DelegationId.Type>();
    const pending = new Set<typeof DelegationId.Type>();
    const callsSeen = new Set<typeof CallId.Type>();
    const execute = (call: typeof FunctionCall.Type, delegation: typeof DelegationId.Type) =>
      Effect.gen(function* () {
        if (call.name === "end_conversation" && options.endConversation) {
          const args = Schema.decodeUnknownOption(Schema.fromJsonString(EndConversationArguments), { onExcessProperty: "error" })(call.arguments);
          if (args._tag === "None") return { status: "failed", error: "end_conversation takes an empty object." };
          endingDelegations.add(delegation);
          return { status: "ending", message: "Hangup accepted. Finish this backend response without more tools or spoken commentary." };
        }
        if (call.name !== "show_image")
          return { status: "failed", error: "Unknown tool." };
        const decoded = Schema.decodeUnknownOption(
          Schema.fromJsonString(ShowImageArguments),
          { onExcessProperty: "error" },
        )(call.arguments);
        if (decoded._tag === "None")
          return {
            status: "failed",
            error:
              "image_number must be an integer from 0 through 5 (0 closes the image).",
          };
        return yield* presenter.show(decoded.value.image_number);
      });
    return (value: unknown) =>
      Effect.gen(function* () {
        if (!options.active()) return;
        const envelope = yield* Schema.decodeUnknownEffect(Envelope)(value);
        const event = yield* Schema.decodeUnknownEffect(EventEnvelope)(
          envelope.event,
        );
        if (event.type === "response.created") {
          const { response } = yield* Schema.decodeUnknownEffect(Lifecycle)(
            envelope.event,
          );
          if (!batches.has(response.id)) {
            pending.add(envelope.delegation_id);
            options.busy?.(true);
            batches.set(response.id, {
              delegation: envelope.delegation_id,
              calls: [],
              finished: false,
            });
            activeResponses.set(envelope.delegation_id, response.id);
          }
        } else if (event.type === "response.output_item.done") {
          const output = yield* Schema.decodeUnknownEffect(OutputItem)(
            envelope.event,
          );
          const item = yield* Schema.decodeUnknownEffect(EventEnvelope)(
            output.item,
          );
          if (item.type !== "function_call") return;
          const call = yield* Schema.decodeUnknownEffect(FunctionCall)(
            output.item,
          );
          // Responses output-item events have no response_id; the outer delegation
          // identifies the response most recently started for that delegation.
          const responseId =
            output.response_id ?? activeResponses.get(envelope.delegation_id);
          const batch = responseId ? batches.get(responseId) : undefined;
          if (
            !batch ||
            batch.finished ||
            batch.delegation !== envelope.delegation_id ||
            callsSeen.has(call.call_id)
          )
            return;
          callsSeen.add(call.call_id);
          batch.calls.push(call);
        } else if (
          [
            "response.completed",
            "response.failed",
            "response.incomplete",
          ].includes(event.type)
        ) {
          const { response } = yield* Schema.decodeUnknownEffect(Lifecycle)(
            envelope.event,
          );
          const batch = batches.get(response.id);
          if (
            !batch ||
            batch.finished ||
            batch.delegation !== envelope.delegation_id
          )
            return;
          batch.finished = true;
          if (
            event.type !== "response.completed" ||
            response.status !== "completed"
          ) {
            pending.delete(envelope.delegation_id);
            endingDelegations.delete(envelope.delegation_id);
            options.busy?.(pending.size > 0);
            options.notice(
              "The tool request could not be completed. Please ask again.",
            );
            return;
          }
          if (batch.calls.length === 0) {
            pending.delete(envelope.delegation_id);
            options.busy?.(pending.size > 0);
            if (endingDelegations.delete(envelope.delegation_id)) options.endConversation?.();
            return;
          }
          // Scope owns the work: ending/disconnecting prevents late tool commands.
          yield* Effect.gen(function* () {
            for (const call of batch.calls) {
              if (!options.active()) return;
              const result = yield* execute(call, batch.delegation);
              if (!options.active()) return;
              yield* options.send({
                type: "response.item.create",
                event_id: crypto.randomUUID(),
                item: {
                  type: "function_call_output",
                  call_id: call.call_id,
                  output: JSON.stringify(result),
                },
              });
            }
            // All results precede a single continuation, even if the model emits multiple calls.
            if (options.active())
              yield* options.send({
                type: "response.create",
                event_id: crypto.randomUUID(),
              });
            // A successful hangup must not depend on another model response
            // arriving. Allow the normal continuation, then finish locally.
            if (endingDelegations.has(batch.delegation)) {
              yield* Effect.sleep("5 seconds");
              if (options.active() && endingDelegations.delete(batch.delegation)) {
                pending.delete(batch.delegation);
                options.busy?.(pending.size > 0);
                options.endConversation?.();
              }
            }
          }).pipe(
            Effect.catch(() =>
              Effect.sync(() => {
                pending.delete(batch.delegation);
                endingDelegations.delete(batch.delegation);
                options.busy?.(pending.size > 0);
                options.notice("Could not return the tool result to the voice agent. Use End conversation to hang up.");
              }),
            ),
            Effect.forkIn(scope),
          );
        }
      });
  });
