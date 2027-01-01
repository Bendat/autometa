import { describe, expect, it } from "vitest";
import { loadExitCode, type LoadEnd } from "./perf-exit-code";

/** A load that ran its course, held its thresholds and tore down: each row changes what it names. */
const clean: LoadEnd = {
  interrupted: false,
  thresholdsHeld: true,
  stoppedOnFail: false,
  incomplete: false,
  teardownFailed: false,
  endedWorkers: 0,
};

describe("a load's exit code", () => {
  it.each<[string, Partial<LoadEnd>, number]>([
    ["ran its course and held", {}, 0],
    ["a threshold failed", { thresholdsHeld: false }, 8],
    ["stopOnFail stopped it", { stoppedOnFail: true, thresholdsHeld: false }, 8],
    ["a worker was lost or a limit stopped it", { incomplete: true }, 1],
    ["a worker was lost, and a threshold failed", { incomplete: true, thresholdsHeld: false }, 8],
    ["something failed to tear down", { teardownFailed: true }, 1],
    ["something failed to tear down, and a threshold failed", { teardownFailed: true, thresholdsHeld: false }, 8],
    ["a worker was ended after the grace", { endedWorkers: 1 }, 1],
    ["a worker was ended after the grace, and a threshold failed", { endedWorkers: 1, thresholdsHeld: false }, 8],
    ["a worker was ended after the grace of a load stopped with Ctrl-C", { endedWorkers: 1, interrupted: true }, 130],
    ["stopped with Ctrl-C, whatever else", { interrupted: true, thresholdsHeld: false, incomplete: true, teardownFailed: true }, 130],
  ])("%s: %i", (_case, change, code) => {
    expect(loadExitCode({ ...clean, ...change })).toBe(code);
  });
});
