import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RegistryProvider } from "@effect/atom-react";
import { Effect, Layer, ManagedRuntime } from "effect";
import { App } from "@/consultation/App";
import { BrowserAuthDemo } from "@/auth/service";
import { Conversation } from "@/consultation/connection";
import { ConversationDemo } from "@/consultation/demo";
import { RuntimeContext } from "@/runtime/RuntimeContext";

// This factory is called by test setup, not by a React component or provider.
export function makeRuntimeHarness() {
  const counts = { acquired: 0, released: 0, started: 0, ended: 0 };
  const TestLayer = Layer.effect(Conversation, Effect.gen(function* () {
    const demo = yield* Conversation;
    yield* Effect.acquireRelease(
      Effect.sync(() => { counts.acquired++; }),
      () => Effect.sync(() => { counts.released++; }),
    );
    return {
      run: (options) => Effect.gen(function* () {
        counts.started++;
        yield* demo.run(options).pipe(Effect.ensuring(Effect.sync(() => { counts.ended++; })));
      }),
    } satisfies typeof Conversation.Service;
  })).pipe(Layer.provide(ConversationDemo));
  const runtime = ManagedRuntime.make(Layer.merge(TestLayer, BrowserAuthDemo));
  const host = document.createElement("div");
  document.body.append(host);
  let root: Root | undefined;
  const mount = () => {
    root = createRoot(host);
    root.render(<StrictMode><RuntimeContext.Provider value={runtime}><RegistryProvider><App mode="pitch" /></RegistryProvider></RuntimeContext.Provider></StrictMode>);
  };
  const unmount = () => { root?.unmount(); root = undefined; };
  return { counts, mount, unmount, dispose: async () => { unmount(); await runtime.dispose(); host.remove(); } };
}
