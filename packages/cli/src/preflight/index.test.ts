/* eslint-disable turbo/no-undeclared-env-vars -- the test hands its own environment to the code under test */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { readManifest } from "@autometa/project";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { loadExecutorConfig } from "../loaders/config";
import { prepareRunManifest } from "../utils/project-manifest";

import { PreflightError, runPreflight, type PreflightOptions, type PreflightResult } from "./index";

/**
 * The preflight on real projects: a config, features and step files in a scratch folder under
 * `packages/cli/.conformance`, below this package's `node_modules`, which holds `@autometa/config`,
 * `@autometa/suite-tree` and `@autometa/project` for the files in them.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "preflight");

const config = (modules = ""): string => `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] }${modules} },
});
`;

const ENV = `import { defineSuite } from "@autometa/suite-tree";
export const root = defineSuite({});
export const { Given, When, Then } = root;
`;

const BASKET = `${ENV}Given("a basket", () => {});
When("the customer pays", () => {});
`;

const FEATURE = (...steps: string[]): string =>
  `Feature: Orders\n\n  Scenario: A customer orders\n${steps.map((step) => `    ${step}`).join("\n")}\n`;

let counter = 0;

const project = (files: Record<string, string>): string => {
  const dir = join(workRoot, `project-${++counter}`);
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
};

interface Outcome {
  readonly result?: PreflightResult;
  readonly error?: PreflightError;
  readonly printed: string;
}

const run = async (dir: string, extra: Partial<PreflightOptions> = {}): Promise<Outcome> => {
  const loaded = await loadExecutorConfig(dir, {});
  const printed: string[] = [];
  try {
    const result = await runPreflight({
      cwd: dir,
      projectRoot: dir,
      config: loaded.config,
      configPath: loaded.filePath,
      cacheDir: join(dir, ".cache"),
      env: {},
      print: (text) => printed.push(text),
      ...extra,
    });
    return { result, printed: printed.join("\n") };
  } catch (error) {
    if (error instanceof PreflightError) {
      return { error, printed: printed.join("\n") };
    }
    throw error;
  }
};

describe("runPreflight", () => {
  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("says nothing about a project that is fine", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("clean");
    expect(printed).toBe("");
  });

  it("hands back the model it resolved, with every step and hook the files registered, so a run writes it as its manifest", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    });
    const { result } = await run(dir);
    expect(result?.model?.definitions).toBe(true);
    expect(Object.values(result?.model?.steps ?? {}).map((step) => step.expression.source)).toEqual([
      "a basket",
      "the customer pays",
    ]);
    expect(result?.model?.files?.stepGlobs).toEqual(["steps/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"]);
  });

  it("records what each step binds to in the model, so a worker runs the plan's choice and matches nothing", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays", "Then a receipt is printed"),
    });
    const { result } = await run(dir);
    const ids = Object.fromEntries(
      Object.values(result?.model?.steps ?? {}).map((step) => [step.expression.source, step.id] as const)
    );
    // Lines 4 to 6 of the feature; the last step has no definition, which the plan records as none.
    expect(result?.model?.bindings).toEqual({
      "features/orders.feature": {
        4: { step: ids["a basket"] },
        5: { step: ids["the customer pays"] },
        6: { step: null },
      },
    });
  });

  it("writes two runs over different feature text to two manifests, each read by its own workers", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    });
    const write = async (): Promise<{ path: string; rev: string; bindings: unknown }> => {
      const { result } = await run(dir);
      const model = result?.model;
      const manifest = await prepareRunManifest({
        cwd: dir,
        projectRoot: dir,
        config: (await loadExecutorConfig(dir, {})).config,
        configPath: join(dir, "autometa.config.ts"),
        cacheDir: join(dir, ".cache"),
        env: {},
        ...(model ? { model } : {}),
      });
      return { path: manifest.path as string, rev: model?.rev as string, bindings: model?.bindings };
    };

    const first = await write();
    // The preflight loads without fingerprints, so `rev` does not see the feature's text. A step is added.
    writeFileSync(
      join(dir, "features", "orders.feature"),
      FEATURE("Given a basket", "When the customer pays", "Then a receipt is printed"),
      "utf8"
    );
    const second = await write();

    expect(second.rev).toBe(first.rev);
    expect(second.bindings).not.toEqual(first.bindings);
    expect(second.path).not.toBe(first.path);
    expect(readManifest(first.path).bindings).toEqual(first.bindings);
    expect(readManifest(second.path).bindings).toEqual(second.bindings);
  });

  it("says nothing about a row of an Examples block the tag expression excludes, and records the rows that run", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `${ENV}Given("a small latte is ordered", () => {});\nGiven("a huge latte is ordered", () => {});\n`,
      "features/orders.feature": `Feature: Orders

  Scenario Outline: Latte sizes
    Given a <size> latte is ordered

    @smoke
    Examples: Everyday
      | size  |
      | small |
      | huge  |

    @wip
    Examples: Not yet
      | size  |
      | giant |
`,
    });
    const smoke = await run(dir, { effectiveTags: "@smoke" });
    expect(smoke.error).toBeUndefined();
    expect(smoke.result?.status).toBe("clean");
    expect(smoke.printed).toBe("");
    const ids = Object.fromEntries(
      Object.values(smoke.result?.model?.steps ?? {}).map((step) => [step.expression.source, step.id] as const)
    );
    // The two rows that run are bound; the row of the other block is named, not bound, because it does not run.
    expect(smoke.result?.model?.bindings?.["features/orders.feature"]).toEqual({
      4: {
        rows: { "a small latte is ordered": ids["a small latte is ordered"], "a huge latte is ordered": ids["a huge latte is ordered"] },
        skipped: ["a giant latte is ordered"],
      },
    });

    // Without the tag expression the `giant` row runs, and nothing defines it.
    const all = await run(dir);
    expect(all.result?.status).toBe("findings");
    expect(all.printed).toContain("a giant latte is ordered");
  });

  it("hands back no model when a file did not finish loading, because its definitions would be missing from it", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `import net from "node:net";\n${BASKET}`.replace(
        "Given(",
        'net.connect(54321, "127.0.0.1");\nGiven('
      ),
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    });
    const { result } = await run(dir);
    expect(result?.status).toBe("findings");
    expect(result?.model).toBeUndefined();
  });

  it("prints one summary line for a project that is fine, with verbose", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await run(dir, { verbose: true });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0]?.[0]).toMatch(/^\[autometa\] Preflight: 2 steps in 1 scenario checked against 2 step definitions; nothing to report \(\d+ ms\)\.$/u);
  });

  it("prints an undefined step with its file, line and node, and lets the run go on", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays", "Then a receipt is emailed"),
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("Preflight: 1 undefined step.");
    expect(printed).toContain("Undefined steps (1)");
    expect(printed).toContain("features/orders.feature");
    expect(printed).toContain("line 6  Then a receipt is emailed");
    expect(printed).toContain("AM2101: no definition matches; runs on the root");
    expect(printed).toContain("The run continues");
    expect(printed).not.toContain("Warnings");
  });

  it("prints an ambiguous step with the definitions it matches", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `${BASKET}Given("a basket", () => {});\n`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { printed } = await run(dir);
    expect(printed).toContain("Preflight: 1 ambiguous step, 1 warning.");
    expect(printed).toContain("Ambiguous steps (1)");
    expect(printed).toContain("AM2102: matches 2 definitions on one node");
  });

  it("stops under --strict with exit code 4, and says so", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": FEATURE("Given a basket", "Then a receipt is emailed"),
    });
    const { error } = await run(dir, { strict: true });
    expect(error?.exitCode).toBe(4);
    expect(error?.message).toContain("Undefined steps (1)");
    expect(error?.message).toContain("--strict: the run did not start (exit code 4).");
  });

  it("stops with exit code 3 and names the file when a step file throws", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "steps/broken.steps.ts": `throw new Error("the ledger is offline");\n`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { error, printed } = await run(dir);
    expect(error?.exitCode).toBe(3);
    expect(error?.code).toBe("AM1109");
    expect(error?.message).toContain("Errors (1)");
    expect(error?.message).toContain("steps/broken.steps.ts");
    expect(error?.message).toContain("the ledger is offline");
    expect(error?.message).toContain("The run did not start (exit code 3).");
    expect(printed).toBe("");
  });

  it("prints a feature on a group the config does not declare (AM2108) and lets the run go on (D-63)", async () => {
    const dir = project({
      "autometa.config.ts": config(`, modules: { groups: { api: { root: "groups/api", modules: ["main"] } } }`),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": `@scope(ghost)\n${FEATURE("Given a basket")}`,
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("Preflight: 1 error.");
    expect(printed).toContain("AM2108");
    expect(printed).toContain("The run continues, and a feature that cannot be placed fails");
  });

  it("prints a scenario with no steps as a warning (AM2113), and lets the run go on", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": `${FEATURE("Given a basket", "When the customer pays")}
  Scenario: drafted
`,
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("AM2113");
    expect(printed).toContain('Scenario "drafted" has no steps, so it is skipped.');
    expect(printed).toContain("features/orders.feature");
    expect(printed).toContain("The run continues");
    expect(printed).not.toContain("Undefined steps");
  });

  it("stops under --strict, with exit code 4, for a feature on a group the config does not declare (AM2108)", async () => {
    const dir = project({
      "autometa.config.ts": config(`, modules: { groups: { api: { root: "groups/api", modules: ["main"] } } }`),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": `@scope(ghost)\n${FEATURE("Given a basket")}`,
    });
    const { error } = await run(dir, { strict: true });
    expect(error?.exitCode).toBe(4);
    expect(error?.code).toBe("AM2108");
  });

  it("gives a load error's exit code 3 priority over a selection error's 2", async () => {
    const dir = project({
      "autometa.config.ts": config(`, modules: { groups: { api: { root: "groups/api", modules: ["main"] } } }`),
      "steps/orders.steps.ts": BASKET,
      "steps/broken.steps.ts": `throw new Error("the ledger is offline");\n`,
      "features/orders.feature": `@scope(ghost)\n${FEATURE("Given a basket")}`,
    });
    const { error } = await run(dir);
    expect(error?.exitCode).toBe(3);
    expect(error?.message).toContain("AM1109");
    expect(error?.message).toContain("AM2108");
  });

  it("reports a file that reads env while it loads as a warning, and the run goes on", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `${BASKET}export const base = process.env.AUTOMETA_PREFLIGHT_TEST_URL;\n`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("Preflight: 1 warning.");
    expect(printed).toContain("AM1102  A project file read an environment variable while Autometa was loading it (1)");
    expect(printed).toContain("steps/orders.steps.ts:6  AUTOMETA_PREFLIGHT_TEST_URL");

    // The same finding stops the run under --strict.
    const strict = await run(dir, { strict: true });
    expect(strict.error?.exitCode).toBe(4);
  });

  it("blocks a connection made while a file loads, and does not call its steps undefined", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `import net from "node:net";\n${BASKET}`.replace(
        "Given(",
        'net.connect(54321, "127.0.0.1");\nGiven('
      ),
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    });
    const { printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(printed).toContain("AM1101  A project file opened a connection or started a server while Autometa was loading it (1)");
    expect(printed).toContain("127.0.0.1:54321");
    // The steps the file would have registered are unknown, so they are not reported as undefined.
    expect(printed).not.toContain("Undefined steps");
    expect(printed).toContain("Not checked");
    expect(printed).toContain("steps/orders.steps.ts did not finish loading, so 2 undefined steps that it may define were not reported.");
  });

  it("reports a file no selected feature can see as a warning, not an error", async () => {
    const dir = project({
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps", "groups/api/steps"] },
    modules: { stepScoping: "scoped", groups: { api: { root: "groups/api", modules: ["main"] } } },
  },
});
`,
      "steps/orders.steps.ts": BASKET,
      "groups/api/steps/api.steps.ts": `throw new Error("the api steps need a license");\n`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("AM1109");
    expect(printed).toContain("No selected feature can see this file, so the run does not import it.");
    expect(printed).toContain("Warnings (1)");
  });

  it("does not stop a run on an import only the runner can resolve (a Vite alias, a tsconfig path), and says what was not checked", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "steps/aliased.steps.ts": `import { world } from "@/support/world";\nexport const used = world;\n`,
      "features/orders.feature": FEATURE("Given a basket", "When the customer pays", "Then the order is shipped"),
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("Preflight: 1 warning.");
    expect(printed).toContain("AM1110  Autometa's loader could not import a project file the test runner may be able to (1)");
    expect(printed).toContain("steps/aliased.steps.ts");
    expect(printed).toContain("@/support/world");
    // The step the half-loaded file may define is not reported as undefined.
    expect(printed).toContain("steps/aliased.steps.ts did not finish loading");
    expect(printed).not.toContain("AM2101");
    expect(printed).toContain("The run continues.");

    // --strict does not turn a limit of the preflight's loader into a failed run.
    const strict = await run(dir, { strict: true });
    expect(strict.error).toBeUndefined();
  });

  it("still stops on a relative import that does not exist", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `${BASKET}import "./helpres";\n`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { error } = await run(dir);
    expect(error?.exitCode).toBe(3);
    expect(error?.code).toBe("AM1109");
  });

  it("closes a timer a step file starts while it loads, so the process is not kept alive", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `${BASKET}globalThis.__preflightTicks = 0;\nglobalThis.__preflightTimer = setInterval(() => { globalThis.__preflightTicks += 1; }, 5);\n`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    try {
      const { printed } = await run(dir);
      expect(printed).toContain("AM1105");
      await new Promise((done) => setTimeout(done, 50));
      expect((globalThis as { __preflightTicks?: number }).__preflightTicks).toBe(0);
    } finally {
      clearInterval((globalThis as { __preflightTimer?: NodeJS.Timeout }).__preflightTimer);
    }
  });

  it("goes on with a warning when it cannot finish, so a run that works today is never stopped by it", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": "Feature: Broken\n  Scenario: A table with ragged rows\n    Given a basket\n      | a |\n      | b | c |\n",
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("incomplete");
    expect(printed).toContain("AM1014 warning: The preflight could not check the project, so the run goes ahead without it:");
  });

  it("leaves the built-ins as it found them", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": `import net from "node:net";\nnet.connect(54321, "127.0.0.1");\n${BASKET}`,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const before = [process.env, (await import("node:net")).Socket.prototype.connect];
    await run(dir);
    expect([process.env, (await import("node:net")).Socket.prototype.connect]).toEqual(before);
  });
});

describe("runPreflight: the quarantine file (D-128)", () => {
  const entry = { reason: "The checkout service answers 500", owner: "payments-team", since: "2026-12-01" };
  const quarantined = (...entries: Record<string, unknown>[]): Record<string, string> => ({
    "autometa.config.ts": config(),
    "steps/orders.steps.ts": BASKET,
    "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
    "autometa.quarantine.json": JSON.stringify({ version: 1, entries }),
  });

  it("says nothing when every entry holds", async () => {
    const dir = project(quarantined({ ...entry, feature: "features/orders.feature", scenario: "A customer orders" }));
    const { result, printed } = await run(dir);
    expect(result?.status).toBe("clean");
    expect(printed).toBe("");
    expect(result?.model?.quarantine?.entries.map((found) => found.state)).toEqual(["active"]);
  });

  it("prints an expired entry (AM7002) and a clashing one (AM7004) as errors, and the run goes on", async () => {
    const dir = project(
      quarantined(
        { ...entry, feature: "features/orders.feature", scenario: "A customer orders", expires: "2026-12-02" },
        { ...entry, feature: "features/orders.feature", scenario: "A customer orders" },
        { ...entry, feature: "features/orders.feature", scenario: "A customer orders", reason: "Again" }
      )
    );
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("AM7002");
    expect(printed).toContain("AM7004");
    expect(printed).toContain("autometa.quarantine.json");
    expect(printed).toContain("The run continues.");
  });

  it("prints an entry that matches nothing (AM7003) as a warning, and the run goes on", async () => {
    const dir = project(quarantined({ ...entry, feature: "features/orders.feature", scenario: "A customer cancels" }));
    const { result, printed } = await run(dir);
    expect(result?.status).toBe("findings");
    expect(printed).toContain("1 warning");
    expect(printed).toContain("AM7003");
  });

  it("stops under --strict with exit code 4 for each of AM7002, AM7003 and AM7004", async () => {
    const expired = project(quarantined({ ...entry, feature: "features/orders.feature", scenario: "A customer orders", expires: "2026-12-02" }));
    const unmatched = project(quarantined({ ...entry, feature: "features/orders.feature", scenario: "Nobody" }));
    const clash = project(
      quarantined(
        { ...entry, feature: "features/orders.feature", scenario: "A customer orders" },
        { ...entry, feature: "features/orders.feature", scenario: "A customer orders" }
      )
    );
    for (const [dir, code] of [[expired, "AM7002"], [unmatched, "AM7003"], [clash, "AM7004"]] as const) {
      const { error } = await run(dir, { strict: true });
      expect(error?.exitCode, code).toBe(4);
      expect(error?.message, code).toContain(code);
    }
  });

  it("throws the AM7001 findings of a file that is not valid, exit code 2, before anything starts", async () => {
    const dir = project({ ...quarantined(), "autometa.quarantine.json": JSON.stringify({ version: 1, entries: [{ id: "x" }] }) });
    await expect(run(dir)).rejects.toMatchObject({ code: "AM7001", exitCode: 2 });
  });

  it("warns about a @failing tag (AM2402), and stops under --strict", async () => {
    const files = {
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "features/orders.feature": `Feature: Orders\n\n  @failing\n  Scenario: A customer orders\n    Given a basket\n`,
    };
    const lax = await run(project(files));
    expect(lax.result?.status).toBe("findings");
    expect(lax.printed).toContain("AM2402");
    expect(lax.printed).toContain("does nothing since 1.0");
    const strict = await run(project(files), { strict: true });
    expect(strict.error?.exitCode).toBe(4);
  });
});
