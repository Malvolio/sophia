import { safeReturnTo } from "./guard";
import { useState } from "react";
import { Effect } from "effect";
import { useOwnedAction } from "@/runtime/useOwnedAction";
import { BrowserAuth } from "./service";
import { Button } from "@/components/ui/button";
export function LogoutButton() {
  const run = useOwnedAction();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const logout = () => {
    setBusy(true); setError(undefined);
    run(Effect.gen(function* () {
      const auth = yield* BrowserAuth;
      yield* auth.signOut;
      // Full navigation ends the voice connection and clears app-lifetime state.
      const returnTo = safeReturnTo(window.location.pathname + window.location.search + window.location.hash);
      window.location.assign(`/sign-in?returnTo=${encodeURIComponent(returnTo)}`);
    }).pipe(Effect.catch((e) => Effect.sync(() => setError(e.message))), Effect.ensuring(Effect.sync(() => setBusy(false)))));
  };
  return <div className="p-4 text-right"><Button onClick={logout} disabled={busy}>{busy ? "Logging out…" : "Log out"}</Button>{error && <p role="alert">{error}</p>}</div>;
}
