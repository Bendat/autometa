import { afterEach, describe as vdescribe, expect as vexpect, it as vit, vi } from "vitest";

import type { ExecutorConfig } from "@autometa/config";
import { parseGherkin } from "@autometa/gherkin";
import { createExecutionAdapter, createScopes } from "@autometa/scopes";
import { buildTestPlan } from "@autometa/test-builder";

import type { ExecuteOptions } from "./index";

type QuarantineHold = NonNullable<ExecuteOptions<unknown>["quarantine"]>[number];

/**
 * The Jest executor reads Jest's globals when it is loaded, so the globals are put in place first and the module is loaded
 * after. Jest cannot skip a test that is running: a quarantined scenario that fails is passed, with a warning line.
 */

const SOURCE = `Feature: Till

  Scenario: the till rings up a sale
    When it is poked
`;

const hold: QuarantineHold = {
  index: 0,
  line: 3,
  entry: {
    feature: "features/till.feature",
    scenario: "the till rings up a sale",
    reason: "The till drops the second sale",
    owner: "till-team",
    since: "2026-12-01",
  },
};

interface Registered {
  readonly title: string;
  readonly run: () => Promise<void>;
}

async function registerWith(quarantine?: readonly QuarantineHold[]) {
  const tests: Registered[] = [];
  const suite = Object.assign((_title: string, handler: () => void) => handler(), { skip: vi.fn(), only: vi.fn() });
  const test = Object.assign(
    (title: string, run: () => Promise<void>) => {
      tests.push({ title, run });
    },
    { skip: vi.fn(), only: vi.fn() }
  );
  vi.stubGlobal("describe", suite);
  vi.stubGlobal("it", test);
  for (const hook of ["beforeAll", "afterAll", "beforeEach", "afterEach"]) {
    vi.stubGlobal(hook, vi.fn());
  }
  vi.stubGlobal("expect", { getState: () => ({ currentTestName: "the till rings up a sale" }) });
  vi.resetModules();
  const { execute } = await import("./index");

  const scopes = createScopes<Record<string, never>>();
  scopes.feature("Till", () => {
    scopes.scenario("the till rings up a sale", () => {
      scopes.when(/^it is poked$/, () => {
        throw new Error("the till dropped the sale");
      });
    });
  });
  const adapter = createExecutionAdapter(scopes.plan(), { worldFactory: async () => ({}) });
  const plan = buildTestPlan({ feature: parseGherkin(SOURCE), adapter });
  execute({ plan, adapter, config: { test: { timeout: 5000 } } as ExecutorConfig, ...(quarantine ? { quarantine } : {}) });
  return tests;
}

vdescribe("the Jest executor and a quarantine entry", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  vit("passes a scenario the entry holds, with a warning line that says it is held", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const tests = await registerWith([hold]);

    await vexpect(tests[0]?.run()).resolves.toBeUndefined();

    vexpect(warn).toHaveBeenCalledTimes(1);
    vexpect(String(warn.mock.calls[0]?.[0])).toContain("quarantined");
    vexpect(String(warn.mock.calls[0]?.[0])).toContain("The till drops the second sale");
  });

  vit("fails the same scenario when no entry holds it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const tests = await registerWith();

    await vexpect(tests[0]?.run()).rejects.toThrow("the till dropped the sale");
    vexpect(warn).not.toHaveBeenCalled();
  });
});
