import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { VERIFY_SCHEMA, type VerifyReport } from "../verify/types";

import { registerVerifyCommand, verifyProject } from "./verify";

/**
 * `autometa verify` against small projects on disk. The scratch folders sit under
 * `packages/cli/.conformance`, below this package's `node_modules`, which holds `@autometa/config`
 * and `@autometa/runner` for the files in them.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "verify");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: {
      features: ["features", "groups"],
      steps: ["steps/common.steps.ts", "groups/**/autometa.steps.ts", "groups/**/steps/*.steps.ts"],
    },
    modules: {
      stepScoping: "scoped",
      groups: {
        "admin-api": { root: "groups/admin-api", modules: ["contract-repair"] },
        shop: { root: "groups/shop", modules: ["cart"] },
      },
    },
  },
});
`;

const BASE = `import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
`;

const ROOT_STEPS = `import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;

Given("the service is up", () => {});
Given("a user is signed in", () => {});
`;

/** The project `steps.test.ts` uses: one undefined, one ambiguous and one out-of-scope step. */
const BROKEN: Record<string, string> = {
  "autometa.config.ts": CONFIG,
  "steps/base-runner.ts": BASE,
  "steps/common.steps.ts": ROOT_STEPS,
  "groups/admin-api/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("admin-api").steps();
export const { Given, When } = stepsEnvironment;

Given("an admin signs in", () => {});
`,
  "groups/admin-api/contract-repair/steps/repair.steps.ts": `import { Given } from "../../autometa.steps";

Given("a contract needs repair", () => {});
`,
  "groups/shop/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("shop").steps();
export const { Given } = stepsEnvironment;

Given("a shopper arrives", () => {});
Given("a {word} arrives", () => {});
`,
  "groups/shop/cart/steps/cart.steps.ts": `import { Given } from "../../autometa.steps";

Given("the cart has {int} items", () => {});
`,
  "groups/admin-api/contract-repair/repair.feature": `@repair
Feature: Contract repair

  Scenario: An admin repairs a contract
    Given the service is up
    And an admin signs in
    And a contract needs repair
    When the admin repairs the contract
    And a shopper arrives
`,
  "groups/shop/cart/cart.feature": `Feature: Cart

  @smoke
  Scenario: A shopper fills a cart
    Given a user is signed in
    And the cart has 2 items
    And a shopper arrives
`,
};

/** The same project with the three findings fixed: every step has one definition its feature sees. */
const CLEAN: Record<string, string> = {
  ...BROKEN,
  "groups/admin-api/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("admin-api").steps();
export const { Given, When } = stepsEnvironment;

Given("an admin signs in", () => {});
Given("a shopper arrives", () => {});
When("the admin repairs the contract", () => {});
`,
  "groups/shop/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("shop").steps();
export const { Given } = stepsEnvironment;

Given("a shopper arrives", () => {});
`,
};

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (name: string, files: Record<string, string>, extra: Record<string, string> = {}): string => {
  const root = join(base, name);
  for (const [path, content] of Object.entries({ ...files, ...extra })) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

const environmentKeys = ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"];
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const key of environmentKeys) {
    delete env[key];
  }
  return env;
};

/** The stage names and what each did, without the timings. */
const stageStates = (report: VerifyReport): Record<string, string> =>
  Object.fromEntries(report.stages.map((stage) => [stage.name, "skipped" in stage ? stage.skipped : stage.ok ? "ok" : "failed"]));

const codes = (report: VerifyReport): string[] => report.diagnostics.map((entry) => entry.code);

