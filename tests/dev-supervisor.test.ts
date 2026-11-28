import { expect, it, vi } from "vitest";
import { createDevSupervisor, type DevProcess } from "../scripts/dev-supervisor";

function harness(autoExit = true) {
  const processes: Array<DevProcess & { finish: (code: number) => void; name: string }> = [];
  const events: string[] = [];
  const log = vi.fn();
  const open = vi.fn(() => Promise.resolve());
  const supervisor = createDevSupervisor({
    start: (name) => {
      events.push(`start ${name}`);
      let finish!: (code: number) => void;
      const exited = new Promise<number>((resolve) => { finish = resolve; });
      const child = { name, exited, finish, kill: vi.fn(() => { events.push(`stop ${name}`); if (autoExit) finish(0); }) };
      processes.push(child);
      return child;
    },
    open, log,
  });
  return { supervisor, processes, events, open, log };
}
it("restarts both services only after the previous processes exit", async () => {
  const h = harness(false);
  await h.supervisor.start();
  const restarting = h.supervisor.key("r");
  await Promise.resolve();
  expect(h.processes).toHaveLength(2);
  h.processes[0]!.finish(0);
  await Promise.resolve();
  expect(h.processes).toHaveLength(2);
  h.processes[1]!.finish(0);
  await restarting;
  expect(h.events).toEqual(["start api", "start web", "stop api", "stop web", "start api", "start web"]);
  const stopping = h.supervisor.quit();
  h.processes[2]!.finish(0); h.processes[3]!.finish(0);
  await stopping;
  expect(await h.supervisor.finished).toBe(0);
});
it("q shuts down completely and suppresses queued or subsequent restarts", async () => {
  const h = harness();
  await h.supervisor.start();
  const restart = h.supervisor.key("r");
  const quit = h.supervisor.key("q");
  await Promise.all([restart, quit]);
  await h.supervisor.key("r");
  expect(h.processes).toHaveLength(2);
  for (const child of h.processes) expect(child.kill).toHaveBeenCalledTimes(1);
  expect(await h.supervisor.finished).toBe(0);
});
it("opens the selected page and treats Ctrl-C as a full quit", async () => {
  const h = harness();
  await h.supervisor.start();
  await h.supervisor.key("p"); await h.supervisor.key("m"); await h.supervisor.key("s");
  expect(h.open.mock.calls).toEqual([["pitch"], ["match"], ["sophia"]]);
  await h.supervisor.key("\u0003");
  expect(await h.supervisor.finished).toBe(0);
});
it("stops the other service when a child exits unexpectedly", async () => {
  const h = harness();
  await h.supervisor.start();
  h.processes[0]!.finish(2);
  expect(await h.supervisor.finished).toBe(2);
  expect(h.processes[1]!.kill).toHaveBeenCalledTimes(1);
});

it("H reprints shortcuts without restarting anything", async () => {
  const h = harness(); await h.supervisor.start();
  await h.supervisor.key("H");
  expect(h.log).toHaveBeenCalledTimes(2);
  expect(h.log.mock.calls[1]?.[0]).toContain("h help");
  expect(h.log.mock.calls[1]?.[0]).toContain("s open sophia");
  expect(h.processes).toHaveLength(2);
  await h.supervisor.quit();
});
