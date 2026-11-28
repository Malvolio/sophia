import { emitKeypressEvents } from "node:readline";
import { createDevSupervisor } from "./dev-supervisor";

// Spawn each service directly, avoiding a shell wrapper that could outlive its parent.
const supervisor = createDevSupervisor({
  start: (service) => Bun.spawn(service === "api"
    ? [process.execPath, "scripts/dev-api.ts"]
    : [process.execPath, "node_modules/vite/bin/vite.js", "--config", "packages/web/vite.config.ts"],
  { stdin: "ignore", stdout: "inherit", stderr: "inherit" }),
  open: async (page) => {
    const url = `http://localhost:5173/${page}`;
    const command = process.platform === "darwin" ? ["open", url]
      : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
    const status = await Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "inherit" }).exited;
    if (status !== 0) console.error(`Could not open the browser. Visit ${url}`);
  },
  log: console.log,
});
const stop = () => { void supervisor.quit(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
const wasRaw = process.stdin.isRaw;
emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.resume();
const keypress = (text: string, key: { name?: string; ctrl?: boolean }) => {
  void supervisor.key(key?.ctrl && key.name === "c" ? "\u0003" : (key?.name ?? text ?? "").toLowerCase());
};
process.stdin.on("keypress", keypress);
try {
  await supervisor.start();
  process.exitCode = await supervisor.finished;
} finally {
  process.stdin.off("keypress", keypress);
  if (process.stdin.isTTY) process.stdin.setRawMode(wasRaw ?? false);
  process.stdin.pause();
  process.off("SIGINT", stop);
  process.off("SIGTERM", stop);
}