describe("verify: the parse stage", () => {
  it("passes for a project that loads, and says nothing else", async () => {
    const root = write("parse-ok", CLEAN);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), allStages: true });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "ok", bind: "ok" });
    expect(report.ok).toBe(true);
    expect(report.exitCode).toBe(0);
    expect(report.diagnostics).toEqual([]);
    expect(report.rev).toMatch(/^[0-9a-f]+$/u);
  });

  it("reports an unknown group as AM1201, exit 2, and blocks the later stages even under --all-stages", async () => {
    const root = write("parse-group", CLEAN);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), groups: ["nope"], allStages: true });

    expect(report.diagnostics.filter((entry) => entry.severity === "error").map((entry) => entry.code)).toEqual(["AM1201"]);
    expect(report.exitCode).toBe(2);
    expect(stageStates(report)).toEqual({ parse: "failed", resolve: "blocked-by:parse", bind: "blocked-by:parse" });
    expect(report.diagnostics[0]).toMatchObject({ stage: "parse", code: "AM1201", severity: "error", fixes: [] });
  });

  it("reports an invalid tag expression as AM1206, exit 2", async () => {
    const root = write("parse-tags", CLEAN);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), tags: "@a and" });

    expect(codes(report)).toEqual(["AM1206"]);
    expect(report.exitCode).toBe(2);
    expect(report.rev).toBeNull();
  });

  it("reports a missing config as AM1001, exit 2", async () => {
    const root = write("parse-config", CLEAN);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), configPath: "missing.config.ts" });

    expect(codes(report)).toEqual(["AM1001"]);
    expect(report.exitCode).toBe(2);
    expect(report.stages[0]).toMatchObject({ name: "parse", ok: false });
  });

  it("reports an environment the config does not define as AM1005, exit 2, and blocks the later stages", async () => {
    const root = write("parse-environment", CLEAN);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), environment: "staging", allStages: true });

    expect(codes(report)).toEqual(["AM1005"]);
    expect(report.exitCode).toBe(2);
    expect(report.diagnostics[0]?.message).toBe('Unknown environment "staging". Defined environments: default.');
    expect(stageStates(report)).toEqual({ parse: "failed", resolve: "blocked-by:parse", bind: "blocked-by:parse" });
  });

  it("names every feature that does not parse, with its line (AM2111), and still resolves the rest under --all-stages", async () => {
    const root = write("parse-gherkin", CLEAN, {
      "groups/shop/cart/broken.feature": "Feature: Broken\n\n  Scenario: Missing a step\n    Given a shopper arrives\n  Scenrio: a typo\n",
      "groups/shop/cart/also-broken.feature": "Scenario: No feature line\n  Given a shopper arrives\n",
    });
    const { report, text } = await verifyProject({ cwd: root, env: cleanEnv(), allStages: true });

    const parse = report.diagnostics.filter((entry) => entry.code === "AM2111");
    expect(Array.from(new Set(parse.map((entry) => entry.location?.file)))).toEqual([
      "groups/shop/cart/also-broken.feature",
      "groups/shop/cart/broken.feature",
    ]);
    expect(parse.every((entry) => entry.location?.line !== undefined && entry.severity === "error")).toBe(true);
    expect(report.exitCode).toBe(2);
    // The two good features were still resolved and bound.
    expect(stageStates(report)).toEqual({ parse: "failed", resolve: "ok", bind: "ok" });
    expect(report.summary.features).toBe(2);
    expect(text).toContain("Features that do not parse (2)");
  });

  it("is a load error (AM1109, exit 3) when a step file throws while it loads", async () => {
    const root = write("parse-throws", CLEAN, {
      "groups/shop/cart/steps/boom.steps.ts": `throw new Error("the shop steps are broken");\n`,
    });
    const { report, text } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(codes(report)).toContain("AM1109");
    expect(report.exitCode).toBe(3);
    expect(report.diagnostics.find((entry) => entry.code === "AM1109")?.location?.file).toBe("groups/shop/cart/steps/boom.steps.ts");
    expect(text).toContain("the shop steps are broken");
    expect(stageStates(report).resolve).toBe("blocked-by:parse");
  });

  it("reports what a step file did while it loaded as a warning (AM1102), and exit 4 only under --strict", async () => {
    const root = write("parse-detector", CLEAN, {
      "groups/shop/cart/steps/env.steps.ts": `export const url = process.env.SHOP_URL;\n`,
    });
    const lax = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(codes(lax.report)).toEqual(["AM1102"]);
    expect(lax.report.diagnostics[0]).toMatchObject({ severity: "warning", location: { file: "groups/shop/cart/steps/env.steps.ts" } });
    expect(lax.report.exitCode).toBe(0);
    expect(lax.report.stages[0]).toMatchObject({ name: "parse", ok: true, diagnostics: 1 });
    expect(lax.text).toContain("AM1102");

    const strict = await verifyProject({ cwd: root, env: cleanEnv(), strict: true });
    expect(strict.report.exitCode).toBe(4);
    expect(strict.report.ok).toBe(false);
  });
});

