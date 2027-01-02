import { spawn } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, "..", "..");
const sourceEntry = join(packageDir, "src", "index.ts").replace(/\\/gu, "/");
const workDir = join(packageDir, ".conformance", "parameter-world");
const vitestBin = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");

const FILES: Record<string, string> = {
  "package.json": `{ "name": "parameter-world-project", "private": true, "type": "module" }\n`,
  "vitest.config.ts": `import { defineConfig } from "vitest/config";
import { autometa } from ${JSON.stringify(sourceEntry)};

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["**/*.feature"], pool: "forks" },
});
`,
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["suite.ts"] } },
});
`,
  "suite.ts": `import { defineParameterType, defineSuite, slot } from "@autometa/suite-tree";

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
  "features/orders.feature": `Feature: Orders
  Scenario: By nickname
    Given I place the first order
    Then I open the first order

  Scenario: A nickname nobody placed
    Given I place the first order
    Then I open the second order
`,
};

/** The Vitest host runs a feature through the same executor: resolve is given the step's world there too. */
describe("a parameter type's resolve under Vitest", () => {
  it("reads the scenario's state, and fails the step with the type's name when it cannot", async () => {
    rmSync(workDir, { recursive: true, force: true });
    for (const [rel, content] of Object.entries(FILES)) {
      const target = join(workDir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(VITEST|AUTOMETA_|CUCUMBER_FILTER_TAGS)/u.test(key) && key !== "NODE_ENV")
    );

    const { code, output } = await new Promise<{ code: number; output: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [vitestBin, "run"], {
        cwd: workDir,
        env: { ...env, NO_COLOR: "1", AUTOMETA_CACHE_DIR: join(workDir, ".cache") },
      });
      let written = "";
      child.stdout.on("data", (chunk: Buffer) => (written += chunk.toString()));
      child.stderr.on("data", (chunk: Buffer) => (written += chunk.toString()));
      child.on("error", reject);
      child.on("close", (status) => resolve({ code: status ?? 1, output: written }));
    });

    expect(code, output).toBe(1);
    expect(output).toContain("parameter type {order}: nobody placed the second order");
    expect(output).toMatch(/Tests\s+1 failed \| 1 passed/u);
  }, 120_000);
});
