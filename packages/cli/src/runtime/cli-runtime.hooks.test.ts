import { describe, expect, it, vi } from "vitest";

import { getEventEmitter } from "@autometa/events";

import { COLLECTION_REPORT_FAILED_CODE, createCliRuntime } from "./cli-runtime";

describe("createCliRuntime suite hooks", () => {
  it("runs beforeAll and afterAll around the tests of the suite, not at registration", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.beforeAll(() => {
        calls.push("beforeAll");
      });
      runtime.afterAll(() => {
        calls.push("afterAll");
      });
      runtime.test("one", () => {
        calls.push("one");
      });
      runtime.test("two", async () => {
        calls.push("two");
      });
    });

    expect(calls).toEqual([]);
    await execute();

    expect(calls).toEqual(["beforeAll", "one", "two", "afterAll"]);
  });

  it("awaits async hooks before the tests start and after they finish", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.beforeAll(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        calls.push("beforeAll done");
      });
      runtime.afterAll(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        calls.push("afterAll done");
      });
      runtime.test("one", () => {
        calls.push("one");
      });
    });

    await execute();

    expect(calls).toEqual(["beforeAll done", "one", "afterAll done"]);
  });

  it("nests hooks: an outer suite wraps an inner one", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.beforeAll(() => void calls.push("feature before"));
      runtime.afterAll(() => void calls.push("feature after"));
      runtime.suite("rule", () => {
        runtime.beforeAll(() => void calls.push("rule before"));
        runtime.afterAll(() => void calls.push("rule after"));
        runtime.test("scenario", () => void calls.push("scenario"));
      });
    });

    await execute();

    expect(calls).toEqual([
      "feature before",
      "rule before",
      "scenario",
      "rule after",
      "feature after",
    ]);
  });

  it("skips the hooks of a suite where every test is skipped, as the native runners do", async () => {
    const hook = vi.fn();
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("all skipped", () => {
      runtime.beforeAll(hook);
      runtime.afterAll(hook);
      runtime.test.skip("a", () => undefined);
      runtime.test.todo?.("b");
    });
    runtime.suite.skip("skipped suite", () => {
      runtime.beforeAll(hook);
      runtime.test("c", () => undefined);
    });

    const summary = await execute();

    expect(hook).not.toHaveBeenCalled();
    expect(summary.skipped).toBe(1);
    expect(summary.pending).toBe(1);
  });

  it("runs the hooks when one test runs and another is skipped", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("mixed", () => {
      runtime.beforeAll(() => void calls.push("before"));
      runtime.afterAll(() => void calls.push("after"));
      runtime.test.skip("skipped", () => undefined);
      runtime.test("runs", () => void calls.push("runs"));
    });

    await execute();

    expect(calls).toEqual(["before", "runs", "after"]);
  });

  it("fails the tests of a suite whose beforeAll hook threw with its error, and still runs afterAll", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.beforeAll(() => {
        throw new Error("setup failed");
      });
      runtime.afterAll(() => void calls.push("after"));
      runtime.test("one", () => void calls.push("one"));
      runtime.suite("rule", () => {
        runtime.test("two", () => void calls.push("two"));
      });
    });
    runtime.suite("other feature", () => {
      runtime.test("three", () => void calls.push("three"));
    });

    const summary = await execute();

    // The handlers still run, so the executor can report each scenario and fail it itself; one that returns is failed here.
    expect(calls).toEqual(["one", "two", "after", "three"]);
    expect(summary).toMatchObject({ total: 3, passed: 1, failed: 2, success: false });
    expect(summary.scenarios.map((scenario) => [scenario.name, scenario.status, scenario.error?.message])).toEqual([
      ["one", "failed", "setup failed"],
      ["two", "failed", "setup failed"],
      ["three", "passed", undefined],
    ]);
  });

  it("keeps the error a test threw itself when its suite was not set up", async () => {
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.beforeAll(() => {
        throw new Error("setup failed");
      });
      runtime.test("one", () => {
        throw new Error("the scenario's own error");
      });
    });

    const summary = await execute();

    expect(summary.scenarios.map((scenario) => scenario.error?.message)).toEqual(["the scenario's own error"]);
  });

  it("fails the run, and keeps the scenarios as they were, when an afterAll hook threw", async () => {
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.afterAll(() => {
        throw new Error("teardown failed");
      });
      runtime.afterAll(() => undefined);
      runtime.test("one", () => undefined);
    });

    const summary = await execute();

    expect(summary).toMatchObject({ total: 1, passed: 1, failed: 0, success: false });
    expect(summary.hookFailures?.map((failure) => [failure.kind, failure.error.message])).toEqual([[undefined, "teardown failed"]]);
  });

  it("names the hook that failed when the executor reported it", async () => {
    const { runtime, execute } = createCliRuntime({ write: () => undefined });
    const error = new Error("teardown failed");

    runtime.suite("feature", () => {
      runtime.afterAll(async () => {
        await getEventEmitter().errorRaised({
          error,
          phase: "hook",
          metadata: { hook: { kind: "afterFeature", name: "close the till", source: "/project/src/suite.ts:7:3" } },
        });
        throw error;
      });
      runtime.test("one", () => undefined);
    });

    const summary = await execute();

    // One failure, not two: the report and the error that reached afterAll are the same failure.
    expect(summary.hookFailures).toEqual([
      { kind: "AfterFeature", name: "close the till", source: "/project/src/suite.ts:7:3", error },
    ]);
    expect(summary.success).toBe(false);
  });

  it("lists every error of a combined failure, but the hook the executor reported only once", async () => {
    const { runtime, execute } = createCliRuntime({ write: () => undefined });
    const hookError = new Error("hook failed");
    const teardownError = new Error('cleanup "till" failed: stuck');

    runtime.suite("feature", () => {
      runtime.afterAll(async () => {
        await getEventEmitter().errorRaised({
          error: hookError,
          phase: "hook",
          metadata: { hook: { kind: "afterAll", source: "/project/src/suite.ts:7:3" } },
        });
        const combined = new Error("2 things failed at the end of the run");
        Object.defineProperty(combined, "cause", { value: [hookError, teardownError] });
        throw combined;
      });
      runtime.test("one", () => undefined);
    });

    const summary = await execute();

    expect(summary.success).toBe(false);
    expect(summary.hookFailures).toEqual([
      { kind: "AfterAll", source: "/project/src/suite.ts:7:3", error: hookError },
      { error: teardownError },
    ]);
  });

  it("does not fail the run for a scenario's own After hook, which the scenario reports", async () => {
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.suite("feature", () => {
      runtime.test("one", async () => {
        await getEventEmitter().errorRaised({
          error: new Error("cleanup failed"),
          phase: "hook",
          metadata: { hook: { kind: "afterScenario" } },
          pickle: { id: "p" } as never,
        });
      });
    });

    const summary = await execute();

    expect(summary).toMatchObject({ passed: 1, success: true });
    expect(summary.hookFailures).toBeUndefined();
  });
});