describe("verify: the resolve stage", () => {
  it("fails on an undefined, an ambiguous and an out-of-scope step, and stops before bind", async () => {
    const root = write("resolve-findings", BROKEN);
    const { report, text } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "failed", bind: "blocked-by:resolve" });
    expect(report.exitCode).toBe(4);
    expect(report.ok).toBe(false);
    expect(report.diagnostics.map((entry) => [entry.id, entry.stage, entry.code, entry.location])).toEqual([
      ["d1", "resolve", "AM2101", { file: "groups/admin-api/contract-repair/repair.feature", line: 8 }],
      ["d2", "resolve", "AM2103", { file: "groups/admin-api/contract-repair/repair.feature", line: 9 }],
      ["d3", "resolve", "AM2102", { file: "groups/shop/cart/cart.feature", line: 7 }],
    ]);
    const ambiguous = report.diagnostics.find((entry) => entry.code === "AM2102");
    expect(ambiguous?.scope).toBe("shop/cart");
    expect((ambiguous?.details?.candidates as unknown[]).length).toBe(2);
    expect(report.summary).toEqual({
      features: 2,
      scenarios: 2,
      steps: { resolved: 5, undefined: 1, ambiguous: 1, outOfScope: 1 },
    });
    expect(report.stages[1]).toMatchObject({ name: "resolve", ok: false, diagnostics: 3 });
    // The same block style `steps` prints.
    expect(text).toContain("Undefined steps (1)");
    expect(text).toContain("AM2101: no definition matches");
    expect(text).toContain("bind");
    expect(text).toContain("blocked-by:resolve");
    expect(text).toContain("Rerun: autometa verify");
  });

  it("runs bind anyway under --all-stages, on what resolved", async () => {
    const root = write("resolve-all", BROKEN);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), allStages: true });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "failed", bind: "ok" });
    expect(report.exitCode).toBe(4);
  });

  it("narrows with -g, -m, -t and paths as steps does", async () => {
    const root = write("resolve-narrow", BROKEN);
    const shop = await verifyProject({ cwd: root, env: cleanEnv(), groups: ["shop"] });
    expect(shop.report.summary.scenarios).toBe(1);
    expect(codes(shop.report)).toEqual(["AM2102"]);

    const module = await verifyProject({ cwd: root, env: cleanEnv(), modules: ["admin-api/contract-repair"] });
    expect(codes(module.report).sort()).toEqual(["AM2101", "AM2103"]);

    const tagged = await verifyProject({ cwd: root, env: cleanEnv(), tags: "@smoke" });
    expect(tagged.report.summary.scenarios).toBe(1);
    expect(tagged.report.selection.tags).toBe("@smoke");

    const byPath = await verifyProject({ cwd: root, env: cleanEnv(), paths: ["groups/shop"] });
    expect(byPath.report.summary.scenarios).toBe(1);
    expect(byPath.report.selection.paths).toEqual(["groups/shop"]);
  });

  it("carries a plan warning (AM2107) without failing the stage, and fails it under --strict", async () => {
    const root = write("resolve-warning", CLEAN, {
      "groups/shop/cart/steps/twice.steps.ts": `import { Given } from "../../autometa.steps";

Given("the cart is empty", () => {});
Given("the cart is empty", () => {});
`,
    });
    const lax = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(lax.report.diagnostics.filter((entry) => entry.code === "AM2107")).toHaveLength(1);
    expect(lax.report.diagnostics.every((entry) => entry.severity === "warning")).toBe(true);
    expect(lax.report.stages[1]).toMatchObject({ name: "resolve", ok: true });
    expect(lax.report.exitCode).toBe(0);

    const strict = await verifyProject({ cwd: root, env: cleanEnv(), strict: true });
    expect(strict.report.exitCode).toBe(4);
    expect(strict.report.next[0]?.argv).toEqual(["autometa", "verify", "--strict"]);
  });

  it("repeats the invocation in next.rerun, as argv", async () => {
    const root = write("resolve-rerun", BROKEN);
    const { report } = await verifyProject({
      cwd: root,
      env: cleanEnv(),
      groups: ["shop"],
      tags: "not @wip",
      environment: "default",
      json: true,
      paths: ["groups/shop"],
    });

    expect(report.next).toEqual([
      { do: "rerun", argv: ["autometa", "verify", "-e", "default", "-g", "shop", "-t", "not @wip", "--json", "groups/shop"] },
    ]);
  });
});

/** A runner with two custom parameter types: one that rejects "huge", one that reads the scenario's world. */
const BIND_BASE = `import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder()
  .withWorld({ menu: new Map<string, number>() })
  .parameterTypes([
    {
      name: "size",
      pattern: /[a-z]+/,
      transform: (value: unknown) => {
        if (value === "huge") {
          throw new Error('there is no "huge" size on the menu');
        }
        return String(value);
      },
    },
    {
      name: "menuItem",
      pattern: /[a-z]+/,
      transform: (value: unknown, context: { world: { menu: Map<string, number> } }) => context.world.menu.get(String(value)),
    },
    {
      name: "later",
      pattern: /[a-z]+/,
      transform: async (value: unknown) => {
        if (value === "never") {
          throw new Error("later is not a day");
        }
        return String(value);
      },
    },
  ])
  .derivable();
`;

const BIND_STEPS = `import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given, When } = stepsEnvironment;

Given("a {size} latte is ordered", () => {
  throw new Error("a handler must never run during verify");
});
Given("the {menuItem} is on the menu", () => {
  throw new Error("a handler must never run during verify");
});
Given("the order is ready {later}", () => {});
`;

