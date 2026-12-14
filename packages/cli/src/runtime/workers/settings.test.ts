import { describe, expect, it } from "vitest";

import { parseWorkersFlag, resolveWorkers, WORKERS_ENV_VAR } from "./settings";

const config = (workers?: number | "auto") => ({ test: workers === undefined ? {} : { workers } }) as never;

describe("resolveWorkers", () => {
  it("is 1 by default: nothing is forked", () => {
    expect(resolveWorkers(config(), undefined, {}, 8)).toEqual({ workers: 1, source: "test.workers" });
  });

  it("reads test.workers", () => {
    expect(resolveWorkers(config(3), undefined, {}, 8)).toEqual({ workers: 3, source: "test.workers" });
  });

  it("lets AUTOMETA_WORKERS override the config, and the flag override both", () => {
    const env = { [WORKERS_ENV_VAR]: "5" };
    expect(resolveWorkers(config(3), undefined, env, 8)).toEqual({ workers: 5, source: WORKERS_ENV_VAR });
    expect(resolveWorkers(config(3), 2, env, 8)).toEqual({ workers: 2, source: "--workers" });
  });

  it("takes half the processors for auto, rounded down, and at least 1", () => {
    expect(resolveWorkers(config("auto"), undefined, {}, 8).workers).toBe(4);
    expect(resolveWorkers(config("auto"), undefined, {}, 7).workers).toBe(3);
    expect(resolveWorkers(config("auto"), undefined, {}, 1).workers).toBe(1);
    expect(resolveWorkers(config(), "auto", {}, 10)).toEqual({ workers: 5, source: "--workers" });
    expect(resolveWorkers(config(), undefined, { [WORKERS_ENV_VAR]: "auto" }, 6)).toEqual({ workers: 3, source: WORKERS_ENV_VAR });
  });

  it("ignores an empty AUTOMETA_WORKERS", () => {
    expect(resolveWorkers(config(2), undefined, { [WORKERS_ENV_VAR]: "  " }, 8).workers).toBe(2);
  });

  it.each(["0", "-1", "1.5", "many", "AUTO", "2 workers"])("refuses AUTOMETA_WORKERS=%s with AM1024 and exit code 2", (value) => {
    expect(() => resolveWorkers(config(), undefined, { [WORKERS_ENV_VAR]: value }, 8)).toThrow(
      expect.objectContaining({ code: "AM1024", exitCode: 2, message: expect.stringContaining(WORKERS_ENV_VAR) })
    );
  });
});

describe("parseWorkersFlag", () => {
  it("takes a whole number of 1 or more, or auto", () => {
    expect(parseWorkersFlag("4")).toBe(4);
    expect(parseWorkersFlag(" 1 ")).toBe(1);
    expect(parseWorkersFlag("auto")).toBe("auto");
  });

  it.each(["0", "-2", "1.5", "lots", ""])("is a usage error for %j", (value) => {
    expect(() => parseWorkersFlag(value)).toThrow(/whole number of workers, 1 or more, or "auto"/u);
  });
});
