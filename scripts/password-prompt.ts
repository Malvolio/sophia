import { emitKeypressEvents } from "node:readline";
import { Data, Effect, Redacted } from "effect";

export class PasswordPromptError extends Data.TaggedError("PasswordPromptError")<{ message: string }> {}

/** Terminal boundary: raw input is never echoed and terminal state is restored on every exit. */
export const readHiddenPassword = (message: string) => Effect.callback<Redacted.Redacted<string>, PasswordPromptError>((resume) => {
  const input = process.stdin;
  if (!input.isTTY) {
    resume(Effect.fail(new PasswordPromptError({ message: "No interactive terminal. Set AUTH_PASSWORD for non-interactive use." })));
    return;
  }
  const wasRaw = input.isRaw;
  const wasFlowing = input.readableFlowing === true;
  let value = "";
  emitKeypressEvents(input);
  input.setRawMode(true);
  input.resume();
  const complete = (result: Effect.Effect<Redacted.Redacted<string>, PasswordPromptError>) => { cleanup(); resume(result); };
  const cancel = () => complete(Effect.fail(new PasswordPromptError({ message: "Password entry cancelled." })));
  const keypress = (text: string | undefined, key: { name?: string; ctrl?: boolean; meta?: boolean }) => {
    if (key?.ctrl && (key.name === "c" || key.name === "d")) return cancel();
    if (key?.name === "return" || key?.name === "enter") return complete(Effect.succeed(Redacted.make(value)));
    if (key?.name === "backspace") value = Array.from(value).slice(0, -1).join("");
    else if (key?.ctrl && key.name === "u") value = "";
    else if (!key?.ctrl && !key?.meta && text && !/[\u0000-\u001f\u007f]/.test(text)) value += text;
  };
  input.on("keypress", keypress);
  input.once("end", cancel);
  input.once("error", cancel);
  process.once("SIGTERM", cancel);
  process.stderr.write(message);
  function cleanup() {
    value = "";
    input.off("keypress", keypress);
    input.off("end", cancel);
    input.off("error", cancel);
    process.off("SIGTERM", cancel);
    input.setRawMode(wasRaw ?? false);
    if (!wasFlowing) input.pause();
    process.stderr.write("\n");
  }
  return Effect.sync(cleanup);
});

export const promptPassword = Effect.gen(function* () {
  const password = yield* readHiddenPassword("New password: ");
  const length = Redacted.value(password).length;
  if (length < 8 || length > 128)
    return yield* Effect.fail(new PasswordPromptError({ message: "Password must contain between 8 and 128 characters." }));
  const confirmation = yield* readHiddenPassword("Confirm password: ");
  if (Redacted.value(password) !== Redacted.value(confirmation))
    return yield* Effect.fail(new PasswordPromptError({ message: "Passwords do not match. No password was changed." }));
  return password;
});