const BIND_CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/*.steps.ts"] } },
});
`;

const bindProject = (name: string, feature: string): string =>
  write(name, {
    "autometa.config.ts": BIND_CONFIG,
    "steps/base-runner.ts": BIND_BASE,
    "steps/orders.steps.ts": BIND_STEPS,
    "features/orders.feature": feature,
  });

/** A suite tree whose root declares two parameter types with one pattern, and a RegExp step whose group matches it. */
const TREE_CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/*.ts"] },
    modules: { stepScoping: "scoped", groups: { shop: { root: "groups/shop" } } },
  },
});
`;

describe("verify: a RegExp step on a suite tree", () => {
  it("binds a step whose group also matches two parameter types' pattern, as a run does (Codex P2)", async () => {
    const root = write("bind-tree-shared", {
      "autometa.config.ts": TREE_CONFIG,
      "suite.ts": `import { defineParameterType, defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({
  parameterTypes: [
    defineParameterType({ name: "code", regexp: /[A-Z]+/, transformer: (text: string) => text }),
    defineParameterType({ name: "label", regexp: /[A-Z]+/, transformer: (text: string) => text }),
  ],
});
`,
      "groups/shop/node.ts": `import { root } from "../../suite";\n\nexport const shop = root.group("shop", {});\n`,
      "groups/shop/steps.ts": `import { shop } from "./node";\n\nshop.Given(/^item ([A-Z]+)$/, () => {});\n`,
      "groups/shop/basket.feature": "Feature: Basket\n  Scenario: A basket\n    Given item ABC\n",
    });
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "ok", bind: "ok" });
    expect(report.exitCode).toBe(0);
  });

  it("does not call a parameter type's transformer on a group whose text it would match, as a run does (Codex P2)", async () => {
    const root = write("bind-tree-transformer", {
      "autometa.config.ts": TREE_CONFIG,
      "suite.ts": `import { defineParameterType, defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({
  parameterTypes: [
    defineParameterType({
      name: "code",
      regexp: /[A-Z]+/,
      transformer: (): string => {
        throw new Error("a RegExp step's group is never converted");
      },
    }),
  ],
});
`,
      "groups/shop/node.ts": `import { root } from "../../suite";\n\nexport const shop = root.group("shop", {});\n`,
      "groups/shop/steps.ts": `import { shop } from "./node";\n\nshop.Given(/^item ([A-Z]+)$/, () => {});\n`,
      "groups/shop/basket.feature": "Feature: Basket\n  Scenario: A basket\n    Given item ABC\n",
    });
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "ok", bind: "ok" });
    expect(report.exitCode).toBe(0);
  });
});

describe("verify: the bind stage", () => {
  it("passes when every argument converts, without calling a handler", async () => {
    const root = bindProject(
      "bind-ok",
      `Feature: Orders

  Scenario: A small latte
    Given a small latte is ordered
    And the order is ready tomorrow
`
    );
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "ok", bind: "ok" });
    expect(report.exitCode).toBe(0);
  });

  it("fails with AM2110 on the feature line when a transform throws on the actual argument", async () => {
    const root = bindProject(
      "bind-throws",
      `Feature: Orders

  Scenario: A huge latte
    Given a huge latte is ordered
    And the order is ready never
`
    );
    const { report, text } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(stageStates(report)).toEqual({ parse: "ok", resolve: "ok", bind: "failed" });
    expect(report.exitCode).toBe(4);
    expect(report.diagnostics.map((entry) => [entry.code, entry.stage, entry.location?.line])).toEqual([
      ["AM2110", "bind", 4],
      ["AM2110", "bind", 5],
    ]);
    expect(report.diagnostics[0]?.message).toContain('there is no "huge" size on the menu');
    expect(report.diagnostics[0]?.details).toMatchObject({ step: "Given a huge latte is ordered" });
    expect(report.diagnostics[1]?.message).toContain("later is not a day");
    expect(text).toContain("Step arguments that do not convert (2)");
    expect(text).toContain("defined at steps/orders.steps.ts");
  });

  it("checks every example row of an outline", async () => {
    const root = bindProject(
      "bind-outline",
      `Feature: Orders

  Scenario Outline: Latte sizes
    Given a <size> latte is ordered

    Examples:
      | size  |
      | small |
      | huge  |
`
    );
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(codes(report)).toEqual(["AM2110"]);
    expect(report.diagnostics[0]?.details?.step).toBe("Given a huge latte is ordered");
  });

  it("leaves a step whose expression does not compile to resolve's AM2106 warning, instead of failing", async () => {
    const root = write("bind-literal", {
      "autometa.config.ts": BIND_CONFIG,
      "steps/base-runner.ts": BIND_BASE,
      "steps/odd.steps.ts": `import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;

Given("unbalanced (paren", () => {});
`,
      "features/odd.feature": "Feature: Odd\n\n  Scenario: Literal\n    Given unbalanced (paren\n",
    });
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(codes(report)).toEqual(["AM2106"]);
    expect(report.exitCode).toBe(0);
    expect(stageStates(report).bind).toBe("ok");
  });

  it("checks every example row of an outline, beyond the 25 the model keeps", async () => {
    const rows = Array.from({ length: 30 }, (_, index) => `      | ${String.fromCharCode(97 + Math.floor(index / 26))}${String.fromCharCode(97 + (index % 26))} |`);
    rows[29] = "      | huge |";
    const root = bindProject(
      "bind-many-rows",
      `Feature: Orders

  Scenario Outline: Latte sizes
    Given a <size> latte is ordered

    Examples:
      | size |
${rows.join("\n")}
`
    );
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(codes(report)).toEqual(["AM2110"]);
    expect(report.diagnostics[0]?.details?.step).toBe("Given a huge latte is ordered");
  });

  it("checks only the outline rows of Examples blocks the tag expression keeps", async () => {
    const root = bindProject(
      "bind-tagged-examples",
      `Feature: Orders

  Scenario Outline: Latte sizes
    Given a <size> latte is ordered

    @smoke
    Examples: Everyday
      | size  |
      | small |

    @wip
    Examples: Not yet
      | size |
      | huge |
`
    );
    const smoke = await verifyProject({ cwd: root, env: cleanEnv(), tags: "@smoke" });
    expect(codes(smoke.report)).toEqual([]);
    expect(smoke.report.exitCode).toBe(0);

    const everything = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(codes(everything.report)).toEqual(["AM2110"]);
    expect(everything.report.diagnostics[0]?.details?.step).toBe("Given a huge latte is ordered");
  });

  it("checks each outline row with the definition the plan binds it to, the most specific node's", async () => {
    const root = write("bind-override", {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["steps/*.steps.ts", "groups/**/autometa.steps.ts"] },
    modules: { stepScoping: "scoped", groups: { shop: { root: "groups/shop", modules: ["orders"] } } },
  },
});
`,
      "steps/base-runner.ts": `import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder()
  .withWorld({})
  .parameterTypes([
    {
      name: "size",
      pattern: /small|large/,
      transform: () => {
        throw new Error("the root's {size} must not run for a shop feature");
      },
    },
  ])
  .derivable();
