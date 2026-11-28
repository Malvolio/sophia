import type { SendEmail } from "@cloudflare/workers-types";
import { Context, Data, Effect, Layer, Schema } from "effect";
import { withCause } from "@shared/diagnostics";
export class FeedbackEmailError extends Data.TaggedError("FeedbackEmailError")<{ message: string }> {}
export interface FeedbackEmailMessage { readonly subject: string; readonly text: string }
export class FeedbackEmail extends Context.Service<FeedbackEmail, {
  send: (message: FeedbackEmailMessage) => Effect.Effect<"sent" | "skipped", FeedbackEmailError>;
}>()("FeedbackEmail") {}
/** Selected explicitly by the Bun composition roots; no binding or email configuration required. */
export const FeedbackEmailBun = Layer.succeed(FeedbackEmail, { send: () => Effect.succeed("skipped") });
const EmailBinding = Schema.declare<Pick<SendEmail, "send">>((value): value is Pick<SendEmail, "send"> =>
  typeof value === "object" && value !== null && "send" in value && typeof value.send === "function");
export const EmailAddress = Schema.String.check(Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/));
const EmailConfig = Schema.Struct({ SOPHIA_EMAIL: EmailBinding, SOPHIA_FEEDBACK_TO: EmailAddress, SOPHIA_FEEDBACK_FROM: EmailAddress });
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
export const feedbackEmailCloudflare = (bindings: unknown) => Layer.effect(FeedbackEmail, Effect.gen(function* () {
  const config = yield* Schema.decodeUnknownEffect(EmailConfig)(bindings).pipe(
    Effect.mapError((cause) => withCause(new FeedbackEmailError({ message: `Invalid Sophia email configuration (SOPHIA_EMAIL, SOPHIA_FEEDBACK_TO, SOPHIA_FEEDBACK_FROM): ${cause.message}` }), cause)),
  );
  return { send: (message: FeedbackEmailMessage) => Effect.tryPromise({
    try: () => config.SOPHIA_EMAIL.send({ from: { email: config.SOPHIA_FEEDBACK_FROM, name: "Sophia" },
      to: config.SOPHIA_FEEDBACK_TO, subject: message.subject, text: message.text, html: `<pre>${escapeHtml(message.text)}</pre>` }),
    catch: (cause) => withCause(new FeedbackEmailError({ message: "Could not send Sophia feedback email." }), cause),
  }).pipe(Effect.as("sent" as const)) };
}));
