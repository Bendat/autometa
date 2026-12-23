import { redact } from "@autometa/env";

import { redactWrites } from "./runtime/workers/redact-output";
import { runWorker } from "./runtime/workers/worker-process";

/**
 * The entry of a worker process (D-144): `@autometa/cli` forks this file for each worker of a run with workers, and
 * talks to it over the IPC channel. It is internal and not API.
 */
if (typeof process.send === "function") {
  // The terminal sends Ctrl-C to every process of the run; the main process decides what it means (D-150 item 6).
  process.on("SIGINT", () => undefined);
  // What this process writes leaves it masked with the secrets this process registered (D-147 item 7): the main process
  // knows only its own. A line that is not finished is held until its end, so the last words are written when the worker ends.
  const outputs = [redactWrites(process.stdout, redact), redactWrites(process.stderr, redact)];
  const flushOutput = (): void => outputs.forEach((output) => output.flush());
  process.on("exit", flushOutput);
  runWorker(
    {
      send: (message, done) => {
        if (message.type === "ended") {
          flushOutput();
        }
        process.send?.(message, undefined, undefined, done ? () => done() : undefined);
      },
      onMessage: (handler) => void process.on("message", handler as (message: unknown) => void),
      onClose: (handler) => void process.on("disconnect", handler),
      hold: (held) => {
        if (held) {
          process.channel?.ref();
        } else {
          process.channel?.unref();
        }
      },
    },
    () => process.uptime() * 1000
  );
}
