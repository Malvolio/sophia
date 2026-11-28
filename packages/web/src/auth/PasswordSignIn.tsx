import { useState } from "react";
import { Effect, Exit, Schema } from "effect";
import { BrowserAuth } from "./service";
import { safeReturnTo } from "./guard";
import { useOwnedAction } from "@/runtime/useOwnedAction";
import { Button } from "@/components/ui/button";

const Email = Schema.String.check(Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/));
const Password = Schema.RedactedFromValue(Schema.NonEmptyString);

export function PasswordSignIn({ returnTo, disabled }: { returnTo: string; disabled: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailInvalid, setEmailInvalid] = useState(false);
  const [passwordInvalid, setPasswordInvalid] = useState(false);
  const run = useOwnedAction();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const signIn = () => {
    if (busy || disabled) return;
    const decodedEmail = Schema.decodeUnknownExit(Email)(email);
    const decodedPassword = Schema.decodeUnknownExit(Password)(password);
    setEmailInvalid(Exit.isFailure(decodedEmail));
    setPasswordInvalid(Exit.isFailure(decodedPassword));
    setFailure(undefined);
    if (Exit.isFailure(decodedEmail) || Exit.isFailure(decodedPassword)) return;
    setBusy(true);
    run(Effect.gen(function* () {
      yield* (yield* BrowserAuth).signInEmail(decodedEmail.value, decodedPassword.value);
      yield* Effect.sync(() => window.location.assign(safeReturnTo(returnTo)));
    }).pipe(
      Effect.catch((error) => Effect.sync(() => setFailure(error.message))),
      Effect.ensuring(Effect.sync(() => { setPassword(""); setBusy(false); })),
    ));
  };
  return <form noValidate onSubmit={(event) => { event.preventDefault(); signIn(); }}>
    <fieldset disabled={disabled || busy} className="grid gap-4">
      <label className="grid gap-2">Email
        <input className="rounded border border-stone-300 p-3" type="email" autoComplete="username" required
          value={email} onChange={(event) => { setEmail(event.target.value); setEmailInvalid(false); }}
          aria-invalid={emailInvalid} aria-describedby={emailInvalid ? "sign-in-email-error" : undefined} />
      </label>
      {emailInvalid && <p id="sign-in-email-error" role="alert">Enter a valid email address.</p>}
      <label className="grid gap-2">Password
        <input className="rounded border border-stone-300 p-3" type="password" autoComplete="current-password" required
          value={password} onChange={(event) => { setPassword(event.target.value); setPasswordInvalid(false); }}
          aria-invalid={passwordInvalid} aria-describedby={passwordInvalid ? "sign-in-password-error" : undefined} />
      </label>
      {passwordInvalid && <p id="sign-in-password-error" role="alert">Enter your password.</p>}
      {failure && <p role="alert">{failure}</p>}
      <Button type="submit">{busy ? "Signing in…" : "Sign in with email"}</Button>
    </fieldset>
  </form>;
}
