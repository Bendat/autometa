import { describe, expect, it, vi } from "vitest";

import { createCliRuntime } from "./cli-runtime";

describe("createCliRuntime dry run", () => {
  it("runs handlers so steps can be resolved, reporting clean scenarios as pending", async () => {
    const handler = vi.fn();
    const { runtime, execute } = createCliRuntime({ dryRun: true, write: () => undefined });

    runtime.suite("feature", () => {
      runtime.test("resolves", handler);
    });

    const summary = await execute();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(summary.pending).toBe(1);
    expect(summary.passed).toBe(0);
    expect(summary.success).toBe(true);
    expect(summary.scenarios[0]?.reason).toBe("dry run");
  });

  it("fails the run when a handler reports unresolved steps", async () => {
    const { runtime, execute } = createCliRuntime({ dryRun: true, write: () => undefined });

    runtime.suite("feature", () => {
      runtime.test("undefined step", () => {
        throw new Error("Undefined step at features/a.feature:3");
      });
    });

    const summary = await execute();

    expect(summary.failed).toBe(1);
    expect(summary.success).toBe(false);
    expect(summary.scenarios[0]?.error?.message).toContain("features/a.feature:3");
  });

  it("does not run skipped scenarios", async () => {
    const handler = vi.fn();
    const { runtime, execute } = createCliRuntime({ dryRun: true, write: () => undefined });

    runtime.suite("feature", () => {
      runtime.test.skip("skipped", handler);
    });

    const summary = await execute();
    expect(handler).not.toHaveBeenCalled();
    expect(summary.pending).toBe(1);
  });
  it("keeps a scenario the executor declared skipped with a reason (no-steps) skipped, with its reason, not pending", async () => {
    const { runtime, execute } = createCliRuntime({ dryRun: true, write: () => undefined });

    runtime.suite("feature", () => {
      runtime.test.skipWithReason?.("not written yet", "no-steps");
      runtime.test.skip("filtered out", () => undefined);
    });

    const summary = await execute();

    expect(summary.scenarios.map((scenario) => [scenario.name, scenario.status, scenario.reason])).toEqual([
      ["not written yet", "skipped", "no-steps"],
      ["filtered out", "pending", "dry run"],
    ]);
    expect([summary.skipped, summary.pending]).toEqual([1, 1]);
    expect(summary.success).toBe(true);
  });
});
