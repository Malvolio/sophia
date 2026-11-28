import { expect, it, vi } from "vitest";
import { Schema } from "effect";
import { reportEventFailure } from "@web/consultation/diagnostics";

it("logs event identity and validation paths without payload contents", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const event = { type: "response.event", event_id: "event_test", delegation_id: "delegation_test", event: {
    type: "response.output_item.done", item: { arguments: "private transcript and secret" },
  } };
  const invalid = Schema.decodeUnknownResult(Schema.Struct({ event: Schema.Struct({ response_id: Schema.String }) }))(event);
  expect(invalid._tag).toBe("Failure");
  if (invalid._tag === "Failure") {
    const notice = reportEventFailure(JSON.stringify(event), invalid.failure);
    expect(notice).toContain("Live tool event (response.output_item.done)");
    expect(notice).not.toContain("transcript may have a gap");
    expect(warn).toHaveBeenCalledWith("[Live event rejected]", expect.objectContaining({
      nestedType: "response.output_item.done", eventId: "event_test",
      validation: [{ path: "event.response_id", problem: "MissingKey" }],
    }));
    expect(JSON.stringify(warn.mock.calls)).not.toContain("private transcript and secret");
  }
  warn.mockRestore();
});
