import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-parameter-world");

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, events: ["./src/events.ts"] },
});
`,
  "src/suite.ts": `import { defineParameterType, defineSuite, slot } from "@autometa/autometa";

const order = defineParameterType({
  name: "order",
  regexp: /the \\w+ order/,
  transformer: (nickname) => nickname,
  resolve: async (nickname, world) => {
    await Promise.resolve();
    const number = world.state.orders?.get(nickname);
    if (number === undefined) {
      throw new Error(\`nobody placed \${nickname}\`);
    }
    return number as number;
  },
});

export const root = defineSuite({ state: { orders: slot<Map<string, number>>() }, parameterTypes: [order] });
root.Given("I place the first order", (world) => {
  world.state.orders = new Map([["the first order", 41]]);
});
root.Then("I open {order}", (number) => {
  if (number !== 41) {
    throw new Error(\`opened \${String(number)}\`);
  }
});
`,
  "src/events.ts": `import { appendFileSync } from "node:fs";
import { join } from "node:path";

import { registerTestListener } from "@autometa/autometa/events";

const write = (kind: string, args: unknown) => appendFileSync(join(process.cwd(), "events.jsonl"), JSON.stringify([kind, args]) + "\\n");

registerTestListener({
  onStepStarted({ event }) {
    write("started", event.metadata?.args);
  },
  onStepCompleted({ event }) {
    write("completed", event.metadata?.args);
  },
});
`,
  "src/features/orders.feature": `Feature: Orders
  Scenario: By nickname
    Given I place the first order
    Then I open the first order
`,
};

/** The standalone host: `resolve` is given the step's own world. */
describe("a parameter type's resolve on a standalone run", () => {
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(workRoot, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    process.env["AUTOMETA_CACHE_DIR"] = join(workRoot, ".cache");
    vi.spyOn(process, "cwd").mockReturnValue(workRoot);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterAll(() => {
    vi.restoreAllMocks();
    rmSync(workRoot, { recursive: true, force: true });
    if (savedCache === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = savedCache;
    }
  });

  it("resolves a nickname from the scenario's state", async () => {
    const summary = await runFeatures({ cwd: workRoot, mode: "standalone" });
    expect([summary.passed, summary.failed]).toEqual([1, 0]);
    // The second step's argument is the captured text until `resolve` has run, then what it returned.
    const events = readFileSync(join(workRoot, "events.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as unknown);
    expect(events.slice(-2)).toEqual([
      ["started", ["the first order"]],
      ["completed", [41]],
    ]);
  }, 60_000);
});

const RETRIED: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, test: { retries: 1, timeout: 10_000 } },
});
`,
  "src/suite.ts": `import { appendFileSync } from "node:fs";
import { join } from "node:path";

import { defineParameterType, defineSuite } from "@autometa/autometa";

const note = (text: string) => appendFileSync(join(process.cwd(), "calls.log"), text + "\\n");
const later = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));
let attempts = 0;

const slow = defineParameterType({
  name: "slow",
  regexp: /slow/,
  transformer: async (text) => {
    const attempt = ++attempts;
    // The first attempt's conversion outlasts its step, and settles while the second attempt runs.
    await later(attempt === 1 ? 150 : 1);
    return attempt;
  },
});
const late = defineParameterType({
  name: "late",
  regexp: /late/,
  transformer: (text) => text,
  resolve: (text) => {
    note("resolve during attempt " + attempts);
    return text;
  },
});

export const root = defineSuite({ parameterTypes: [slow, late] });
root.Given("{slow} then {late}", { timeout: 100 }, (attempt) => {
  note("handled attempt " + attempt);
});
root.Then("a while passes", async () => {
  await later(200);
});
`,
  "src/features/late.feature": `Feature: Late
  Scenario: Retried
    Given slow then late
    Then a while passes
`,
};

describe("a conversion that outlasts its step, on a retried scenario", () => {
  const retryRoot = join(packageDir, ".conformance", "run-parameter-world-retry");
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];

  beforeAll(() => {
    rmSync(retryRoot, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(RETRIED)) {
      const target = join(retryRoot, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    process.env["AUTOMETA_CACHE_DIR"] = join(retryRoot, ".cache");
    vi.spyOn(process, "cwd").mockReturnValue(retryRoot);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterAll(() => {
    vi.restoreAllMocks();
    rmSync(retryRoot, { recursive: true, force: true });
    if (savedCache === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = savedCache;
    }
  });

  it("calls no resolve for the first attempt while the second runs", async () => {
    const summary = await runFeatures({ cwd: retryRoot, mode: "standalone" });
    expect([summary.passed, summary.failed]).toEqual([1, 0]);
    expect(readFileSync(join(retryRoot, "calls.log"), "utf8").trim().split("\n")).toEqual(["resolve during attempt 2", "handled attempt 2"]);
  }, 60_000);
});
