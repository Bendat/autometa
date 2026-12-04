import { describe, expect, it, vi } from "vitest";

import { createCliRuntime } from "./cli-runtime";

describe("createCliRuntime suite hooks", () => {
  it("runs beforeAll and afterAll around the tests of the suite, not at registration", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ reporters: [] });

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
    const { runtime, execute } = createCliRuntime({ reporters: [] });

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
    const { runtime, execute } = createCliRuntime({ reporters: [] });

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
    const { runtime, execute } = createCliRuntime({ reporters: [] });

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
    const { runtime, execute } = createCliRuntime({ reporters: [] });

    runtime.suite("mixed", () => {
      runtime.beforeAll(() => void calls.push("before"));
      runtime.afterAll(() => void calls.push("after"));
      runtime.test.skip("skipped", () => undefined);
      runtime.test("runs", () => void calls.push("runs"));
    });

    await execute();

    expect(calls).toEqual(["before", "runs", "after"]);
  });

  it("logs a failing hook and carries on, so the tests and afterAll still run", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ reporters: [] });

    runtime.suite("feature", () => {
      runtime.beforeAll(() => {
        throw new Error("setup failed");
      });
      runtime.afterAll(() => void calls.push("after"));
      runtime.test("one", () => void calls.push("one"));
    });

    await execute();

    expect(calls).toEqual(["one", "after"]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});

describe("createCliRuntime onCollected", () => {
  it("waits for each callback, one at a time and in registration order, before running the suites", async () => {
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ reporters: [] });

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
    const { runtime, execute } = createCliRuntime({ reporters: [] });
    runtime.onCollected?.(({ focused }) => void seen.push(focused));
    runtime.suite.only("focused", () => {
      runtime.test("one", () => undefined);
    });

    await execute();

    expect(seen).toEqual([true]);
  });

  it("does not fail the run when a callback rejects, and still runs the later ones", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const calls: string[] = [];
    const { runtime, execute } = createCliRuntime({ reporters: [] });
    runtime.onCollected?.(() => Promise.reject(new Error("listener failed")));
    runtime.onCollected?.(() => void calls.push("second"));

    const summary = await execute();

    expect(summary.success).toBe(true);
    expect(calls).toEqual(["second"]);
    expect(warn.mock.calls[0]?.[0]).toContain("listener failed");
    warn.mockRestore();
  });
});
