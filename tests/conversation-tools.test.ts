import { expect, it } from "vitest";
import { Schema } from "effect";
import { EndConversationArguments, endConversationTool } from "../packages/shared/src/conversation-tools";
it("hangup accepts only an empty JSON object and advertises a strict object schema", () => {
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(EndConversationArguments), { onExcessProperty: "error" });
  expect(decode("{}")._tag).toBe("Some");
  for (const input of ['{"reason":"silence"}', "[]", "null", "1", '"bye"', "{"]) expect(decode(input)._tag).toBe("None");
  expect(endConversationTool.parameters).toMatchObject({ type: "object", properties: {}, required: [], additionalProperties: false });
});
