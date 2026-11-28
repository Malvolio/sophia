import { expect, it } from "vitest";
import { Redacted } from "effect";
import { failureDetails, withCause } from "@shared/diagnostics";
import { TranscriptError } from "@shared/transcripts";


it("retains redacted causes without exposing SQL parameters, credentials, or transcript content", () => {
  const cause = Object.assign(new Error("secret-key and transcript"), { _tag: "SqlError", cause: { code: "23503", query: "private transcript" } });
  const error = withCause(new TranscriptError({ message: "Could not save." }), cause);
  expect(JSON.stringify(error)).not.toContain("secret-key");
  expect(JSON.stringify(error)).not.toContain("private transcript");
  expect(Redacted.isRedacted(error.cause)).toBe(true);
  expect(failureDetails(cause)).toMatchObject({ tag: "SqlError", code: "23503" });
  expect(JSON.stringify(failureDetails(cause))).not.toContain("private transcript");
});
