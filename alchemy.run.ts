import alchemy from "alchemy";
import type { Bindings } from "alchemy/cloudflare";
import { Worker, Assets, Hyperdrive, Queue, EmailSender, DurableObjectNamespace } from "alchemy/cloudflare";
import type { SummaryJob } from "./packages/worker/src/transcripts/queue";
import { Config, Effect, Redacted } from "effect";
import { webOrigin } from "./packages/shared/src/deployment";

const app = await alchemy("yente-live");
const authSecret = await Effect.runPromise(Config.Redacted("BETTER_AUTH_SECRET"));
const googleSecret = await Effect.runPromise(Config.Redacted("GOOGLE_CLIENT_SECRET"));
const database = await Effect.runPromise(Config.Redacted("DATABASE_URL"));
const authURL = await Effect.runPromise(Config.String("BETTER_AUTH_URL"));
if (authURL !== webOrigin) throw new Error(`Production BETTER_AUTH_URL must be ${webOrigin}`);
const googleClientId = await Effect.runPromise(Config.String("GOOGLE_CLIENT_ID"));
const authMode = await Effect.runPromise(Config.String("AUTH_MODE").pipe(Config.withDefault("sign-up")));
const sophiaFeedbackTo = await Effect.runPromise(Config.String("SOPHIA_FEEDBACK_TO"));
const sophiaFeedbackFrom = await Effect.runPromise(Config.String("SOPHIA_FEEDBACK_FROM"));
const hyperdrive = await Hyperdrive("auth-database", { origin: alchemy.secret(Redacted.value(database)), caching: { disabled: true } });
const telephoneEnabled = await Effect.runPromise(Config.Boolean("TELEPHONE_ENABLED").pipe(Config.withDefault(false)));
const telephoneBindings: Bindings = telephoneEnabled ? {
  TWILIO_ACCOUNT_SID: await Effect.runPromise(Config.String("TWILIO_ACCOUNT_SID")),
  TWILIO_AUTH_TOKEN: alchemy.secret(Redacted.value(await Effect.runPromise(Config.Redacted("TWILIO_AUTH_TOKEN")))),
  TWILIO_PHONE_NUMBER: await Effect.runPromise(Config.String("TWILIO_PHONE_NUMBER")),
  OPENAI_PROJECT_ID: await Effect.runPromise(Config.String("OPENAI_PROJECT_ID")),
  OPENAI_WEBHOOK_SECRET: alchemy.secret(Redacted.value(await Effect.runPromise(Config.Redacted("OPENAI_WEBHOOK_SECRET")))),
  TELEPHONE_PUBLIC_URL: webOrigin,
  TELEPHONE_MAX_CALL_SECONDS: await Effect.runPromise(Config.String("TELEPHONE_MAX_CALL_SECONDS").pipe(Config.withDefault("1800"))),
  TELEPHONE_MAX_ATTEMPTS: await Effect.runPromise(Config.String("TELEPHONE_MAX_ATTEMPTS").pipe(Config.withDefault("3"))),
  TELEPHONE_ACCOUNT_ATTEMPTS: await Effect.runPromise(Config.String("TELEPHONE_ACCOUNT_ATTEMPTS").pipe(Config.withDefault("10"))),
  TELEPHONE_CALLER_ATTEMPTS: await Effect.runPromise(Config.String("TELEPHONE_CALLER_ATTEMPTS").pipe(Config.withDefault("20"))),
  TELEPHONE_LOCK_SECONDS: await Effect.runPromise(Config.String("TELEPHONE_LOCK_SECONDS").pipe(Config.withDefault("900"))),
} : {};
const telephoneCalls = DurableObjectNamespace("telephone-calls", { className: "TelephoneCall", sqlite: true });
const key = await Effect.runPromise(Config.Redacted("OPENAI_API_KEY"));
const summaryDeadLetters = await Queue<SummaryJob>("summary-dead-letters");
const summaryQueue = await Queue<SummaryJob>("summary", { dlq: summaryDeadLetters });
export const worker = await Worker("consultant", {
  bundle: { tsconfig: "./packages/worker/tsconfig.json", loader: { ".md": "text" } },
  entrypoint: "./packages/worker/src/index.ts",
  crons: ["0 * * * *"],
  eventSources: [{ queue: summaryQueue, settings: { batchSize: 1, maxConcurrency: 4, maxRetries: 3, maxWaitTimeMs: 0, deadLetterQueue: summaryDeadLetters } }],
  compatibilityDate: "2026-09-19",
  compatibilityFlags: ["nodejs_compat"],
  bindings: { TELEPHONE_ENABLED: String(telephoneEnabled), TELEPHONE_CALLS: telephoneCalls, ...telephoneBindings, SOPHIA_EMAIL: EmailSender({ destinationAddress: sophiaFeedbackTo, allowedSenderAddresses: [sophiaFeedbackFrom] }), SOPHIA_FEEDBACK_TO: sophiaFeedbackTo, SOPHIA_FEEDBACK_FROM: sophiaFeedbackFrom, SUMMARY_QUEUE: summaryQueue, HYPERDRIVE: hyperdrive, BETTER_AUTH_URL: authURL, BETTER_AUTH_SECRET: alchemy.secret(Redacted.value(authSecret)), GOOGLE_CLIENT_ID: googleClientId, GOOGLE_CLIENT_SECRET: alchemy.secret(Redacted.value(googleSecret)), AUTH_MODE: authMode, OPENAI_API_KEY: alchemy.secret(Redacted.value(key)) },
  observability: { enabled: true, headSamplingRate: 1 },
  url: false,
});
export const frontend = await Worker("frontend", {
  entrypoint: "./packages/web/edge.ts",
  compatibilityDate: "2026-09-19",
  assets: { not_found_handling: "single-page-application", run_worker_first: ["/api", "/api/*"] },
  bindings: { API: worker, ASSETS: await Assets({ path: "./packages/web/dist" }) },
  domains: [new URL(webOrigin).hostname],
  url: false,
});
console.log({ frontend: webOrigin, api: `${webOrigin}/api` });
await app.finalize();