`,
      "steps/root.steps.ts": `import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;

Given("a {size} latte is ordered", () => {});
`,
      "groups/shop/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("shop").steps();
export const { Given } = stepsEnvironment;

Given("a {word} latte is ordered", () => {});
`,
      "groups/shop/orders/orders.feature": `Feature: Shop orders

  Scenario Outline: Latte sizes
    Given a <size> latte is ordered

    Examples:
      | size  |
      | small |
      | giant |
`,
    });
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(report.diagnostics).toEqual([]);
    expect(report.exitCode).toBe(0);
  });

  it("leaves a conversion that reads the scenario's world for the run, and says so", async () => {
    const root = bindProject(
      "bind-world",
      `Feature: Orders

  Scenario: The menu
    Given the espresso is on the menu
`
    );
    const { report } = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(report.exitCode).toBe(0);
    expect(report.stages[2]).toMatchObject({ name: "bind", ok: true });
    expect((report.stages[2] as { notes?: string[] }).notes?.[0]).toContain("scenario's world");
  });
});

describe("verify: --changed", () => {
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
        GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
        GIT_CONFIG_SYSTEM: process.platform === "win32" ? "NUL" : "/dev/null",
      },
    });

  /** A committed copy of the clean project in its own git repository. */
  const repo = (name: string): string => {
    const root = write(name, CLEAN);
    git(root, "init", "-q");
    git(root, "config", "commit.gpgsign", "false");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    return root;
  };

  const touch = (root: string, file: string, text: string): void => {
    const target = join(root, ...file.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text, "utf8");
  };

  it("verifies nothing when nothing changed", async () => {
    const root = repo("changed-none");
    const { report, text } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    expect(report.ok).toBe(true);
    expect(report.selection.changed).toEqual({ since: "HEAD", files: [], features: [], notes: [] });
    expect(report.summary).toEqual({ features: 0, scenarios: 0, steps: { resolved: 0, undefined: 0, ambiguous: 0, outOfScope: 0 } });
    expect(report.next).toEqual([]);
    expect(text).toContain("Changed since HEAD: 0 files, reaching 0 features.");
  });

  it("verifies a changed feature, an untracked one, and not the others", async () => {
    const root = repo("changed-features");
    touch(root, "groups/shop/cart/cart.feature", `${CLEAN["groups/shop/cart/cart.feature"]}\n  Scenario: Another\n    Given a user is signed in\n`);
    touch(root, "groups/shop/cart/new.feature", "Feature: New\n\n  Scenario: Fresh\n    Given a shopper arrives\n");
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    expect(report.selection.changed?.files).toEqual(["groups/shop/cart/cart.feature", "groups/shop/cart/new.feature"]);
    expect(report.selection.changed?.features).toEqual(["groups/shop/cart/cart.feature", "groups/shop/cart/new.feature"]);
    expect(report.summary.features).toBe(2);
    expect(report.summary.scenarios).toBe(3);
    expect(report.ok).toBe(true);
    // The rev is the project's, not the narrowed set's: it matches a plain run.
    const whole = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(report.rev).toBe(whole.report.rev);
  });

  it("maps a changed step file to the features whose scenarios use its definitions", async () => {
    const root = repo("changed-steps");
    touch(root, "groups/admin-api/autometa.steps.ts", `${CLEAN["groups/admin-api/autometa.steps.ts"]}\nGiven("an audit entry exists", () => {});\n`);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    // The admin-api file defines steps the repair feature uses; the shop feature uses none of them.
    expect(report.selection.changed?.features).toEqual(["groups/admin-api/contract-repair/repair.feature"]);
    expect(report.summary.features).toBe(1);
  });

  it("verifies the features a node feeds that use a broader definition, since a removed override leaves no id behind", async () => {
    const root = write("changed-overridden", CLEAN, {
      "groups/shop/cart/other.feature": "Feature: Other\n\n  Scenario: Only root steps\n    Given a user is signed in\n",
    });
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    touch(root, "groups/shop/cart/steps/cart.steps.ts", `import { Given } from "../../autometa.steps";\n\n// the cart override was removed\n`);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    // other.feature uses no definition from the file, but it runs under the cart module and binds to a root step.
    expect(report.selection.changed?.features).toEqual(["groups/shop/cart/cart.feature", "groups/shop/cart/other.feature"]);
  });

  it("verifies the features that still have an undefined step under a changed step file's node", async () => {
    const root = write("changed-undefined", BROKEN);
    git(root, "init", "-q");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    touch(root, "groups/admin-api/contract-repair/steps/repair.steps.ts", `import { Given } from "../../autometa.steps";\n\nGiven("a contract needs repair", () => {});\n// edited\n`);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    expect(report.selection.changed?.features).toEqual(["groups/admin-api/contract-repair/repair.feature"]);
    expect(codes(report)).toContain("AM2101");
  });

  it("verifies the whole selection when the config or a support file changed, and says why", async () => {
    const root = repo("changed-config");
    touch(root, "autometa.config.ts", `${CONFIG}\n// edited\n`);
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    expect(report.selection.changed?.features).toEqual(["groups/admin-api/contract-repair/repair.feature", "groups/shop/cart/cart.feature"]);
    expect(report.selection.changed?.notes[0]).toContain("autometa.config.ts applies to every feature");
  });

  it("verifies the features a deleted step file fed, and names code it cannot place", async () => {
    const root = repo("changed-deleted");
    rmSync(join(root, "groups", "shop", "cart", "steps", "cart.steps.ts"));
    touch(root, "src/helpers/prices.ts", "export const price = 1;\n");
    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });

    expect(report.selection.changed?.features).toEqual(["groups/shop/cart/cart.feature"]);
    expect(codes(report)).toContain("AM2101");
    const notes = report.selection.changed?.notes ?? [];
    expect(notes.some((note) => note.includes("cart.steps.ts was deleted"))).toBe(true);
    expect(notes.some((note) => note.includes("src/helpers/prices.ts"))).toBe(true);
  });

  it("intersects --changed with a path, -g and -t", async () => {
    const root = repo("changed-narrow");
    touch(root, "autometa.config.ts", `${CONFIG}\n// edited\n`);
    const shop = await verifyProject({ cwd: root, env: cleanEnv(), changed: true, groups: ["shop"] });
    expect(shop.report.selection.changed?.features).toEqual(["groups/shop/cart/cart.feature"]);

    const tagged = await verifyProject({ cwd: root, env: cleanEnv(), changed: true, tags: "@repair" });
    expect(tagged.report.selection.changed?.features).toEqual(["groups/admin-api/contract-repair/repair.feature"]);

    const byPath = await verifyProject({ cwd: root, env: cleanEnv(), changed: true, paths: ["groups/admin-api"] });
    expect(byPath.report.selection.changed?.features).toEqual(["groups/admin-api/contract-repair/repair.feature"]);
  });

  // Two repositories and three verifications spawn many git processes; Windows needs more than the default 5s.
  it("compares against the ref given to --since, including commits since then", async () => {
    const root = repo("changed-since");
    touch(root, "groups/shop/cart/cart.feature", `${CLEAN["groups/shop/cart/cart.feature"]}\n  Scenario: Committed\n    Given a user is signed in\n`);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "second");

    const head = await verifyProject({ cwd: root, env: cleanEnv(), changed: true });
    expect(head.report.selection.changed?.files).toEqual([]);

    const since = await verifyProject({ cwd: root, env: cleanEnv(), since: "HEAD~1" });
    expect(since.report.selection.changed).toMatchObject({ since: "HEAD~1", features: ["groups/shop/cart/cart.feature"] });
    expect(since.report.next).toEqual([]);

    const failing = write("changed-since-broken", BROKEN);
    git(failing, "init", "-q");
    git(failing, "add", "-A");
    git(failing, "commit", "-q", "-m", "initial");
    const rerun = await verifyProject({ cwd: failing, env: cleanEnv(), since: "HEAD", tags: "@smoke" });
    expect(rerun.report.next).toEqual([]);
    touch(failing, "groups/shop/cart/cart.feature", `${BROKEN["groups/shop/cart/cart.feature"]}\n`);
    const broken = await verifyProject({ cwd: failing, env: cleanEnv(), since: "HEAD", tags: "@smoke" });
    expect(broken.report.next[0]?.argv).toEqual(["autometa", "verify", "--since", "HEAD", "-t", "@smoke"]);
  }, 60_000);

  it("compares a branch with where it left the ref, not with what the ref gained since", async () => {
    const root = repo("changed-branch");
    const trunk = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
    git(root, "checkout", "-q", "-b", "topic");
    touch(root, "groups/shop/cart/cart.feature", `${CLEAN["groups/shop/cart/cart.feature"]}\n  Scenario: On the branch\n    Given a user is signed in\n`);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "topic work");
    git(root, "checkout", "-q", trunk);
    touch(root, "groups/admin-api/contract-repair/repair.feature", `${CLEAN["groups/admin-api/contract-repair/repair.feature"]}\n  Scenario: On the trunk\n    Given a user is signed in\n`);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "trunk work");
    git(root, "checkout", "-q", "topic");

    const { report } = await verifyProject({ cwd: root, env: cleanEnv(), since: trunk });
    expect(report.selection.changed?.files).toEqual(["groups/shop/cart/cart.feature"]);
  });

  it("is a usage error (AM1017, exit 2) for a ref that does not exist, and outside a git work tree", async () => {
    const root = repo("changed-bad-ref");
    const missing = await verifyProject({ cwd: root, env: cleanEnv(), since: "no-such-ref" });
    expect(codes(missing.report)).toEqual(["AM1017"]);
    expect(missing.report.exitCode).toBe(2);
    expect(missing.report.diagnostics[0]?.message).not.toContain("\\");
    expect(stageStates(missing.report).resolve).toBe("blocked-by:parse");

    const option = await verifyProject({ cwd: root, env: cleanEnv(), since: "--output=x" });
    expect(codes(option.report)).toEqual(["AM1017"]);

    const bare = write("changed-no-git", CLEAN);
    const outside = await verifyProject({
      cwd: bare,
      env: { ...cleanEnv(), GIT_CEILING_DIRECTORIES: dirname(bare), GIT_DIR: join(bare, ".no-git") },
      changed: true,
    });
    expect(codes(outside.report)).toEqual(["AM1017"]);
    expect(outside.report.exitCode).toBe(2);
  });
});

