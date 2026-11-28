import { Schema } from "effect";

export const InterviewModeName = Schema.Literals(["pitch", "match", "sophia"]);
export type InterviewModeName = typeof InterviewModeName.Type;
