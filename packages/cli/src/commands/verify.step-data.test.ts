import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { registerVerifyCommand, verifyProject } from "./verify";

/**
 * `autometa verify` on a suite-tree project whose feature gives a step a table or doc string its definition does not
 * declare (AM2302, AM2309), or lacks one it declares (AM2301). The plan reports them before anything runs, at the feature
 * line, with the code the step's start gives.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify-step-data");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/root.steps.ts"] } },
});
`;

const STEPS = `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
export const { Given, When, tableOf } = root;

Given("I place these orders", () => undefined);
Given("I weigh these beans", { table: tableOf() }, () => undefined);
When("I add a note", { docString: root.docStringOf().optional() }, () => undefined);
`;

const FEATURE = `Feature: Orders

  Scenario: A table the step does not declare
    Given I place these orders
      | drink | size |
      | Latte | L    |

  Scenario: A table the step declares and the feature leaves out
    Given I weigh these beans

  Scenario: An optional doc string left out
    When I add a note
`;

let base: string;
let counter = 0;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (files: Record<string, string>): string => {
  counter += 1;
  const root = join(base, `project-${counter}`);
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

const env = (): NodeJS.ProcessEnv => {
  const copy = { ...process.env };
  for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) {
    delete copy[key];
  }
  return copy;
};

const project = (): string =>
  write({ "autometa.config.ts": CONFIG, "steps/root.steps.ts": STEPS, "features/orders.feature": FEATURE });

describe("verify: a table or doc string that does not fit its definition", () => {
  it("fails the resolve stage with exit 4, one error per step at the feature line, naming the definition", async () => {
    const { report } = await verifyProject({ cwd: project(), env: env(), allStages: true });

    expect(report.ok).toBe(false);
    expect(report.exitCode).toBe(4);
    expect(report.stages.map((stage) => [stage.name, "skipped" in stage ? stage.skipped : stage.ok ? "ok" : "failed"])).toEqual([
      ["parse", "ok"],
      ["resolve", "failed"],
      ["bind", "ok"],
    ]);
    expect(report.diagnostics.map((entry) => [entry.code, entry.severity, entry.location?.file, entry.location?.line])).toEqual([
      ["AM2302", "error", "features/orders.feature", 4],
      ["AM2301", "error", "features/orders.feature", 9],
    ]);
    expect(report.diagnostics[0]?.message).toContain("has a table in the feature, but its definition declares none");
    expect(report.diagnostics[0]?.details).toMatchObject({ step: "Given I place these orders", definition: { file: "steps/root.steps.ts" } });
    expect(report.diagnostics[1]?.message).toContain("The step declares a table, but this step has none");
  });

  it("is clean once the feature gives each step what its definition declares", async () => {
    const root = write({
      "autometa.config.ts": CONFIG,
      "steps/root.steps.ts": STEPS,
      "features/orders.feature": `Feature: Orders

  Scenario: Orders
    Given I place these orders
    Given I weigh these beans
      | bean  | grams |
      | Kenya | 250   |
    When I add a note
      """
      extra foam
      """
`,
    });

    const { report } = await verifyProject({ cwd: root, env: env(), allStages: true });

    expect(report.diagnostics).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  describe("on the command line", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      process.exitCode = undefined;
    });

    const run = async (root: string, args: string[]): Promise<{ stdout: string; exitCode: number | undefined }> => {
      const program = new Command().exitOverride();
      registerVerifyCommand(program);
      const chunks: string[] = [];
      vi.spyOn(process, "cwd").mockReturnValue(root);
      vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
        chunks.push(String(chunk));
        return true;
      });
      vi.spyOn(console, "log").mockImplementation((text: unknown) => {
        chunks.push(`${String(text)}\n`);
      });
      await program.parseAsync(["node", "autometa", "verify", ...args]);
      return { stdout: chunks.join(""), exitCode: process.exitCode as number | undefined };
    };

    it("prints the finding with its feature file and line, and exits 4", async () => {
      const { stdout, exitCode } = await run(project(), []);

      expect(stdout).toContain("Steps whose table or doc string does not fit their definition (2)");
      expect(stdout).toContain("features/orders.feature");
      expect(stdout).toContain("line 4  Given I place these orders");
      expect(stdout).toContain("AM2302:");
      expect(stdout).toContain("line 9  Given I weigh these beans");
      expect(stdout).toContain("AM2301:");
      expect(stdout).toMatch(/Not ok \(exit 4\)/u);
      expect(exitCode).toBe(4);
    });

    it("--json carries the same findings with their locations", async () => {
      const { stdout, exitCode } = await run(project(), ["--json"]);
      const report = JSON.parse(stdout) as { ok: boolean; exitCode: number; diagnostics: { code: string; location?: { file: string; line: number } }[] };

      expect(exitCode).toBe(4);
      expect(report.ok).toBe(false);
      expect(report.diagnostics.map((entry) => [entry.code, entry.location?.file, entry.location?.line])).toEqual([
        ["AM2302", "features/orders.feature", 4],
        ["AM2301", "features/orders.feature", 9],
      ]);
    });

  describe("a table whose header does not fit the columns its step declares (AM2303, AM2304)", () => {
    const SCOPED_CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["steps/root.steps.ts", "groups/**/node.ts", "groups/**/*.steps.ts"] },
    modules: { stepScoping: "scoped", discover: "groups" },
  },
});
`;

    /** The step is on the `cart` module of the discovered `shop` group, with scoped step visibility. */
    const scoped = (): string =>
      write({
        "autometa.config.ts": SCOPED_CONFIG,
        "steps/root.steps.ts": STEPS,
        "groups/shop/node.ts": `import { root } from "../../steps/root.steps";

