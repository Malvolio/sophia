import type { ConsultantPrompt } from "./interview/mode";
export const sessionConfiguration = (prompt: ConsultantPrompt) => ({
  model: "gpt-live-1", instructions: prompt.instructions,
  input: prompt.initialContext === undefined ? [] : [{
    type: "message", role: "developer", content: [{ type: "input_text", text: prompt.initialContext }],
  }], store: false,
  audio: { output: { voice: "marin" } },
  delegation: { type: "responses", responses: {
    model: "gpt-5.6-luna", instructions: prompt.delegationInstructions,
    tools: prompt.tools, tool_choice: "auto", parallel_tool_calls: false,
  } },
  client: { data_channel: {
    allowed_client_events: ["session.instructions.append", "session.commentary.append", "response.item.create", "response.create", "session.close"],
    allowed_server_events: "all",
  } },
});
