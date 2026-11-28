import { PasswordSignIn } from "./PasswordSignIn";
import { signInErrorMessage, safeErrorCode } from "./errors";
import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { Effect } from "effect";
import { BrowserAuth } from "./service";
import { useOwnedAction } from "@/runtime/useOwnedAction";
import { Button } from "@/components/ui/button";

export function SignIn() {
  const { returnTo, error } = useSearch({ from: "/sign-in" });
  const run = useOwnedAction();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const signIn = () => {
    setBusy(true); setFailure(undefined);
    run(Effect.gen(function* () {
      const auth = yield* BrowserAuth;
      yield* auth.signIn(returnTo);
    }).pipe(Effect.catch((e) => Effect.sync(() => setFailure(e.message))), Effect.ensuring(Effect.sync(() => setBusy(false)))));
  };
  return <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center gap-6 p-8">
    <p className="text-sm uppercase tracking-widest">Project Yente</p>
    <h1 className="text-4xl font-semibold">Sign in to continue</h1>
    <p>Use your email and password or Google account to start a conversation.</p>
    {error && <div role="alert"><p>{signInErrorMessage(error)}</p><p className="mt-2 text-sm">Error code: <code>{safeErrorCode(error)}</code></p></div>}
    {failure && <p role="alert">{failure}</p>}
    <PasswordSignIn returnTo={returnTo} disabled={busy} />
    <Button onClick={signIn} disabled={busy}>{busy ? "Connecting…" : "Sign in with Google"}</Button>
  </main>;
}
