import { AsyncLocalStorage } from "node:async_hooks";
import { formatWithOptions } from "node:util";

import type { ExecutorConfig } from "@autometa/config";
import { sharedState } from "@autometa/errors";
import { logMediaType, type LogLevel } from "@autometa/events";

import { attach, tryGetAttachmentContext, trackAttachment } from "./attachments";
import type { ExecutorRuntime } from "./types";

/**
 * Environment variable that sets what the standalone runtime does with the console for one run (D-134 item 6), overriding
 * `test.console`: `inherit` leaves the console alone. Anything else, and no value, is `capture`.
 */
export const CONSOLE_ENV_VAR = "AUTOMETA_CONSOLE";

export type ConsoleMode = "capture" | "inherit";

/** The console methods that become log entries, and the level each one writes. */
const LEVELS = {
  log: "info",
  info: "info",
  debug: "debug",
  warn: "warn",
  error: "error",
} as const satisfies Record<string, LogLevel>;

type CapturedMethod = keyof typeof LEVELS;

const METHODS = Object.keys(LEVELS) as CapturedMethod[];

type ConsoleFn = (...values: unknown[]) => void;

interface Installed {
  readonly original: ConsoleFn;
  readonly wrapper: ConsoleFn;
}

/** Shared by every copy of the executor in the process (D-114): the console is patched once, whichever copy asked. */
type CaptureState = Partial<Record<CapturedMethod, Installed>>;

/**
 * `redact` from `@autometa/env`, read without importing it (D-114): the executor does not depend on `env`, and a process where
 * `env` was never loaded has registered no secret, so the text is as written.
 */
const redactApi = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/executor");

const redact = (text: string): string => redactApi.read()?.redact(text) ?? text;

const captured = sharedState<CaptureState>("@autometa/executor/console-capture", 1, "@autometa/executor");

/**
 * Marks the work of delivering an entry. A listener that writes to the console while it hears an entry runs inside the
 * step's async context, so without this mark its own write would become an entry, and be delivered, and be written again.
 */
const delivering = new AsyncLocalStorage<true>();

/** Formats the arguments as the console would, without colour: `node:util`'s `format`, objects to depth 4. */
const formatValues = (values: readonly unknown[]): string => formatWithOptions({ colors: false, depth: 4 }, ...values);

const wrapperFor = (target: Console, method: CapturedMethod, original: ConsoleFn): ConsoleFn => {
  const level = LEVELS[method];
  const passThrough = (values: unknown[]): void => void original.apply(target, values);
  return function capture(...values: unknown[]): void {
    const context = delivering.getStore() === undefined ? tryGetAttachmentContext() : undefined;
    // Outside a step or hook, in a hook that belongs to no scenario, or after the step ended: the console is untouched.
    if (context?.pickle === undefined) {
      passThrough(values);
      return;
    }
    let text: string;
    try {
      text = redact(formatValues(values));
    } catch {
      // A value whose formatting throws (a getter, a proxy) is not worth failing the step for: write it as the console would.
      passThrough(values);
      return;
    }
    // `attach` finds the step's context itself; the step awaits what it starts before its `completed` event.
    trackAttachment(delivering.run(true, () => attach(text, logMediaType({ level, source: "console" }))));
  };
};

/**
 * Patches `console.log`, `info`, `debug`, `warn` and `error`, once per process. While a step or a hook of a scenario runs,
 * a call becomes a log entry of that step (D-134 item 4) and is not written; at any other time the call goes to the
 * console as it did. `console.dir`, `table`, `group`, `trace` and writes to `process.stdout` are untouched. Calling it again,
 * or from a second copy of the executor, does nothing.
 */
export function installConsoleCapture(target: Console = console): void {
  const state = captured.getOrCreate(() => ({}));
  for (const method of METHODS) {
    if (state[method] !== undefined) {
      continue;
    }
    const original = target[method] as ConsoleFn;
    const wrapper = wrapperFor(target, method, original);
    state[method] = { original, wrapper };
    target[method] = wrapper;
  }
}

/**
 * Puts the console back as it was, where nothing has replaced a method since. The standalone runtime calls it when its run
 * ends, so a process that runs more than one project (a test run, say) does not keep the patch.
 */
export function releaseConsoleCapture(target: Console = console): void {
  const state = captured.read();
  if (state === undefined) {
    return;
  }
  for (const method of METHODS) {
    const installed = state[method];
    if (installed !== undefined && (target[method] as ConsoleFn) === installed.wrapper) {
      target[method] = installed.original as Console[CapturedMethod];
    }
    delete state[method];
  }
  captured.clear();
}

/** Whether the console is captured now. */
export function isConsoleCaptured(): boolean {
  return captured.read()?.log !== undefined;
}

/** What a run does with the console: `AUTOMETA_CONSOLE`, else `test.console`, else `capture`. */
export function resolveConsoleMode(
  config: ExecutorConfig,
  env: Record<string, string | undefined> | undefined = globalThis.process?.env
): ConsoleMode {
  const fromEnv = env?.[CONSOLE_ENV_VAR]?.trim().toLowerCase();
  if (fromEnv === "inherit" || fromEnv === "capture") {
    return fromEnv;
  }
  return config.test?.console ?? "capture";
}

/**
 * Captures the console for a runtime that owns the terminal (`ownsConsole`) and a config that allows it. Returns whether
 * the console is captured, so the caller can tell that a step's console output is a log entry now.
 */
export function captureConsoleFor(
  runtime: Pick<ExecutorRuntime, "ownsConsole">,
  config: ExecutorConfig,
  env?: Record<string, string | undefined>
): boolean {
  if (runtime.ownsConsole !== true || resolveConsoleMode(config, env) !== "capture") {
    return false;
  }
  installConsoleCapture();
  return true;
}
