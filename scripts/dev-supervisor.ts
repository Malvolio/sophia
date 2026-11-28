/** Local process-control boundary. Injected operations keep restarts and shutdown testable. */
export interface DevProcess {
  readonly exited: Promise<number>;
  kill(signal?: number): void;
}
export interface DevOperations {
  start: (service: "api" | "web") => DevProcess;
  open: (page: "pitch" | "match" | "sophia") => Promise<void>;
  log: (message: string) => void;
}
export function createDevSupervisor(ops: DevOperations) {
  let children: readonly DevProcess[] = [];
  let quitting = false;
  let operation = Promise.resolve();
  let finish!: (code: number) => void;
  const finished = new Promise<number>((resolve) => { finish = resolve; });
  const stop = async () => {
    const stopping = children;
    children = [];
    await Promise.all(stopping.map(async (child) => {
      child.kill();
      const force = setTimeout(() => child.kill(9), 5000);
      try { await child.exited; } finally { clearTimeout(force); }
    }));
  };
  const quit = (code = 0) => {
    if (quitting) return operation;
    quitting = true;
    operation = operation.then(stop).finally(() => finish(code));
    return operation;
  };
  const help = () => ops.log("r restart both · q quit completely · p open pitch · m open match · s open sophia · h help");
  const start = () => {
    if (quitting) return;
    for (const service of ["api", "web"] as const) {
      const child = ops.start(service);
      children = [...children, child];
      void child.exited.then((code) => {
        if (!quitting && children.includes(child)) {
          ops.log(`${service} exited (status ${code}); stopping development services.`);
          void quit(code || 1);
        }
      });
    }
    help();
  };
  const enqueue = (work: () => Promise<void> | void) => {
    operation = operation.then(work).catch(async () => {
      quitting = true;
      ops.log("Development services could not be started or restarted.");
      await stop();
      finish(1);
    });
    return operation;
  };
  return {
    finished,
    start: () => enqueue(start),
    quit,
    key: (key: string) => {
      key = key.toLowerCase();
      if (key === "q" || key === "\u0003") return quit();
      if (quitting) return operation;
      if (key === "h") { help(); return operation; }
      if (key === "r") return enqueue(async () => { ops.log("Restarting both services…"); await stop(); start(); });
      if (key === "p" || key === "m" || key === "s") return ops.open(({ p: "pitch", m: "match", s: "sophia" } as const)[key]).catch(() => ops.log("Could not open the browser. Visit http://localhost:5173 manually."));
      return operation;
    },
  };
}