export const shop = root.group("shop", {});
export const cart = shop.module("cart", {});
`,
        "groups/shop/cart/cart.steps.ts": `import { cart } from "../node";

cart.Given("I fly from the field", { table: cart.tableOf({ from: "string" }) }, () => undefined);
cart.Given("I land at {word}", { table: cart.tableOf({ latitude: "string", longitude: "string" }) }, () => undefined);
`,
        "groups/shop/cart/flights.feature": `Feature: Flights

  Scenario: Two tables for one step
    Given I fly from the field
      | name | from |
      | Ada  | Lyon |

  Scenario: The same step, the table it declares
    Given I fly from the field
      | from |
      | Lyon |

  Scenario: An extra column on a typed table
    Given I land at Nice
      | latitude | longitude | altitude |
      | 43.7     | 7.2       | 12       |
`,
      });

    it("fails the resolve stage with exit 4, one error per undeclared column at the feature line", async () => {
      const { report } = await verifyProject({ cwd: scoped(), env: env(), allStages: true });

      expect(report.ok).toBe(false);
      expect(report.exitCode).toBe(4);
      expect(report.diagnostics.map((entry) => [entry.code, entry.severity, entry.location?.file, entry.location?.line])).toEqual([
        ["AM2304", "error", "groups/shop/cart/flights.feature", 4],
        ["AM2304", "error", "groups/shop/cart/flights.feature", 14],
      ]);
      expect(report.diagnostics[0]?.message).toContain("Column 'name' is not one of the columns the step declares ('from')");
      expect(report.diagnostics[1]?.message).toContain("Column 'altitude' is not one of the columns the step declares");
    });

    it("prints the findings under the step-data heading, and --strict --json carries them with exit 4", async () => {
      const root = scoped();
      const text = await run(root, []);

      expect(text.stdout).toContain("Steps whose table or doc string does not fit their definition (2)");
      expect(text.stdout).toContain("line 4  Given I fly from the field");
      expect(text.stdout).toContain("AM2304:");
      expect(text.exitCode).toBe(4);

      process.exitCode = undefined;
      const json = await run(root, ["--strict", "--json"]);
      const report = JSON.parse(json.stdout) as { exitCode: number; diagnostics: { code: string }[] };

      expect(json.exitCode).toBe(4);
      expect(report.diagnostics.map((entry) => entry.code)).toEqual(["AM2304", "AM2304"]);
    });
  });
  });
});
