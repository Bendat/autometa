import { clearSecrets, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it, vi } from "vitest";

import { describeLateFailure, watchLateErrors } from "./late-errors";

const EVENTS = ["unhandledRejection", "uncaughtException", "exit"] as const;
const listeners = (): number[] => EVENTS.map((event) => process.listenerCount(event));

/**
 * The handlers are Node's own, and Vitest has its own beside them, so a test calls the one the watch added instead of
 * rejecting a promise for real. The standalone runs of examples/hook-semantics do that.
 */
const added = (event: "unhandledRejection", before: readonly unknown[]): ((reason: unknown) => void) => {
  const found = process.listeners(event).find((listener) => !before.includes(listener));
  return found as (reason: unknown) => void;
};

afterEach(() => {
  vi.restoreAllMocks();
  clearSecrets();
});

describe("describeLateFailure", () => {
  it("says what was rejected, where it was made, and what it surfaced during without naming a cause", () => {
    const reason = new Error("the receipt was lost");
    reason.stack = "Error: the receipt was lost\n    at forget (/work/cafe/suite.ts:12:9)";

    const failure = describeLateFailure({ kind: "rejection", reason, projectRoot: "/work/cafe", surfacedDuring: "Orders › first" });

    expect(failure.error).toMatchObject({ code: "AM5003" });
    expect(failure.error.message.split("\n")).toEqual([
      "AM5003: A promise rejected and nothing handled it: Error: the receipt was lost",
      "    raised at suite.ts:12",
      '    surfaced during "Orders › first" (where Node noticed it, which is not always what caused it)',
      "    Await the promise, return it from the step or hook that makes it, or catch it where it is made.",
    ]);
    expect(failure.surfacedDuring).toBe("Orders › first");
  });

  it("writes a value that is not an Error, and says when no scenario was running", () => {
    const failure = describeLateFailure({ kind: "exception", reason: { till: 4 }, projectRoot: "/work/cafe" });

    expect(failure.error.message).toContain("AM5003: An error was thrown and nothing caught it: { till: 4 }");
    expect(failure.error.message).toContain("surfaced while no scenario was running");
    expect(failure.error.message).not.toContain("raised at");
  });

  it.each([
    ["an Error", new Error("the till refused hunter2-hunter2")],
    ["a string", "the till refused hunter2-hunter2"],
    ["an object", { refused: "hunter2-hunter2" }],
  ])("masks a registered secret in %s", (_name, reason) => {
    registerSecrets({ TILL_TOKEN: "hunter2-hunter2" });

    const failure = describeLateFailure({
      kind: "rejection",
      reason,
      projectRoot: "/work/cafe",
      surfacedDuring: "a till with hunter2-hunter2",
    });

    expect(failure.error.message).not.toContain("hunter2-hunter2");
    expect(failure.error.message).toContain("‹TILL_TOKEN›");
    expect(failure.surfacedDuring).not.toContain("hunter2-hunter2");
  });
});

describe("watchLateErrors", () => {
  it("removes every handler it added, however many runs there are", () => {
    const before = listeners();

    for (let run = 0; run < 3; run += 1) {
      const watch = watchLateErrors({ projectRoot: "/work/cafe", during: () => undefined });
      expect(listeners()).toEqual(before.map((count) => count + 1));
      watch.close();
      expect(listeners()).toEqual(before);
    }
  });

  it("gives what it took to the caller, with the scenario that was running, and writes it no second time", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const before = process.listeners("unhandledRejection");
    const watch = watchLateErrors({ projectRoot: "/work/cafe", during: () => "Orders › first" });

    added("unhandledRejection", before)(new Error("the receipt was lost"));
    const failures = await watch.collect();
    watch.close();

    expect(failures.map((failure) => failure.surfacedDuring)).toEqual(["Orders › first"]);
    expect(write).not.toHaveBeenCalled();
  });

  it("writes what nobody collected, and fails the process", () => {
    const exitCode = process.exitCode;
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const before = process.listeners("unhandledRejection");
    const watch = watchLateErrors({ projectRoot: "/work/cafe", during: () => undefined });

    added("unhandledRejection", before)(new Error("the receipt was lost"));
    watch.close();

    expect(String(write.mock.calls[0]?.[0])).toContain("AM5003: A promise rejected and nothing handled it");
    expect(process.exitCode).toBe(1);
    process.exitCode = exitCode;
  });
});
