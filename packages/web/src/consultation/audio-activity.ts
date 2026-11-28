import { Effect } from "effect";

/** Optional browser boundary. Failure disables automatic idle closure, not voice. */
export const audioActivity = (microphone: MediaStream, audio: HTMLAudioElement) => Effect.gen(function* () {
  const context = yield* Effect.acquireRelease(
    Effect.try(() => new AudioContext()),
    (context) => Effect.promise(() => context.close()).pipe(Effect.ignore),
  );
  const meter = (stream: MediaStream) => {
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const values = new Float32Array(analyser.fftSize);
    return { source, analyser, active: () => {
      analyser.getFloatTimeDomainData(values);
      let energy = 0;
      for (const value of values) energy += value * value;
      // Conservative threshold: background noise delays hangup rather than causing it.
      return Math.sqrt(energy / values.length) > 0.003;
    } };
  };
  const input = yield* Effect.try(() => meter(microphone));
  let output: ReturnType<typeof meter> | undefined;
  let remote: MediaStream | undefined;
  yield* Effect.addFinalizer(() => Effect.sync(() => {
    input.source.disconnect(); input.analyser.disconnect();
    output?.source.disconnect(); output?.analyser.disconnect();
  }));
  return {
    resume: () => { void context.resume().catch(() => {}); },
    sample: () => {
      // This method is a Web Audio boundary; any device/browser failure is fail-open.
      try {
        if (audio.srcObject instanceof MediaStream && remote !== audio.srcObject) {
          output?.source.disconnect(); output?.analyser.disconnect();
          remote = audio.srcObject; output = meter(remote);
        }
        const healthy = (stream: MediaStream) => stream.getAudioTracks().some(t => t.readyState === "live" && t.enabled && !t.muted);
        const reliable = context.state === "running" && !!output && !!remote && healthy(microphone) && healthy(remote) && !audio.paused && !audio.muted && audio.volume > 0;
        return { reliable, input: reliable && input.active(), output: reliable && output!.active() };
      } catch { return { reliable: false, input: false, output: false }; }
    },
  };
}).pipe(Effect.catch(() => Effect.succeed({
  resume: () => {}, sample: () => ({ reliable: false, input: false, output: false }),
})));
