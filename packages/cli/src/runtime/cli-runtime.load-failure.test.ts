import { describe, expect, it } from "vitest";

import { createCliRuntime } from "./cli-runtime";

describe("a feature that failed to load (D-63, AM2112)", () => {
  const register = (focus: "focused" | "plain") => {
    const { runtime, execute } = createCliRuntime();
    runtime.suite("Feature: Focused", () => {
      (focus === "focused" ? runtime.test.only : runtime.test)("a chosen scenario", () => undefined);
    });
    runtime.loadFailure?.("groups/api/login.feature", new Error("AM2112: no steps environment"));
    runtime.suite("Feature: Other", () => {
      runtime.test("an unfocused scenario", () => undefined);
    });
    return execute;
  };

  it("fails the run without a focus", async () => {
    const summary = await register("plain")();
    expect(summary.success).toBe(false);
    expect(summary.failed).toBe(1);
    expect(summary.passed).toBe(2);
  });

  it("is not skipped because another feature has a focused scenario", async () => {
    const summary = await register("focused")();
    expect(summary.success).toBe(false);
    expect(summary.failed).toBe(1);
    const failure = summary.scenarios.find((scenario) => scenario.name === "groups/api/login.feature");
    expect(failure?.status).toBe("failed");
    // The focus still applies to the scenarios the user wrote.
    expect(summary.scenarios.find((scenario) => scenario.name === "an unfocused scenario")?.status).toBe("skipped");
  });

  it("is not made pending by a dry run", async () => {
    const { runtime, execute } = createCliRuntime({ dryRun: true });
    runtime.loadFailure?.("groups/api/login.feature", new Error("AM2112: no steps environment"));
    const summary = await execute();
    expect(summary.failed).toBe(1);
    expect(summary.success).toBe(false);
  });
});
