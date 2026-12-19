import { spawn, spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

export interface RunOutcome {
  readonly code: number;
  /** What the process wrote to its standard output and error, in the order it arrived. */
  readonly output: string;
  /** The process was still running when `timeoutMs` passed, so it was killed with the processes it had started. */
  readonly timedOut: boolean;
}

export interface RunOptions {
  /**
   * How long the process may run. Keep it below the timeout of the test that starts it: the test then fails with the
   * output the process had written, not with a timeout that says nothing and leaves the process running.
   */
  readonly timeoutMs?: number;
}

/** Below the 180 s the tests that start a real Playwright run allow themselves. */
export const DEFAULT_RUN_TIMEOUT_MS = 150_000;

/** How long to wait for the pipes to close after the kill before returning what has arrived. */
const KILL_GRACE_MS = 5_000;

/** Kills a process and every process it started: `taskkill /T` on Windows, the process group elsewhere. */
export const killProcessTree = (pid: number): void => {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    return;
  }
  try {
    // The child leads its own group (see `run`), so a negative pid reaches its descendants too.
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It has already gone.
    }
  }
};

/**
 * Runs `node <command>` and returns when it ends, or when `timeoutMs` has passed: then the process and everything it
 * started are killed and the output so far is returned with `timedOut`, so a run that hangs becomes a failure that shows
 * where it stopped, and leaves no process holding the folder it ran in.
 */
export const run = (
  command: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  options: RunOptions = {}
): Promise<RunOutcome> =>
  new Promise((resolve, reject) => {
    const timeoutMs = options.timeoutMs ?? DEFAULT_RUN_TIMEOUT_MS;
    const child = spawn(process.execPath, command, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    let output = "";
    let timedOut = false;
    let settled = false;
    const settle = (code: number): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      resolve({ code, output, timedOut });
    };
    let grace: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      output += `\n[run] timed out after ${timeoutMs} ms: killed the process and what it had started\n`;
      if (child.pid !== undefined) {
        killProcessTree(child.pid);
      }
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        settle(1);
      }, KILL_GRACE_MS);
    }, timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      clearTimeout(grace);
      reject(error);
    });
    child.on("close", (code) => settle(code ?? 1));
  });

/**
 * Removes a folder a process used. A process that has just ended can hold a folder for a moment on Windows (EBUSY,
 * EPERM), so the removal is tried again before it fails.
 */
export const removeDirectory = (directory: string): void =>
  rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
