export function parseProvisionArguments(args: string[]) {
  const positional: string[] = [];
  let match: boolean | undefined;
  let sophia: boolean | undefined;
  let sophiaPrompt: string | undefined;
  let pitch: boolean | undefined;
  let pitchPrompt: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-m") {
      const value = args[++i];
      if (value !== "true" && value !== "false") throw new Error("-m requires true or false");
      match = value === "true";
    } else if (arg === "--pitch") {
      const value = args[++i];
      if (value !== "true" && value !== "false") throw new Error("--pitch requires true or false");
      pitch = value === "true";
    } else if (arg === "--sophia") {
      const value = args[++i];
      if (value !== "true" && value !== "false") throw new Error("--sophia requires true or false");
      sophia = value === "true";
    } else if (arg === "--sophia-prompt") {
      const value = args[++i];
      if (value === undefined) throw new Error("--sophia-prompt requires quoted text");
      sophiaPrompt = value;
    } else if (arg === "-p") {
      const value = args[++i];
      if (value === undefined) throw new Error("-p requires quoted text");
      pitchPrompt = value;
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  const [email, ...name] = positional;
  if (!email) throw new Error("An email address is required");
  return { email, name: name.join(" ") || undefined, match, pitch, pitchPrompt, sophia, sophiaPrompt };
}