describe("verify: the JSON report", () => {
  /** Hand-written, so a field that is added, renamed or retyped fails here, not in someone's parser. */
  const expectShape = (report: VerifyReport): void => {
    expect(Object.keys(report)).toEqual(["schema", "autometaVersion", "rev", "ok", "exitCode", "selection", "stages", "summary", "diagnostics", "next"]);
    expect(report.schema).toBe(VERIFY_SCHEMA);
    expect(report.schema).toBe("autometa.verify/v1");
    expect(typeof report.autometaVersion).toBe("string");
    expect(report.rev === null || typeof report.rev === "string").toBe(true);
    expect(typeof report.ok).toBe("boolean");
    expect(Number.isInteger(report.exitCode)).toBe(true);
    expect(Object.keys(report.selection)).toEqual(["profile", "tags", "groups", "modules", "paths", "changed"]);
    for (const stage of report.stages) {
      if ("skipped" in stage) {
        expect(Object.keys(stage)).toEqual(["name", "skipped"]);
        expect(stage.skipped).toMatch(/^blocked-by:(parse|resolve|bind)$/u);
      } else {
        expect(["name", "ok", "ms", "diagnostics", "notes"]).toEqual(expect.arrayContaining(Object.keys(stage)));
        expect(typeof stage.ok).toBe("boolean");
        expect(Number.isInteger(stage.ms)).toBe(true);
      }
    }
    expect(Object.keys(report.summary)).toEqual(["features", "scenarios", "steps"]);
    expect(Object.keys(report.summary.steps)).toEqual(["resolved", "undefined", "ambiguous", "outOfScope"]);
    report.diagnostics.forEach((entry, position) => {
      expect(entry.id).toBe(`d${position + 1}`);
      expect(["parse", "resolve", "bind"]).toContain(entry.stage);
      expect(entry.code).toMatch(/^AM\d{4}$/u);
      expect(["error", "warning"]).toContain(entry.severity);
      expect(entry.message.length).toBeGreaterThan(0);
      expect(entry.message).not.toContain("\n");
      expect(entry.fixes).toEqual([]);
      expect(["id", "stage", "code", "severity", "message", "location", "scope", "details", "fixes"]).toEqual(expect.arrayContaining(Object.keys(entry)));
    });
    for (const next of report.next) {
      expect(next.do).toBe("rerun");
      expect(next.argv.slice(0, 2)).toEqual(["autometa", "verify"]);
    }
  };

  it("has the documented fields for a failing, a passing and a blocked run", async () => {
    const failing = await verifyProject({ cwd: write("shape-failing", BROKEN), env: cleanEnv() });
    expectShape(failing.report);
    const passing = await verifyProject({ cwd: write("shape-passing", CLEAN), env: cleanEnv() });
    expectShape(passing.report);
    const blocked = await verifyProject({ cwd: write("shape-blocked", CLEAN), env: cleanEnv(), groups: ["nope"] });
    expectShape(blocked.report);
  });

  it("is plain JSON, names no absolute path, and is the same bytes on every run once the timings are removed", async () => {
    const root = write("shape-stable", BROKEN);
    const strip = (report: VerifyReport): string =>
      JSON.stringify({ ...report, stages: report.stages.map((stage) => ("ms" in stage ? { ...stage, ms: 0 } : stage)) });
    const first = await verifyProject({ cwd: root, env: cleanEnv() });
    const second = await verifyProject({ cwd: root, env: cleanEnv() });

    expect(strip(second.report)).toBe(strip(first.report));
    expect(JSON.stringify(first.report)).not.toContain(root);
    expect(JSON.parse(JSON.stringify(first.report))).toEqual(first.report);
  });

  it("changes rev when a step file's body changes, and not when nothing does", async () => {
    const root = write("rev", CLEAN);
    const before = await verifyProject({ cwd: root, env: cleanEnv() });
    const again = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(again.report.rev).toBe(before.report.rev);

    writeFileSync(join(root, "steps", "common.steps.ts"), `${ROOT_STEPS}\n// a comment\n`, "utf8");
    const after = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(after.report.rev).not.toBe(before.report.rev);
  });
});

