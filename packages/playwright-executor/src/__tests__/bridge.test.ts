import { resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sharedState } from "@autometa/errors";
import { getEventEmitter, resetEventBus } from "@autometa/events";

/** What Playwright was asked to do: the attachments, and the steps with the place each was given. */
const playwright = vi.hoisted(() => ({
  attached: [] as Array<{ name: string; body: unknown }>,
  steps: [] as Array<{ title: string; location?: { file: string; line: number; column: number } }>,
}));

vi.mock("@playwright/test", () => {
  const info = {
    attach: async (name: string, options: { body: unknown }) => {
      playwright.attached.push({ name, body: options.body });
    },
  };
  type Where = { file: string; line: number; column: number };
  const step = Object.assign(
    async (title: string, body: (step: { skip: () => void }) => unknown, options: { location?: Where } = {}) => {
      playwright.steps.push({ title, ...(options.location ? { location: options.location } : {}) });
      return body({ skip: () => undefined });
    },
    {
      skip: async (title: string, _body: unknown, options: { location?: Where } = {}) => {
        playwright.steps.push({ title, ...(options.location ? { location: options.location } : {}) });
      },
    }
  );
  const test: Record<string, unknown> = { info: () => info, step };
  test.extend = () => test;
  return { test, expect: () => undefined };
});

const attachment = (name: string, body: string, mediaType = "text/plain") =>
  getEventEmitter().attachmentAdded({ body, encoding: "identity", mediaType, name });

/**
 * Every test here loads the package's whole module graph again (`loadCopy`), which a coverage run's instrumentation makes slow
 * enough on a CI runner to pass vitest's default five seconds; the work is the same, only slower.
 */
const LOADS_COPIES = 30_000;

/** A fresh copy of the package's modules, as a second install or the other module format would load. */
const loadCopy = async () => {
  vi.resetModules();
  const [listener, hostSteps, runtime] = await Promise.all([import("../listener"), import("../host-steps"), import("../index")]);
  return { listener, hostSteps, runtime: runtime.playwrightRuntime };
};

beforeEach(() => {
  resetEventBus();
  playwright.attached.length = 0;
  playwright.steps.length = 0;
  sharedState("@autometa/playwright-executor/bridge", 1, "@autometa/playwright-executor").clear();
  sharedState("@autometa/project/root", 1, "@autometa/project").clear();
});

afterEach(() => {
  resetEventBus();
});

describe("two copies of the package in one worker", () => {
  it("forward an attachment once, and gather a step's log entries into one `log` attachment", async () => {
    const first = await loadCopy();
    const second = await loadCopy();
    // Each copy installs its listeners, as each would when its own `execute` registers a feature.
    first.listener.installScenarioListeners(() => process.cwd());
    second.listener.installScenarioListeners(() => process.cwd());
    // The step is run by the first copy's runtime.
    const steps = first.hostSteps.createHostSteps(() => process.cwd());

    await steps.step({ kind: "step", title: "When the customer orders 2 latte" }, async () => {
      await attachment("customer", "Maya");
      await attachment("log", "placing 2 latte", "text/x.cucumber.log+plain");
      await attachment("log", "the till is slow", "text/x.cucumber.log+plain;level=warn");
    });

    expect(playwright.attached.filter((entry) => entry.name === "customer")).toHaveLength(1);
    const logs = playwright.attached.filter((entry) => entry.name === "log");
    expect(logs).toHaveLength(1);
    expect(logs[0]?.body).toBe("placing 2 latte\nwarn  the till is slow");
  }, LOADS_COPIES);
});

describe("where a feature's steps are placed", () => {
  it("is the project's recorded root, not the folder Playwright was started in", async () => {
    const root = resolve("/an/autometa/project");
    sharedState<{ readonly root: string }>("@autometa/project/root", 1, "@autometa/project").set({ root });
    const { runtime } = await loadCopy();

    await runtime.step?.(
      { kind: "step", title: "Given the customer is Maya", location: { file: "features/orders.feature", line: 4, column: 5 } },
      async () => undefined
    );
    await runtime.skippedStep?.({ kind: "step", title: "And the bill is 8", location: { file: "features/orders.feature", line: 8, column: 5 } });

    expect(playwright.steps.map((step) => step.location?.file)).toEqual([
      resolve(root, "features/orders.feature"),
      resolve(root, "features/orders.feature"),
    ]);
  }, LOADS_COPIES);

  it("is the folder Playwright runs in when no project root was recorded", async () => {
    const { runtime } = await loadCopy();

    await runtime.step?.(
      { kind: "step", title: "Given the customer is Maya", location: { file: "features/orders.feature", line: 4, column: 5 } },
      async () => undefined
    );

    expect(playwright.steps[0]?.location?.file).toBe(resolve(process.cwd(), "features/orders.feature"));
  }, LOADS_COPIES);
});
