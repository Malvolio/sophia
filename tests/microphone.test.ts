import { expect, it } from "vitest";
import { microphoneErrorMessage } from "@web/consultation/microphone";
it("does not misdiagnose every NotAllowedError as a denied site prompt", () => {
  expect(microphoneErrorMessage(new DOMException("Permission denied by system", "NotAllowedError"), "http://localhost:5173")).toContain("operating system blocked");
  const denied = microphoneErrorMessage(new DOMException("Permission denied", "NotAllowedError"), "http://localhost:5173");
  expect(denied).toContain("http://localhost:5173");
  expect(denied).toContain("Permissions for localhost and 127.0.0.1 are separate");
});
it("distinguishes unavailable hardware from permissions", () => {
  expect(microphoneErrorMessage(new DOMException("", "NotFoundError"), "")).toContain("No microphone was found");
  expect(microphoneErrorMessage(new DOMException("", "NotReadableError"), "")).toContain("could not be opened");
});
