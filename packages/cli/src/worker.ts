import { runWorker } from "./runtime/workers/worker-process";

/**
 * The entry of a worker process (D-144): `@autometa/cli` forks this file for each worker of a run with workers, and
 * talks to it over the IPC channel. It is internal and not API.
 */
if (typeof process.send === "function") {
  // The terminal sends Ctrl-C to every process of the run; the main process decides what it means (D-150 item 6).
  process.on("SIGINT", () => undefined);
  runWorker(
    {
      send: (message, done) => void process.send?.(message, undefined, undefined, done ? () => done() : undefined),
      onMessage: (handler) => void process.on("message", handler as (message: unknown) => void),
      onClose: (handler) => void process.on("disconnect", handler),
      close: () => {
        if (process.connected) {
          process.disconnect();
        }
      },
    },
    () => process.uptime() * 1000
  );
}
