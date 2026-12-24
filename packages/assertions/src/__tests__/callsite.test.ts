import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

import { captureCallSite } from "../async/callsite";

/** The function "the user called": the call site is where it was called from. */
function called(): string | undefined {
  return captureCallSite(called)?.location;
}

const original = Object.getOwnPropertyDescriptor(Error, "prepareStackTrace");

afterEach(() => {
  if (original === undefined) {
    delete (Error as { prepareStackTrace?: unknown }).prepareStackTrace;
  } else {
    Object.defineProperty(Error, "prepareStackTrace", original);
  }
});

const lineOf = (location: string | undefined): number => Number(location?.split(":").at(-1));

/** Counts how often a stack is formatted to text with source maps, which is the slow part. */
function countFormatting(): { count: number } {
  const counted = { count: 0 };
  const format = Error.prepareStackTrace;
  Error.prepareStackTrace = (error, sites) => {
    counted.count += 1;
    return format ? format(error, sites) : `${String(error)}\n${sites.map((site) => `    at ${String(site)}`).join("\n")}`;
  };
  return counted;
}

describe("the call site of an assertion", () => {
  it("is resolved once for one place in the code, and says the same each time", () => {
    const formatted = countFormatting();
    const seen = new Set<string | undefined>();
    for (let index = 0; index < 50; index += 1) {
      seen.add(called());
    }
    expect([...seen]).toEqual([expect.stringMatching(/callsite\.test\.ts:\d+$/)]);
    expect(formatted.count).toBe(1);
  });

  it("tells apart two lines, and two places on one line", () => {
    const formatted = countFormatting();
    const first = called();
    const second = called();
    const [third, fourth] = [called(), called()];
    expect(lineOf(second)).toBe(lineOf(first) + 1);
    expect(third).toBe(fourth);
    expect(lineOf(third)).toBe(lineOf(first) + 2);
    expect(formatted.count).toBe(4);
  });

  it("finds the line below more of Node's own frames than the quick look reads", () => {
    const emitters = Array.from({ length: 8 }, () => new EventEmitter());
    let location: string | undefined;
    emitters.forEach((emitter, index) => {
      const next = emitters[index + 1];
      emitter.on("go", next ? next.emit.bind(next, "go") : () => undefined);
    });
    function listener(): void {
      location = captureCallSite(listener)?.location;
    }
    emitters.at(-1)?.removeAllListeners().on("go", listener);
    emitters[0]?.emit("go");
    const line = lineOf(called()) - 1;
    expect(location).toMatch(new RegExp(`callsite\\.test\\.ts:${line}$`));
  });

  it("reads code made by `eval` as it always did, without keeping it", () => {
    const formatted = countFormatting();
    const run = new Function("called", "return [called(), called()]") as (fn: typeof called) => string[];
    run(called);
    run(called);
    expect(formatted.count).toBe(4);
  });

  it("leaves `Error.prepareStackTrace` and the stack limit as it found them", () => {
    const format = (): string => "the host's own";
    Error.prepareStackTrace = format;
    const limit = Error.stackTraceLimit;
    called();
    expect(Error.prepareStackTrace).toBe(format);
    expect(Error.stackTraceLimit).toBe(limit);

    delete (Error as { prepareStackTrace?: unknown }).prepareStackTrace;
    called();
    expect(Object.getOwnPropertyDescriptor(Error, "prepareStackTrace")).toBeUndefined();
    expect(Error.stackTraceLimit).toBe(limit);
  });

  it("puts back a formatter that is read through an accessor", () => {
    const format = Error.prepareStackTrace;
    const get = (): typeof format => format;
    Object.defineProperty(Error, "prepareStackTrace", { configurable: true, get, set: () => undefined });
    expect(called()).toMatch(/callsite\.test\.ts:\d+$/);
    expect(Object.getOwnPropertyDescriptor(Error, "prepareStackTrace")?.get).toBe(get);
  });

  it("still finds the line where the formatter cannot be replaced", () => {
    const format = Error.prepareStackTrace;
    const define = Object.defineProperty.bind(Object);
    const refused = vi.spyOn(Object, "defineProperty").mockImplementation((target, key, attributes) => {
      if (target === Error) {
        throw new TypeError("frozen");
      }
      return define(target, key, attributes) as typeof target;
    });
    delete (Error as { prepareStackTrace?: unknown }).prepareStackTrace;
    try {
      expect(called()).toMatch(/callsite\.test\.ts:\d+$/);
    } finally {
      refused.mockRestore();
      Error.prepareStackTrace = format;
    }
  });
});
