import type { InterviewModeName } from "@shared/interview";
import { openingInstructions } from "@shared/openings";
import { endConversationTool, conversationEndingPolicy } from "@shared/conversation-tools";
import type { ConsultantPrompt } from "../interview/mode";
import { sessionConfiguration } from "../instructions";

const telephoneInstructions = `This conversation takes place over an ordinary telephone call. The caller has already authenticated. Communicate entirely through speech. When asked to end, say a brief farewell and invoke end_conversation. If disconnection fails, ask the caller to hang up their telephone. The server controls time limits. Wait patiently during pauses; end_conversation is for an explicit request to end. Only end_conversation is available on this channel. When illustrating an idea, describe it verbally. The controller saves transcripts automatically; avoid claiming that saving or summarization has completed.`;
export const telephoneSession = (prompt: ConsultantPrompt, mode: InterviewModeName) => {
  const configuration = sessionConfiguration({
    ...prompt,
    instructions: `${prompt.instructions.replaceAll(conversationEndingPolicy, telephoneInstructions)}\n${telephoneInstructions}\nOpening instructions: ${openingInstructions[mode]}`,
    delegationInstructions: `${prompt.delegationInstructions.replaceAll(conversationEndingPolicy, telephoneInstructions)}\n${telephoneInstructions}`,
    tools: [endConversationTool],
  });
  return { ...configuration, type: "live", client: undefined };
};
