import { ConversationId } from "@shared/transcripts";
import { reportFailure } from "@shared/diagnostics";
import { Config, Effect, Schema } from "effect";
import { PgClient } from "@effect/sql-pg";
import { resetSummary } from "../packages/worker/src/transcripts/summarizer";

const program = Effect.gen(function* () {
  const id = yield* Schema.decodeUnknownEffect(ConversationId)(process.argv[2]);
  const url = yield* Config.Redacted("DATABASE_URL");
  const reset = yield* resetSummary(id).pipe(Effect.provide(PgClient.layer({ url, prepare: false })));
  yield* Effect.sync(() => console.log(reset ? "Summary reset to pending. The next summarizer run will process it." : "No unfinished pitch summary found; nothing changed."));
});
await Effect.runPromise(program.pipe(Effect.tapError(reportFailure("Summary.reset")), Effect.catch(() => Effect.sync(() => {
  console.error("Reset failed. Usage: bun run pitch:reset <conversation UUID>. Check DATABASE_URL and logs.");
  process.exitCode = 1;
}))));
