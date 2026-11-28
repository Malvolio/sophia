import { expect, it } from "vitest";
import { createInactivityPolicy } from "@web/consultation/inactivity";
const quiet = { reliable: true, input: false, output: false, busy: false };
it("checks after a quiet minute, waits for audible check-in and another quiet minute", () => {
  const idle = createInactivityPolicy();
  expect(idle.tick(0, quiet)).toBeUndefined();
  expect(idle.tick(59_999, quiet)).toBeUndefined();
  expect(idle.tick(60_000, quiet)).toBe("check");
  expect(idle.tick(120_000, quiet)).toBeUndefined(); // no check-in audio yet
  expect(idle.tick(121_000, { ...quiet, output: true })).toBeUndefined();
  expect(idle.tick(122_000, quiet)).toBeUndefined();
  expect(idle.tick(181_999, quiet)).toBeUndefined();
  expect(idle.tick(182_000, quiet)).toBe("end");
});
it("listener speech cancels a pending idle hangup", () => {
  const idle = createInactivityPolicy();
  idle.tick(0, quiet); idle.tick(60_000, quiet);
  idle.tick(61_000, { ...quiet, output: true });
  idle.tick(62_000, quiet);
  idle.tick(100_000, { ...quiet, input: true });
  expect(idle.tick(122_000, quiet)).toBeUndefined();
  expect(idle.tick(182_000, quiet)).toBe("check");
});
it("does not mistake pending work, failed monitoring, or interrupted measurement for silence", () => {
  for (const changed of [{ ...quiet, busy: true }, { ...quiet, reliable: false }, { ...quiet, output: true }]) {
    const idle = createInactivityPolicy();
    idle.tick(0, quiet);
    expect(idle.tick(60_000, changed)).toBeUndefined();
    expect(idle.tick(120_000, quiet)).toBeUndefined();
  }
  const idle = createInactivityPolicy();
  idle.tick(0, quiet); idle.activity();
  expect(idle.tick(120_000, quiet)).toBeUndefined();
});
it("explicit hangup waits for quiet and delegated work, with unavailable-meter fallback", () => {
  const idle = createInactivityPolicy();
  idle.requestEnd(0);
  expect(idle.tick(3000, { ...quiet, busy: true })).toBeUndefined();
  expect(idle.tick(4000, { ...quiet, output: true })).toBeUndefined();
  expect(idle.tick(5000, quiet)).toBeUndefined();
  expect(idle.tick(7000, quiet)).toBe("end");
  const fallback = createInactivityPolicy(); fallback.requestEnd(0);
  expect(fallback.tick(1999, { ...quiet, reliable: false })).toBeUndefined();
  expect(fallback.tick(2000, { ...quiet, reliable: false })).toBe("end");
});
it("bounds an explicit hangup even when noise or pending work prevents quiet", () => {
  for (const sample of [{ ...quiet, input: true }, { ...quiet, output: true }, { ...quiet, busy: true }]) {
    const idle = createInactivityPolicy();
    idle.requestEnd(0);
    expect(idle.tick(9999, sample)).toBeUndefined();
    expect(idle.tick(10000, sample)).toBe("end");
  }
});
