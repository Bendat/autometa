import { describe, expect, it, vi } from "vitest";

/**
 * D-111: what a suite keeps for a worker (its `worker` fixtures, `BeforeAll`, `AfterAll`) ends with the Playwright worker
 * process. The runtime hands that end to one automatic, worker-scoped fixture; Playwright tears it down when it ends the
 * worker.
 */

type FixtureBody = (fixtures: object, use: () => Promise<void>) => Promise<void>;
type FixtureDefinition = [FixtureBody, { scope: string; auto: boolean; timeout: number }];

const { extend } = vi.hoisted(() => ({ extend: vi.fn() }));

vi.mock("@playwright/test", () => {
  const test = Object.assign(vi.fn(), {
    describe: Object.assign(vi.fn(), { skip: vi.fn(), only: vi.fn() }),
    skip: vi.fn(),
    only: vi.fn(),
    beforeAll: vi.fn(),
    afterAll: vi.fn(),
    beforeEach: vi.fn(),
    afterEach: vi.fn(),
    setTimeout: vi.fn(),
  });
  extend.mockImplementation(() => test);
  Object.assign(test, { extend });
  return { test, expect: vi.fn() };
});

import { playwrightRuntime } from "../index";

const definition = (): FixtureDefinition => {
  const fixtures = extend.mock.calls[0]?.[0] as { autometaWorkerEnd: FixtureDefinition };
  return fixtures.autometaWorkerEnd;
};

/** Runs the fixture the way Playwright does: up to `use()`, then the test of the worker, then the teardown. */
const runWorker = async (log: string[]): Promise<void> => {
  const [body] = definition();
  await body({}, async () => {
    log.push("tests");
  });
};

describe("the Playwright runtime's end of the worker", () => {
  it("declares one automatic, worker-scoped fixture, with the time a pool needs to close", () => {
    expect(extend).toHaveBeenCalledTimes(1);
    const [, options] = definition();
    expect(options).toMatchObject({ scope: "worker", auto: true, timeout: 60_000 });
  });

  it("runs a handler given to afterWorker after the worker's tests, and not before", async () => {
    const log: string[] = [];
    playwrightRuntime.afterWorker?.(() => {
      log.push("worker end");
    });
    expect(log).toEqual([]);
    await runWorker(log);
    expect(log).toEqual(["tests", "worker end"]);
  });

  it("runs the same handler once, however many features give it", async () => {
    const log: string[] = [];
    const handler = () => {
      log.push("same");
    };
    playwrightRuntime.afterWorker?.(handler);
    playwrightRuntime.afterWorker?.(handler);
    playwrightRuntime.afterWorker?.(handler);
    await runWorker(log);
    expect(log.filter((entry) => entry === "same")).toEqual(["same"]);
  });

  it("rejects the teardown when a handler throws, so Playwright reports it as an error outside any test", async () => {
    playwrightRuntime.afterWorker?.(() => {
      throw new Error("pool stuck");
    });
    await expect(runWorker([])).rejects.toThrow("pool stuck");
  });
});
