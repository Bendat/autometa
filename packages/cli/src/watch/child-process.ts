import { spawn } from "node:child_process";
import { createRequire } from "node:module";

import { WATCH_ENV, WATCH_REPORT_TYPE, WATCH_SESSION_ENV, encodeWatchRequest, type WatchReport, type WatchRequest } from "./protocol";
import type { ChildRun } from "./supervisor";

export interface RunChildOptions {
  /** The arguments of `autometa`, as typed after it: `run --standalone ...`. Never `--watch`. */
  readonly argv: readonly string[];
  /** The working folder of the run, as the command's own. */
  readonly cwd: string;
  /** The CLI's entry file (`index.cjs`) the run starts through. Defaults to the one beside this code. */
  readonly entry?: string | undefined;
  readonly env?: NodeJS.ProcessEnv | undefined;
  /** The id of the watch the runs belong to, which each run gets in the environment. */
  readonly session?: string | undefined;
}

/**
 * `value` as a literal in generated JavaScript. JSON.stringify quotes it; `<` (so `</script>` cannot end a script
 * element) and the line separators U+2028 and U+2029 are escaped too. The literal reads as the same value.
 */
const toCodeLiteral = (value: string): string =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** The entry of `@autometa/cli` as `require` finds it: the package refers to itself by name. */
export function cliEntry(): string {
  return createRequire(import.meta.url).resolve("@autometa/cli");
}

/**
 * Starts `autometa run` in a fresh process for one request (D-152 item 2): standard output and error are the supervisor's own, so
 * the run prints as a run does; the request goes in the environment, and the run's report comes back over the IPC channel.
 */
export function startRunChild(options: RunChildOptions): (request: WatchRequest) => ChildRun {
  const entry = options.entry ?? cliEntry();
  // `runCli` is what the `autometa` bin calls, so the run parses its arguments as any run does.
  const boot = `require(${toCodeLiteral(entry)}).runCli(["node", "autometa", ...process.argv.slice(1)])`;
  return (request) => {
    const child = spawn(process.execPath, ["-e", boot, ...options.argv], {
      cwd: options.cwd,
      env: {
        ...(options.env ?? process.env),
        [WATCH_ENV]: encodeWatchRequest(request),
        ...(options.session === undefined ? {} : { [WATCH_SESSION_ENV]: options.session }),
      },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    let report: WatchReport | undefined;
    child.on("message", (message) => {
      const body = message as { type?: unknown; report?: WatchReport } | null;
      if (body?.type === WATCH_REPORT_TYPE && body.report) {
        report = body.report;
      }
    });
    const done = new Promise<{ exitCode: number | null; report?: WatchReport | undefined }>((resolve) => {
      child.on("error", (error) => {
        console.error(`Could not start a run: ${error.message}`);
        resolve({ exitCode: 1 });
      });
      // `close` follows `exit` and the end of the channel, so a report sent just before the run ended has arrived.
      child.on("close", (code) => resolve({ exitCode: code, report }));
    });
    return {
      done,
      interrupt: () => {
        child.kill("SIGINT");
      },
    };
  };
}
