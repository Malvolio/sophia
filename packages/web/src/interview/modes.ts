import { SophiaIntroduction } from "./SophiaIntroduction";
import { participantAccessError } from "@shared/participant";
import { pitchOpeningInstruction } from "./pitch-opening";
import type { InterviewModeName } from "@shared/interview";
import type { InterviewMode } from "./types";
import { PitchIntroduction } from "./PitchIntroduction";
import { MatchIntroduction } from "./MatchIntroduction";
export const InterviewModes: Record<InterviewModeName, InterviewMode> = {
 sophia: {
  name: "Sophia", openingInstruction: "Speak first now. Follow the session's opening instruction and saved language preferences; welcome the user to a conversation about Sophia's architecture, then pause and listen.",
  accessError: (user) => participantAccessError(user, "sophia"), Introduction: SophiaIntroduction, assistantLabel: "Sophia",
  idleLabel: "Conversations that build understanding", connectedLabel: "Connected · Listening", badge: "Architecture conversation",
  activeHint: "Explore the architecture, discuss your project, and share feedback.", footer: "An architecture you can talk to.", transcriptFilename: "sophia.txt",
  demoFragments: [
    { type: "session.output_transcript.delta", event_id: "sophia1", delta: "Hi, I'm Sophia. We can explore how conversation, interpretation, and durable memory work together. What would you like to discuss?", start_ms: 0, end_ms: 6000 },
  ],
 },
 pitch: {
  name: "Pitch", openingInstruction: pitchOpeningInstruction,
  accessError: (user) => participantAccessError(user, "pitch"), Introduction: PitchIntroduction, assistantLabel: "Project Yente",
  idleLabel: "An idea worth talking about", connectedLabel: "Connected", badge: "",
  activeHint: null, footer: null, transcriptFilename: "pitch.txt",
  demoFragments: [
      { type: "session.output_transcript.delta", event_id: "pitch1", delta: "Project Yente explores personal matchmaking through conversational AI. ", start_ms: 0, end_ms: 2000 },
      { type: "session.output_transcript.delta", event_id: "pitch2", delta: "The idea is to learn from real dates, not just profiles. What would you like to know?", start_ms: 2000, end_ms: 5000 },
    ],
 },
 match: {
  name: "Match",
  openingInstruction: "Speak first now in English. Naturally introduce yourself as an AI consultant who would like to learn about the person and what they hope to find in a partner. Welcome them with an open invitation to tell you a little about themselves, then pause and listen. For example: Hi, I'm your AI consultant. I'd love to get to know you and what you're looking for in a partner. Where would you like to begin?",
  accessError: (user) => participantAccessError(user, "match"), Introduction: MatchIntroduction, assistantLabel: "Consultant",
  idleLabel: "A little space to get to know you", connectedLabel: "Connected · Listening", badge: "Voice experiment",
  activeHint: "The AI can listen and speak at the same time.", footer: "A conversation, not a questionnaire.", transcriptFilename: "match.txt",
  demoFragments: [
      { type: "session.output_transcript.delta", event_id: "demo1", delta: "Hi, I'm your AI consultant. ", start_ms: 0, end_ms: 1400 },
      { type: "session.output_transcript.delta", event_id: "demo2", delta: "What brings you here?", start_ms: 1400, end_ms: 2300 },
      { type: "session.input_transcript.delta", event_id: "demo3", delta: "I'd like to meet someone ", start_ms: 2600, end_ms: 3500 },
      { type: "session.input_transcript.delta", event_id: "demo4", delta: "who enjoys the little things.", start_ms: 3500, end_ms: 4600 },
      { type: "session.output_transcript.delta", event_id: "demo5", delta: "What does that look like in your everyday life?", start_ms: 4900, end_ms: 6700 },
    ],
 },
};