describe("registerVerifyCommand", () => {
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

  it("prints text, and exits 4 for a failing stage", async () => {
    const root = write("command-text", BROKEN);
    const { stdout, exitCode } = await run(root, []);

    expect(stdout).toContain("Undefined steps (1)");
    expect(stdout).toMatch(/Not ok \(exit 4\)/u);
    expect(exitCode).toBe(4);
  });

  it("prints the JSON document with --json, and exits 0 for a project that verifies", async () => {
    const root = write("command-json", CLEAN);
    const { stdout, exitCode } = await run(root, ["--json"]);

    const report = JSON.parse(stdout) as VerifyReport;
    expect(report.schema).toBe(VERIFY_SCHEMA);
    expect(report.ok).toBe(true);
    expect(exitCode).toBe(0);
  });

  it("exits 3 for a load error and 2 for a selection error, with JSON on standard output either way", async () => {
    const throwing = write("command-load", CLEAN, { "groups/shop/cart/steps/boom.steps.ts": `throw new Error("boom");\n` });
    const load = await run(throwing, ["--json"]);
    expect(load.exitCode).toBe(3);
    expect((JSON.parse(load.stdout) as VerifyReport).diagnostics[0]?.code).toBe("AM1109");

    process.exitCode = undefined;
    const selection = await run(write("command-selection", CLEAN), ["-g", "nope", "--json"]);
    expect(selection.exitCode).toBe(2);
    expect((JSON.parse(selection.stdout) as VerifyReport).diagnostics[0]?.code).toBe("AM1201");
  });

  it("exits 2 with AM1005 and no stack for an environment the config does not define", async () => {
    const root = write("command-environment", CLEAN);
    const { stdout, exitCode } = await run(root, ["-e", "staging"]);

    expect(exitCode).toBe(2);
    expect(stdout).toContain('AM1005 error: Unknown environment "staging". Defined environments: default.');
    expect(stdout).not.toMatch(/^\s+at /mu);
  });
});

