import { Schema } from "effect";
import { Participant } from "../packages/shared/src/participant";
export const participantFixture = Schema.decodeUnknownSync(Participant)({
  id: "00000000-0000-4000-8000-000000000001", name: "Michael Lorton",
  client_id: "00000000-0000-4000-8000-000000000001", sophia_id: "00000000-0000-4000-8000-000000000001", pitchee_id: "00000000-0000-4000-8000-000000000001", pitch_prompt: "A Spanish speaking VC; reasonably technical but unfamiliar with dating. Speak Spanish unless asked for English.",
});
