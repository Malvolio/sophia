/** Pure policy, driven by measured audio rather than gaps in transcript delivery. */
export function createInactivityPolicy() {
  let quietSince: number | undefined;
  let checking = false;
  let heardCheck = false;
  let endingAt: number | undefined;
  return {
    activity() { quietSince = undefined; checking = false; heardCheck = false; },
    requestEnd(now: number) { endingAt ??= now; quietSince = undefined; },
    tick(now: number, sample: { reliable: boolean; input: boolean; output: boolean; busy: boolean }): "check" | "end" | undefined {
      // A confirmed explicit request must not wait forever for background noise,
      // lingering playback, or unrelated delegated work to become quiet.
      if (endingAt !== undefined && now - endingAt >= 10_000) return "end";
      if (sample.busy) { quietSince = undefined; return; }
      // Explicit user-requested hangup still works when audio metering is unavailable.
      if (endingAt !== undefined && !sample.reliable) return now - endingAt >= 2000 ? "end" : undefined;
      if (!sample.reliable) { quietSince = undefined; checking = false; heardCheck = false; return; }
      if (sample.input) { this.activity(); return; }
      if (sample.output) { quietSince = undefined; if (checking) heardCheck = true; return; }
      quietSince ??= now;
      if (endingAt !== undefined) return now - quietSince >= 2000 ? "end" : undefined;
      if (now - quietSince < 60_000) return;
      if (!checking) { checking = true; heardCheck = false; quietSince = undefined; return "check"; }
      // Never hang up if the check-in failed to produce observable audio.
      if (heardCheck) return "end";
    },
  };
}