describe("verify: an outline whose Examples blocks the tag expression only partly keeps", () => {
  const place = (name: string): string =>
    write(name, {
      "autometa.config.ts": BIND_CONFIG,
      "steps/base-runner.ts": `import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
`,
      "steps/orders.steps.ts": `import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;

Given("a small latte is ordered", () => {});
Given("a huge latte is ordered", () => {});
`,
      "features/orders.feature": `Feature: Orders

  Scenario Outline: Latte sizes
    Given a <size> latte is ordered

    @smoke
    Examples: Everyday
      | size  |
      | small |

    @wip
    Examples: Not yet
      | size  |
      | huge  |
      | giant |
`,
    });

  it("passes every stage under the tag expression, because the rows that would not resolve do not run", async () => {
    const root = place("partly-kept");
    const smoke = await verifyProject({ cwd: root, env: cleanEnv(), tags: "@smoke" });

    expect(stageStates(smoke.report)).toEqual({ parse: "ok", resolve: "ok", bind: "ok" });
    expect(smoke.report.exitCode).toBe(0);
    expect(codes(smoke.report)).toEqual([]);

    const everything = await verifyProject({ cwd: root, env: cleanEnv() });
    expect(stageStates(everything.report).resolve).toBe("failed");
    expect(codes(everything.report)).toEqual(["AM2101"]);
  });
});
