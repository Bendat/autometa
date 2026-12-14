import { formatWithOptions } from "node:util";

import { sharedState } from "@autometa/errors";

/**
 * `redact` from `@autometa/env`, read without importing it (D-114), as the rest of this package does: a process where `env`
 * was never loaded has registered no secret, so the text is as written.
 */
const redactApi = sharedState<{ readonly redact: (text: string) => string }>(
  "@autometa/env/redact-api",
  1,
  "@autometa/playwright-executor"
);

type ConsoleFn = (...values: unknown[]) => void;

const METHODS = ["log", "info", "debug", "warn", "error"] as const;

interface Installed {
  readonly original: ConsoleFn;
  readonly wrapper: ConsoleFn;
}

/** Shared by every copy of this package in the worker (D-114): the console is wrapped once, whichever copy asked. */
const installed = sharedState<Partial<Record<(typeof METHODS)[number], Installed>>>(
  "@autometa/playwright-executor/console-redaction",
  1,
  "@autometa/playwright-executor"
);

/**
 * Masks the secrets the run knows in what a test writes to the console (D-134 item 10 left the console to Playwright; the
 * standalone runtime masks it, and Playwright's own stdout, its HTML report and its trace would otherwise hold a token a
 * step printed, and so would Autometa's reporter). The five methods are wrapped once per worker. A call whose text holds no
 * secret reaches Playwright untouched, with its values and Playwright's own colouring; one that holds a secret is written as
 * the masked text, formatted as the console formats it (no colour, objects to depth 4).
 */
export function installConsoleRedaction(target: Console = console): void {
  const state = installed.getOrCreate(() => ({}));
  for (const method of METHODS) {
    if (state[method] !== undefined) {
      continue;
    }
    const original = target[method] as ConsoleFn;
    const wrapper: ConsoleFn = function redacting(...values: unknown[]): void {
      const redact = redactApi.read()?.redact;
      if (redact === undefined) {
        original.apply(target, values);
        return;
      }
      try {
        const text = formatWithOptions({ colors: false, depth: 4 }, ...values);
        const masked = redact(text);
        if (masked !== text) {
          original.call(target, masked);
          return;
        }
      } catch {
        // A value whose formatting throws (a getter, a proxy) is written as the console would.
      }
      original.apply(target, values);
    };
    state[method] = { original, wrapper };
    target[method] = wrapper as Console[(typeof METHODS)[number]];
  }
}
