import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { STEPS_SCHEMA, exitCodeFor, formatStepsText } from "../steps/report";

import { registerStepsCommand, stepsProject } from "./steps";

/**
 * `autometa steps` against small projects on disk. The scratch folders sit under
 * `packages/cli/.conformance`, below this package's `node_modules`, which holds `@autometa/config`
 * and `@autometa/runner` for the files in them.
 */
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = join(packageDir, ".conformance", "steps");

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

const files: Record<string, string> = {
  "autometa.config.ts": CONFIG,
  "steps/base-runner.ts": BASE,
  "steps/common.steps.ts": ROOT_STEPS,
  "groups/admin-api/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("admin-api").steps();
export const { Given, When } = stepsEnvironment;

Given("an admin signs in", () => {});
Given("the audit log is empty", () => {});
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

let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "case-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (name: string, extra: Record<string, string> = {}): string => {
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

describe("stepsProject", () => {
  it("reports each undefined, ambiguous, out-of-scope and unused step, with where it is", async () => {
    const root = write("findings");
    const report = await stepsProject({ cwd: root, env: cleanEnv() });

    expect(report.schema).toBe(STEPS_SCHEMA);
    expect(report.counts).toMatchObject({ scenarios: 2, steps: 8, definitions: 8, undefined: 1, ambiguous: 1, outOfScope: 1 });
    expect(report.wholeProject).toBe(true);

    expect(report.undefined).toEqual([
      {
        code: "AM2101",
        feature: "groups/admin-api/contract-repair/repair.feature",
        line: 8,
        step: "When the admin repairs the contract",
        node: "admin-api/contract-repair",
      },
    ]);
    // `a shopper arrives` matches two definitions on the shop node (the twins), in registration order.
    expect(report.ambiguous.map((entry) => [entry.feature, entry.line, entry.step])).toEqual([
      ["groups/shop/cart/cart.feature", 7, "And a shopper arrives"],
    ]);
    expect(report.ambiguous[0]?.candidates?.map((definition) => definition.expression)).toEqual([
      { kind: "cucumber", source: "a shopper arrives" },
      { kind: "cucumber", source: "a {word} arrives" },
    ]);
    expect(report.ambiguous[0]?.candidates?.[0]).toMatchObject({ node: "shop", file: "groups/shop/autometa.steps.ts", line: 6 });
    // The repair feature is on a module of admin-api; the shopper steps are defined in the shop group.
    expect(report.outOfScope).toMatchObject([
      { code: "AM2103", feature: "groups/admin-api/contract-repair/repair.feature", line: 9, step: "And a shopper arrives" },
    ]);
    expect(report.unused.map((definition) => definition.expression)).toEqual([{ kind: "cucumber", source: "the audit log is empty" }]);
    expect(JSON.stringify(report)).not.toContain(root);
  });

  it("narrows with -g, -m, tags and paths, as run does, and says unused then means by the selection", async () => {
    const root = write("narrow");
    const shop = await stepsProject({ cwd: root, env: cleanEnv(), groups: ["shop"] });
    expect(shop.counts).toMatchObject({ scenarios: 1, undefined: 0, ambiguous: 1, outOfScope: 0 });
    expect(shop.wholeProject).toBe(false);
    expect(shop.selection).toEqual({ groups: ["shop"], modules: [], paths: [] });

    const module = await stepsProject({ cwd: root, env: cleanEnv(), modules: ["admin-api/contract-repair"] });
    expect(module.counts).toMatchObject({ scenarios: 1, undefined: 1, outOfScope: 1, ambiguous: 0 });

    const tagged = await stepsProject({ cwd: root, env: cleanEnv(), tags: "@smoke" });
    expect(tagged.counts.scenarios).toBe(1);
    expect(tagged.tags).toBe("@smoke");

    const byPath = await stepsProject({ cwd: root, env: cleanEnv(), paths: ["groups/shop"] });
    expect(byPath.counts.scenarios).toBe(1);
    expect(byPath.selection.paths).toEqual(["groups/shop"]);
  });

  it("takes the tag filter from the environment, then the config, as run does", async () => {
    const root = write("tags-env");
    const env = { ...cleanEnv(), AUTOMETA_TAGS: "@repair" };
    const report = await stepsProject({ cwd: root, env });
    expect(report.tags).toBe("@repair");
    expect(report.counts.scenarios).toBe(1);
  });

  it("is a config error (AM1201) to name a group that does not exist, and AM1206 for a bad tag expression", async () => {
    const root = write("errors");
    await expect(stepsProject({ cwd: root, env: cleanEnv(), groups: ["nope"] })).rejects.toMatchObject({ exitCode: 2 });
    await expect(stepsProject({ cwd: root, env: cleanEnv(), tags: "@a and" })).rejects.toMatchObject({ exitCode: 2 });
  });

  it("is a config error (AM1005, exit 2) for an environment the config does not define", async () => {
    const root = write("environment-error");
    await expect(stepsProject({ cwd: root, env: cleanEnv(), environment: "staging" })).rejects.toMatchObject({
      code: "AM1005",
      exitCode: 2,
      message: 'AM1005 Unknown environment "staging". Defined environments: default.',
    });
  });

  it("is a load error (AM1109, exit 3) when a step file throws while it loads", async () => {
    const root = write("load-error", { "groups/shop/cart/steps/cart.steps.ts": `throw new Error("boom while loading");\n` });
    await expect(stepsProject({ cwd: root, env: cleanEnv() })).rejects.toMatchObject({
      code: "AM1109",
      exitCode: 3,
      diagnostics: [
        expect.objectContaining({
          file: "groups/shop/cart/steps/cart.steps.ts",
          detail: expect.stringContaining("boom while loading"),
        }),
      ],
    });
  });

  it("reports nothing when every step is bound and used", async () => {
    const root = write("clean", {
      "groups/admin-api/contract-repair/repair.feature": `Feature: Contract repair

  Scenario: An admin repairs a contract
    Given the service is up
    And an admin signs in
    And a contract needs repair
    And the audit log is empty
`,
      "groups/shop/cart/cart.feature": `Feature: Cart

  Scenario: A shopper fills a cart
    Given a user is signed in
    And the cart has 2 items
    And a shopper arrives
`,
      "groups/shop/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";

export const stepsEnvironment = baseRunner.group("shop").steps();
export const { Given } = stepsEnvironment;

Given("a shopper arrives", () => {});
`,
    });
    const report = await stepsProject({ cwd: root, env: cleanEnv() });
    expect(report.counts).toMatchObject({ undefined: 0, ambiguous: 0, outOfScope: 0, unused: 0, warnings: 0 });
    expect(formatStepsText(report)).toBe(
      [
        "Profile: default",
        "Checked 7 steps in 2 scenarios against 7 step definitions.",
        "No undefined, ambiguous or out-of-scope steps, and no unused definitions.",
        "",
      ].join("\n")
    );
    expect(exitCodeFor(report, true)).toBe(0);
  });
});

describe("introspection mode", () => {
  /** A step file in the shop group that does what an import must not. */
  const SHOP_CART = (body: string): string =>
    `import { Given } from "../../autometa.steps";\n\n${body}\nGiven("the cart has {int} items", () => {});\n`;
  const cartFile = "groups/shop/cart/steps/cart.steps.ts";

  it("reports what a step file did while it was imported, as warnings that name the file", async () => {
    const root = write("introspect-warn", {
      [cartFile]: SHOP_CART(`export const base = process.env.SHOP_BASE_URL;\n`),
    });
    const report = await stepsProject({ cwd: root, env: { ...cleanEnv(), SHOP_BASE_URL: "http://shop.test" } });

    expect(report.warnings).toMatchObject([{ code: "AM1102", file: cartFile, detail: expect.stringContaining("SHOP_BASE_URL") }]);
    expect(report.counts.warnings).toBe(1);
    // The definitions still load: nothing is undefined that was not before.
    expect(report.counts.undefined).toBe(1);
    const text = formatStepsText(report);
    expect(text).toContain("Warnings (1)");
    expect(text).toContain("AM1102  A project file read an environment variable");
    expect(text).toContain(`${cartFile}:`);
    expect(text).toContain("SHOP_BASE_URL");
    expect(exitCodeFor(report, false)).toBe(0);
    expect(exitCodeFor(report, true)).toBe(4);
  });

  it("blocks a connect during import and does not report the steps that file may define as undefined", async () => {
    const root = write("introspect-connect", {
      [cartFile]: SHOP_CART(`import net from "node:net";\nnet.connect(9, "127.0.0.1");\n`),
    });
    const report = await stepsProject({ cwd: root, env: cleanEnv() });

    expect(report.warnings.map((warning) => warning.code)).toEqual(["AM1101"]);
    expect(report.unchecked).toMatchObject([{ file: cartFile }]);
    expect(formatStepsText(report)).toContain(`${cartFile} did not finish loading`);
  });

  it("refuses an HTTP request sent while a step file is imported (AM1108, exit 3), naming the file", async () => {
    const root = write("introspect-http", {
      [cartFile]: SHOP_CART(
        `import { HTTP } from "@autometa/http";\nvoid HTTP.create().url("http://127.0.0.1:9").get();\n`
      ),
    });

    await expect(stepsProject({ cwd: root, env: cleanEnv() })).rejects.toMatchObject({
      exitCode: 3,
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: "AM1108", file: cartFile })]),
    });
  });

  it("refuses an unawaited poll, and any async function that calls the guard, as the file's AM1108", async () => {
    const root = write("introspect-poll", {
      [cartFile]: SHOP_CART(
        `import { HTTP } from "@autometa/http";\nimport { guardIntrospection } from "@autometa/project/runtime";\n` +
          `void HTTP.create().url("http://127.0.0.1:9").poll({ until: () => true, attempts: 1 });\n` +
          `async function later() { await Promise.resolve(); guardIntrospection("Reaching the ledger"); }\nvoid later();\n`
      ),
    });

    await expect(stepsProject({ cwd: root, env: cleanEnv() })).rejects.toMatchObject({
      exitCode: 3,
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: "AM1108", file: cartFile })]),
    });
  });

  it("reports a module that only the runner may resolve as not checked (AM1110), instead of failing", async () => {
    const root = write("introspect-alias", {
      [cartFile]: SHOP_CART(`import "@shop/does-not-exist";\n`),
    });

    const report = await stepsProject({ cwd: root, env: cleanEnv() });
    expect(report.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "AM1110", file: cartFile, detail: expect.stringContaining("@shop/does-not-exist") }),
      ])
    );
    expect(report.unchecked).toEqual([{ file: cartFile, skipped: 1 }]);
  });
});

describe("a glob that matches nothing", () => {
  it("selects nothing, rather than the whole project", async () => {
    const root = write("empty-glob");
    const report = await stepsProject({ cwd: root, env: cleanEnv(), paths: ["features/missing-*.feature"] });

    expect(report.counts.scenarios).toBe(0);
    expect(report.wholeProject).toBe(false);
    expect(report.warnings.map((warning) => warning.code)).toContain("AM1205");
  });
});

describe("warnings without a location in the message", () => {
  it("print the definition's file and line", () => {
    const report = {
      schema: STEPS_SCHEMA,
      profile: "default",
      tags: null,
      selection: { groups: [], modules: [], paths: [] },
      wholeProject: true,
      counts: { scenarios: 0, steps: 0, definitions: 1, undefined: 0, ambiguous: 0, outOfScope: 0, stepData: 0, unused: 0, warnings: 1 },
      undefined: [],
      ambiguous: [],
      outOfScope: [],
      stepData: [],
      unused: [],
      warnings: [{ code: "AM2106", message: "The expression is not valid.", file: "src/steps/orders.ts", line: 12 }],
      limits: [],
      unchecked: [],
    } satisfies Parameters<typeof formatStepsText>[0];

    expect(formatStepsText(report)).toContain("AM2106: The expression is not valid.  (src/steps/orders.ts:12)");
  });
});

describe("the text report", () => {
  it("groups findings by feature and keeps each kind apart", async () => {
    const root = write("text");
    const text = formatStepsText(await stepsProject({ cwd: root, env: cleanEnv() }));
    expect(text).toContain("Undefined steps (1)");
    expect(text).toContain("    line 8  When the admin repairs the contract");
    expect(text).toContain("AM2101: no definition matches; runs on \"admin-api/contract-repair\"");
    expect(text).toContain("Ambiguous steps (1)");
    expect(text).toContain('- Given "a shopper arrives"  [shop]  groups/shop/autometa.steps.ts:6');
    expect(text).toContain("Steps defined out of scope (1)");
    expect(text).toContain('- Given "a shopper arrives"  [shop]');
    expect(text).toContain("Unused definitions (1)");
    expect(text).toContain('Given "the audit log is empty"  [admin-api]  groups/admin-api/autometa.steps.ts:7');
  });

  it("builds the same report for the same project, so a CI step can diff it", async () => {
    const root = write("stable");
    const first = JSON.stringify(await stepsProject({ cwd: root, env: cleanEnv() }));
    const second = JSON.stringify(await stepsProject({ cwd: root, env: cleanEnv() }));
    expect(second).toBe(first);
  });
});

describe("autometa steps (the command)", () => {
  const savedExitCode = process.exitCode;
  let out: string;
  let errors: string[];

  beforeEach(() => {
    out = "";
    errors = [];
    process.exitCode = undefined;
    vi.spyOn(process.stdout, "write").mockImplementation((chunk: string | Uint8Array) => {
      out += String(chunk);
      return true;
    });
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      out += `${args.map(String).join(" ")}\n`;
    });
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(" "));
    });
    for (const key of environmentKeys) {
      vi.stubEnv(key, "");
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    process.exitCode = savedExitCode;
  });

  const run = async (...args: string[]) => {
    const program = new Command().exitOverride();
    registerStepsCommand(program);
    await program.parseAsync(["node", "autometa", "steps", ...args]);
  };

  it("exits 0 with findings, and 4 under --strict", async () => {
    const root = write("exit");
    const config = join(root, "autometa.config.ts");
    await run("-c", config);
    expect(process.exitCode).toBe(0);
    expect(out).toContain("Undefined steps (1)");

    out = "";
    await run("-c", config, "--strict");
    expect(process.exitCode).toBe(4);
  });

  it("exits 2 with AM1005 and no stack for an environment the config does not define", async () => {
    const root = write("environment-command");
    await run("-c", join(root, "autometa.config.ts"), "-e", "staging");
    expect(process.exitCode).toBe(2);
    expect(errors).toEqual(['AM1005 Unknown environment "staging". Defined environments: default.']);
  });

  it("prints JSON with --json", async () => {
    const root = write("json");
    await run("-c", join(root, "autometa.config.ts"), "--json", "-g", "shop");
    const parsed = JSON.parse(out) as { schema: string; counts: { scenarios: number }; selection: { groups: string[] } };
    expect(parsed.schema).toBe("autometa.steps/v1");
    expect(parsed.counts.scenarios).toBe(1);
    expect(parsed.selection.groups).toEqual(["shop"]);
    expect(process.exitCode).toBe(0);
  });

  it("exits 2 for a selection error and 3 for a step file that throws, printing no stack", async () => {
    const root = write("exit-codes");
    await run("-c", join(root, "autometa.config.ts"), "-g", "nope");
    expect(process.exitCode).toBe(2);
    expect(errors.join("\n")).toContain("AM1201");

    errors = [];
    const broken = write("exit-codes-3", { "steps/common.steps.ts": `throw new Error("boom");\n` });
    await run("-c", join(broken, "autometa.config.ts"));
    expect(process.exitCode).toBe(3);
    expect(errors.join("\n")).toContain("AM1109");
    // The file that failed is named, with what it threw.
    expect(errors.join("\n")).toMatch(/steps\/common\.steps\.ts\s+Error: boom/u);
  });
});

describe("stepsProject: an outline whose Examples blocks the tag expression only partly keeps", () => {
  const files = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/*.steps.ts"] } },
});
`,
  "steps/base-runner.ts": `import { CucumberRunner } from "@autometa/runner";

export const baseRunner = CucumberRunner.builder().withWorld({}).derivable();
`,
  "steps/orders.steps.ts": `import { baseRunner } from "./base-runner";

export const stepsEnvironment = baseRunner.steps();
export const { Given } = stepsEnvironment;

Given("a small latte is ordered", () => {});
// Only the work-in-progress rows use this one.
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
};
  const place = (name: string): string => {
    const root = join(base, name);
    for (const [path, content] of Object.entries(files)) {
      const target = join(root, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    return root;
  };

  it("reports no undefined step for a row of an excluded block, and does not call its step unused", async () => {
    const root = place("partly-kept");
    const smoke = await stepsProject({ cwd: root, env: cleanEnv(), tags: "@smoke" });

    expect(smoke.counts).toMatchObject({ scenarios: 1, undefined: 0, ambiguous: 0, outOfScope: 0 });
    expect(smoke.undefined).toEqual([]);
    // The `huge` definition is only used by an excluded row, which is still a use: the project refers to it.
    expect(smoke.unused).toEqual([]);

    const everything = await stepsProject({ cwd: root, env: cleanEnv() });
    expect(everything.counts.undefined).toBe(1);
    expect(everything.undefined[0]).toMatchObject({ step: "Given a giant latte is ordered" });
  });
});

describe("a RegExp step on a suite tree (D-100 1.2)", () => {
  it("is shown as /source/flags in the text, and as a regexp expression in the JSON", async () => {
    const dir = join(base, "regexp-tree");
    const tree: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["suite.ts", "groups/**/*.ts"] },
    modules: { stepScoping: "scoped", groups: { shop: { root: "groups/shop" } } },
  },
});
`,
      "suite.ts": `import { defineSuite } from "@autometa/core";\n\nexport const root = defineSuite({});\n`,
      "groups/shop/node.ts": `import { root } from "../../suite";\n\nexport const shop = root.group("shop", {});\n`,
      "groups/shop/steps.ts": `import { shop } from "./node";\n\nshop.Given(/^a shopper (\\w+)$/i, () => undefined);\nshop.When(/^the till (\\d+) is open$/, () => undefined);\n`,
      "groups/shop/basket.feature": "Feature: Basket\n  Scenario: A basket\n    Given a shopper ada\n",
    };
    for (const [path, content] of Object.entries(tree)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }

    const report = await stepsProject({ cwd: dir, env: cleanEnv() });

    expect(report.undefined).toEqual([]);
    expect(report.unused.map((definition) => definition.expression)).toEqual([{ kind: "regexp", source: "^the till (\\d+) is open$", flags: "", groups: "strings" }]);
    expect(formatStepsText(report)).toContain("When /^the till (\\d+) is open$/  [shop");
    const parsed = JSON.parse(JSON.stringify(report)) as { unused: { expression: unknown }[] };
    expect(parsed.unused[0]?.expression).toEqual({ kind: "regexp", source: "^the till (\\d+) is open$", flags: "", groups: "strings" });
  });
});
