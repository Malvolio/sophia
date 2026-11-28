import { BrowserAuthLive, BrowserAuthDemo } from "@/auth/service";
import { Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { ConversationLive, SignalingLive } from "@/consultation/connection";
import { ConversationDemo } from "@/consultation/demo";
import { TranscriptRecorderLive } from "@/consultation/recorder";

// The entry URL selects the explicit demo for this app lifetime, never as a fallback.
export const demoMode = new URLSearchParams(window.location.search).get("demo") === "1";
const services = Layer.mergeAll(SignalingLive, TranscriptRecorderLive).pipe(
  Layer.provide(FetchHttpClient.layer),
);
export const AppLayer = Layer.mergeAll(
  demoMode ? BrowserAuthDemo : BrowserAuthLive.pipe(Layer.provide(FetchHttpClient.layer)),
  services,
  (demoMode ? ConversationDemo : ConversationLive).pipe(Layer.provide(services)),
);
export const appRuntime = ManagedRuntime.make(AppLayer);

// React StrictMode and route remounts do not own this runtime. A module replacement does.
if (import.meta.hot) import.meta.hot.dispose(() => appRuntime.dispose());
