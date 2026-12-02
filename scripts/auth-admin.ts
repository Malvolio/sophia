import { setupTelephoneDatabase } from "../packages/worker/src/database/setup-telephone";
import { upgradeSophiaDatabase, SophiaUpgradeError } from "../packages/worker/src/database/upgrade-sophia";
import { setupSophiaDatabase } from "../packages/worker/src/database/setup-sophia";
import { MatchSetupError, setupMatchDatabase } from "../packages/worker/src/database/setup-match";
import { setupDatabase } from "../packages/worker/src/database/setup";
import { reportFailure } from "@shared/diagnostics";
import { Config, Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import type { SqlClient } from "effect/sql";
import { BunServices } from "@effect/platform-bun";
import { PgClient } from "@effect/sql-pg";
import { provisionParticipant } from "../packages/worker/src/participants/provision";

const administer = (operation: Effect.Effect<unknown, unknown, SqlClient.SqlClient>, message: string) =>
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL");
    yield* operation.pipe(Effect.provide(PgClient.layer({ url, prepare: false })));
    yield* Console.log(message);
  }).pipe(
    Effect.tapError(reportFailure("AuthAdministration")),
    Effect.catch((error) => Effect.gen(function* () {
      if (error instanceof MatchSetupError || error instanceof SophiaUpgradeError) yield* Console.error(error.message);
      yield* Console.error("Authentication administration failed. Check DATABASE_URL, database setup, and command arguments.");
      yield* Effect.sync(() => { process.exitCode = 1; });
    })),
  );

const modeFlag = (name: string) => Flag.ChoiceWithValue(name, [["true", true], ["false", false]]).pipe(
  Flag.withDescription("Grant or revoke access; omit to preserve existing permissions."),
);

const provision = Command.make("provision", {
  email: Argument.String("email").pipe(Argument.withDescription("Participant email address.")),
  name: Argument.String("name").pipe(Argument.variadic(), Argument.withDescription("Optional participant name.")),
  match: modeFlag("match").pipe(Flag.withAlias("m"), Flag.optional),
  pitch: modeFlag("pitch").pipe(Flag.optional),
  sophia: modeFlag("sophia").pipe(Flag.optional),
  pitchPrompt: Flag.String("pitch-prompt").pipe(Flag.withAlias("p"), Flag.withDescription("Pitch description."), Flag.optional),
  sophiaPrompt: Flag.String("sophia-prompt").pipe(Flag.withDescription("Sophia description."), Flag.optional),
}, (args) => administer(provisionParticipant({
  email: args.email,
  name: args.name.join(" ") || undefined,
  match: Option.getOrUndefined(args.match),
  pitch: Option.getOrUndefined(args.pitch),
  sophia: Option.getOrUndefined(args.sophia),
  pitchPrompt: Option.getOrUndefined(args.pitchPrompt),
  sophiaPrompt: Option.getOrUndefined(args.sophiaPrompt),
}), "User and mode participation provisioned (existing permissions preserved unless supplied).")
).pipe(Command.withDescription("Provision a user and optionally update mode participation."));

const command = Command.make("auth-admin").pipe(
  Command.withDescription("Set up database schemas and provision participants."),
  Command.withSubcommands([
    Command.make("setup", {}, () => administer(setupDatabase, "Fresh auth, match, pitch, sophia, interview, and telephone tables created.")).pipe(
      Command.withDescription("Create fresh auth, match, pitch, sophia, and interview schemas."),
    ),
    Command.make("setup-match", {}, () => administer(setupMatchDatabase, "Match domain tables installed; existing data preserved.")).pipe(
      Command.withDescription("Install Match domain tables, preserving existing data."),
    ),
    Command.make("setup-sophia", {}, () => administer(setupSophiaDatabase, "Sophia tables installed; existing data preserved.")).pipe(
      Command.withDescription("Install Sophia tables, preserving existing data."),
    ),
    Command.make("upgrade-sophia", {}, () => administer(upgradeSophiaDatabase, "Sophia upgraded to prospect and revisioned prospect_state; feedback preserved.")).pipe(
      Command.withDescription("Upgrade Sophia to prospect and revisioned prospect_state, preserving feedback."),
    ),
    Command.make("setup-telephone", {}, () => administer(setupTelephoneDatabase, "Telephone tables installed; existing data preserved.")),
    provision,
  ]),
);

await Effect.runPromise(Command.run(command, { version: "0.0.0" }).pipe(
  Effect.provide(BunServices.layer),
  Effect.catch(() => Effect.sync(() => { process.exitCode = 1; })),
));
