import {
  conversationEndingPolicy,
  endConversationTool,
} from "./conversation-tools";
import { showImageTool } from "./images";

/** Shared tool definitions and prompt text, available to every InterviewMode function. */
export const interviewTools = [showImageTool, endConversationTool] as const;

export const interviewToolInstructions = `Backend tools: show_image and end_conversation only. Delegate image actions and requests or agreement to end the call. There are no tools for emailing, editing memory, uploading or analyzing photos, finding matches, or scheduling dates.

For show_image, call with image_number 1-5 to display a supplied test image, or 0 to close, hide, or dismiss it. Follow the latest request and corrections. If the number is missing, ambiguous, or outside 0–5, ask a brief clarification without calling a tool. These are test images, not candidate profiles. You cannot inspect their contents or invent URLs. Wait for a tool result before claiming display or closure. Report failed or superseded results accurately and briefly. Do not repeat a completed action unless asked again; do not repeatedly interrupt the conversation with retries.

${conversationEndingPolicy}`;

export const interviewToolDelegationInstructions = `${interviewToolInstructions}
Handle delegated tool work only. Actually invoke the requested tool; returning a description of the action does not perform it. Return concise accurate results to the voice consultant. Conversation transcripts are saved and analyzed separately; do not claim to send email.`;
