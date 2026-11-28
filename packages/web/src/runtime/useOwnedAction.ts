import { useCallback, useEffect, useRef } from "react";
import { Effect, Fiber } from "effect";
import { useRuntime, type AppRuntime } from "./RuntimeContext";
import type { ManagedRuntime } from "effect";

/** UI action fibers belong to the mounted view, not the shared runtime. */
export function useOwnedAction() {
  const runtime = useRuntime();
  const fibers = useRef(new Set<Fiber.Fiber<void>>());
  useEffect(() => () => {
    for (const fiber of fibers.current) runtime.runFork(Fiber.interrupt(fiber));
    fibers.current.clear();
  }, [runtime]);
  return useCallback((program: Effect.Effect<void, never, ManagedRuntime.ManagedRuntime.Services<AppRuntime>>) => {
    const fiber = runtime.runFork(Effect.yieldNow.pipe(Effect.andThen(program),
      Effect.ensuring(Effect.sync(() => { fibers.current.delete(fiber); }))));
    fibers.current.add(fiber);
  }, [runtime]);
}
