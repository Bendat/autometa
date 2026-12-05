import { describe, expect, it } from "vitest";

import { runnerExitCode } from "./runner-exit-code";

describe("runnerExitCode", () => {
  it("passes a normal exit code through", () => {
    expect(runnerExitCode(0, null)).toBe(0);
    expect(runnerExitCode(1, null)).toBe(1);
    expect(runnerExitCode(2, null)).toBe(2);
    expect(runnerExitCode(3, null)).toBe(3);
    expect(runnerExitCode(78, null)).toBe(78);
  });

  it("keeps the code when both a code and a signal are given", () => {
    expect(runnerExitCode(0, "SIGTERM")).toBe(0);
  });

  it("reports 128 plus the signal number for a runner killed by a signal", () => {
    expect(runnerExitCode(null, "SIGINT")).toBe(130);
    expect(runnerExitCode(null, "SIGTERM")).toBe(143);
    expect(runnerExitCode(null, "SIGKILL")).toBe(137);
  });

  it("reports 1 for a signal it does not know", () => {
    expect(runnerExitCode(null, "SIGNOTREAL")).toBe(1);
  });

  it("reports 1 when there is neither a code nor a signal", () => {
    expect(runnerExitCode(null, null)).toBe(1);
  });
});
