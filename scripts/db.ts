import { Config, Effect, Redacted } from "effect";

// Bun loads the project's .env. Pass the password separately so psql
// connection errors and process arguments cannot print it.
const program = Effect.gen(function* () {
  const url = yield* Config.Redacted("DATABASE_URL");
  const connection = yield* Effect.try(() => {
    const parsed = new URL(Redacted.value(url));
    const password = parsed.searchParams.get("password") ?? decodeURIComponent(parsed.password);
    parsed.password = "";
    parsed.searchParams.delete("password");
    return { address: parsed.toString(), password: Redacted.make(password) };
  });
  return yield* Effect.tryPromise({
    try: () => Bun.spawn(["psql", "--dbname", connection.address, ...process.argv.slice(2)], {
      env: { ...process.env, PGPASSWORD: Redacted.value(connection.password) },
      stdin: "inherit", stdout: "inherit", stderr: "inherit",
    }).exited,
    catch: () => new Error("Could not launch psql. Install the PostgreSQL command-line tools and ensure psql is on PATH."),
  });
});
process.exitCode = await Effect.runPromise(program.pipe(Effect.catch((error) => Effect.sync(() => {
  console.error(error instanceof Error && error.message.startsWith("Could not launch psql.")
    ? error.message : "Set DATABASE_URL in .env before opening the database shell.");
  return 1;
}))));
