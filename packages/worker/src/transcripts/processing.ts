import { Effect } from "effect";
import type { AuthUserId } from "@shared/participant";
import { deliverFeedback, pendingFeedbackUsers } from "../interview/sophia/delivery";
import { pendingSummaryUsers, summarizeForUser } from "./summarizer";

/** Email dispatch follows the committed summary and can retry independently. */
export const processInterviews = (user?: typeof AuthUserId.Type) => summarizeForUser(user).pipe(
  Effect.tap(() => deliverFeedback(user)),
);
export const pendingInterviewUsers = Effect.gen(function* () {
  const summaries = yield* pendingSummaryUsers;
  const deliveries = yield* pendingFeedbackUsers;
  return [...new Set([...summaries, ...deliveries])];
});
