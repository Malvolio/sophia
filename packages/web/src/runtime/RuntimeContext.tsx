import { createContext, useContext } from "react";
import type { ManagedRuntime } from "effect";
import type { BrowserAuth } from "@/auth/service";
import type { Conversation } from "@/consultation/connection";

// Depend only on the app-facing service so tests can supply a smaller TestLayer.
export type AppRuntime = ManagedRuntime.ManagedRuntime<Conversation | BrowserAuth, never>;
export const RuntimeContext = createContext<AppRuntime | null>(null);

export function useRuntime(): AppRuntime {
  const runtime = useContext(RuntimeContext);
  if (!runtime) throw new Error("useRuntime must be used within RuntimeContext.Provider");
  return runtime;
}