describe("createCliRuntime onCollected", () => {
  it("waits for each callback, one at a time and in registration order, before running the suites", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });

    runtime.onCollected?.(
      () =>
        new Promise<void>((resolve) => {
          calls.push("first starts");
          setTimeout(() => {
            calls.push("first ends");
            resolve();
          }, 20);
        })
    );
    runtime.onCollected?.(() => {
      calls.push("second");
    });
    runtime.suite("feature", () => {
      runtime.test("one", () => void calls.push("one"));
    });

    await execute();

    expect(calls).toEqual(["first starts", "first ends", "second", "one"]);
  });

  it("tells the callbacks whether anything is focused", async () => {
    const seen: boolean[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });
    runtime.onCollected?.(({ focused }) => void seen.push(focused));
    runtime.suite.only("focused", () => {
      runtime.test("one", () => undefined);
    });

    await execute();

    expect(seen).toEqual([true]);
  });

  it("does not fail the run when a callback rejects, and still runs the later ones", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ write: () => undefined });
    runtime.onCollected?.(() => Promise.reject(new Error("listener failed")), {
      feature: "Checkout",
      uri: "features/checkout.feature",
    });
    runtime.onCollected?.(() => void calls.push("second"));

    const summary = await execute();

    expect(summary.success).toBe(true);
    expect(calls).toEqual(["second"]);
    expect(warn).toHaveBeenCalledTimes(1);
    const [message, options] = warn.mock.calls[0] as [string, { code: string }];
    expect(options.code).toBe(COLLECTION_REPORT_FAILED_CODE);
    expect(options.code).toBe("AM3103");
    expect(message).toContain('feature "Checkout" (features/checkout.feature)');
    expect(message).toContain("listener failed");
    warn.mockRestore();
  });

  it("names the feature without a file, and says nothing about one when the source is unknown", async () => {
    const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => undefined);
    const { runtime, execute } = createCliRuntime({ write: () => undefined });
    runtime.onCollected?.(() => Promise.reject(new Error("one")), { feature: "No file" });
    runtime.onCollected?.(() => Promise.reject("two"));

    await execute();

    const messages = warn.mock.calls.map(([message]) => message as string);
    expect(messages[0]).toContain('of feature "No file" failed');
    expect(messages[0]).not.toContain("(");
    expect(messages[1]).toMatch(/^The report failed while features were collected: two\./);
    warn.mockRestore();
  });

  it("falls back to console.warn with the code when process.emitWarning is unavailable", async () => {
    vi.spyOn(process, "emitWarning", "get").mockReturnValue(
      undefined as unknown as typeof process.emitWarning
    );
    const consoleWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { runtime, execute } = createCliRuntime({ write: () => undefined });
    runtime.onCollected?.(() => Promise.reject(new Error("boom")), { feature: "F" });

    await execute();

    expect(consoleWarn.mock.calls[0]?.[0]).toMatch(/^AM3103: /);
    vi.restoreAllMocks();
  });
});
