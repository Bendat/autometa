import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sharedState } from "@autometa/errors";

import { installConsoleRedaction } from "../console";

const redactApi = sharedState<{ readonly redact: (text: string) => string }>("@autometa/env/redact-api", 1, "@autometa/env");
const installed = sharedState<object>("@autometa/playwright-executor/console-redaction", 1, "@autometa/playwright-executor");

/** A console that records what reaches it: the values each method was called with. */
const fakeConsole = (): { target: Console; calls: Array<{ method: string; values: unknown[] }> } => {
  const calls: Array<{ method: string; values: unknown[] }> = [];
  const target = Object.fromEntries(
    ["log", "info", "debug", "warn", "error"].map((method) => [method, (...values: unknown[]) => void calls.push({ method, values })])
  ) as unknown as Console;
  return { target, calls };
};

describe("the Playwright worker's console masks the secrets the run knows", () => {
  beforeEach(() => {
    installed.clear();
    redactApi.getOrCreate(() => ({ redact: (text: string) => text.split("relay-token-0001").join("‹RELAY_TOKEN›") }));
  });
  afterEach(() => {
    installed.clear();
    redactApi.clear();
  });

  it("writes the masked text, formatted as the console formats it, when a value holds a secret", () => {
    const { target, calls } = fakeConsole();
    installConsoleRedaction(target);
    target.log("calling with", "relay-token-0001", { token: "relay-token-0001" });
    target.error("relay-token-0001 refused");
    expect(calls).toEqual([
      { method: "log", values: ["calling with ‹RELAY_TOKEN› { token: '‹RELAY_TOKEN›' }"] },
      { method: "error", values: ["‹RELAY_TOKEN› refused"] },
    ]);
  });

  it("passes a call with no secret on untouched, with its own values", () => {
    const { target, calls } = fakeConsole();
    installConsoleRedaction(target);
    const object = { a: 1 };
    target.info("placed order", 201, object);
    expect(calls).toEqual([{ method: "info", values: ["placed order", 201, object] }]);
    expect(calls[0]?.values[2]).toBe(object);
  });

  it("wraps a console once, however many times it is asked", () => {
    const { target, calls } = fakeConsole();
    installConsoleRedaction(target);
    const once = target.log;
    installConsoleRedaction(target);
    expect(target.log).toBe(once);
    target.log("relay-token-0001");
    expect(calls).toEqual([{ method: "log", values: ["‹RELAY_TOKEN›"] }]);
  });

  it("wraps a console once when two copies of the package ask", async () => {
    const { target, calls } = fakeConsole();
    vi.resetModules();
    const first = await import("../console");
    vi.resetModules();
    const second = await import("../console");
    expect(second.installConsoleRedaction).not.toBe(first.installConsoleRedaction);

    first.installConsoleRedaction(target);
    const once = target.log;
    second.installConsoleRedaction(target);

    expect(target.log).toBe(once);
    target.log("relay-token-0001");
    expect(calls).toEqual([{ method: "log", values: ["\u2039RELAY_TOKEN\u203a"] }]);
  });

  it("writes what it was given when no secret was ever registered", () => {
    redactApi.clear();
    const { target, calls } = fakeConsole();
    installConsoleRedaction(target);
    target.log("relay-token-0001");
    expect(calls).toEqual([{ method: "log", values: ["relay-token-0001"] }]);
  });
});
