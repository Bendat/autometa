import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-parameter-world");

const FILES: Record<string, string> = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
  "src/suite.ts": `import { defineParameterType, defineSuite, slot } from "@autometa/autometa";

const order = defineParameterType({
  name: "order",
  regexp: /the \\w+ order/,
  transformer: async (nickname, world) => {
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
  "src/features/orders.feature": `Feature: Orders
  Scenario: By nickname
    Given I place the first order
    Then I open the first order
`,
};

/** The standalone host: a transformer that declares the world is given the step's own. */
describe("a parameter type's transformer on a standalone run", () => {
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(workRoot, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    process.env["AUTOMETA_CACHE_DIR"] = join(workRoot, ".cache");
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
  }, 60_000);
});
