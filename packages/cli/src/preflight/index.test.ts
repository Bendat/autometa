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

/** A step file that throws a diagnostic while it loads, as `@autometa/http`'s mapping does for a key it does not have. */
const REFUSES = `throw Object.assign(new Error("AM2502: the mapping refuses this"), { code: "AM2502", detail: "the mapping refuses this" });\n`;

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

  it("reports a diagnostic a step file throws under its own code, with the file and line, and exit code 3 (D-137)", async () => {
    const dir = project({
      "autometa.config.ts": config(),
      "steps/orders.steps.ts": BASKET,
      "steps/refuses.steps.ts": REFUSES,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { error, printed } = await run(dir);
    expect(error?.exitCode).toBe(3);
    expect(error?.code).toBe("AM2502");
    expect(error?.message).toContain("Errors (1)");
    expect(error?.message).toContain("AM2502 error: the mapping refuses this  (steps/refuses.steps.ts:1)");
    expect(error?.message).not.toContain("AM1109");
    expect(error?.message).not.toMatch(/\n\s+at\s/u);
    expect(error?.message).toContain("The run did not start (exit code 3).");
    expect(printed).toBe("");
  });

  it("softens a diagnostic a step file throws to a warning when no selected feature can see the file (D-137)", async () => {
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
      "groups/api/steps/api.steps.ts": REFUSES,
      "features/orders.feature": FEATURE("Given a basket"),
    });
    const { result, printed, error } = await run(dir);
    expect(error).toBeUndefined();
    expect(result?.status).toBe("findings");
    expect(printed).toContain("AM2502 warning: the mapping refuses this No selected feature can see this file, so the run does not import it.  (groups/api/steps/api.steps.ts:1)");
    expect(printed).toContain("Warnings (1)");
    expect(printed).not.toContain("AM1109");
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
  describe("the env of a node (D-118)", () => {
    // A cafe in miniature: a root that needs nothing, a `payments` group whose env has a required secret and a required
    // URL and no `requires`, and a `loyalty` group that `requires` a key and has a scenario of its own.
    const envConfig = (extra = ""): string => `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features", "groups"], steps: ["suite.ts", "groups/**/node.ts"] },
    modules: {
      stepScoping: "scoped",
      groups: { payments: { root: "groups/payments", modules: [] }, loyalty: { root: "groups/loyalty", modules: [] } },
    },
    ${extra}
  },
  environments: { ci: {} },
});
`;
    const ENV_PROJECT: Record<string, string> = {
      "autometa.config.ts": envConfig(),
      "suite.ts": `import { defineEnv, defineSuite, e } from "@autometa/suite-tree";

const env = defineEnv({
  PFENV_TOKEN: e.string().secret().optional(),
  PFENV_URL: e.url().optional(),
  PFENV_LOYALTY_KEY: e.string().optional(),
});

export const root = defineSuite({ env });
export const { Given } = root;

Given("the cafe is open", () => {});
`,
      "groups/payments/node.ts": `import { root } from "../../suite";

export const payments = root.group("payments", {
  env: (parent) => ({ PFENV_TOKEN: parent.PFENV_TOKEN.required(), PFENV_URL: parent.PFENV_URL.required() }),
});
export const { Given } = payments;
`,
      "groups/loyalty/node.ts": `import { root } from "../../suite";

export const loyalty = root.group("loyalty", {
  env: (parent) => ({ PFENV_LOYALTY_KEY: parent.PFENV_LOYALTY_KEY.required() }),
  requires: ["PFENV_LOYALTY_KEY"],
});
export const { Given } = loyalty;
`,
      "features/root.feature": "Feature: Opening\n\n  Scenario: The cafe opens\n    Given the cafe is open\n",
      "groups/payments/payments.feature":
        "Feature: Payments\n\n  Scenario: A card is charged\n    Given the cafe is open\n\n  Scenario: A card is refunded\n    Given the cafe is open\n",
      "groups/loyalty/loyalty.feature": "Feature: Loyalty\n\n  Scenario: A stamp is added\n    Given the cafe is open\n",
    };
    const COMPLETE = { PFENV_TOKEN: "token-value-123456", PFENV_URL: "https://pay.example.test", PFENV_LOYALTY_KEY: "loyalty-key-value" };

    it("prints a section for a node whose env would fail, names the keys and never a value, and lets the run start", async () => {
      const dir = project({ ...ENV_PROJECT });
      const { result, printed, error } = await run(dir, { env: { ...COMPLETE, PFENV_TOKEN: "", PFENV_URL: "" } });
      expect(error).toBeUndefined();
      expect(result?.status).toBe("findings");
      expect(result?.model).toBeDefined();
      expect(printed).toContain("Preflight: 1 node whose env would fail.");
      expect(printed).toContain("Env (1)");
      expect(printed).toContain("  payments  2 scenarios will fail");
      expect(printed).toContain('AM2524: The env of "payments" could not be resolved for the profile "default":');
      expect(printed).toContain("missing: PFENV_TOKEN, PFENV_URL (no value in the process environment, and no default)");
      expect(printed).toContain("Run `autometa env check` to see every node.");
      expect(printed).toContain("The run continues");
      // The section is its own: the errors section is for what stops a run or cannot be placed.
      expect(printed).not.toContain("Errors (");
    });

    it("names an invalid value for a node, and never a secret's value", async () => {
      const { printed } = await run(project({ ...ENV_PROJECT }), { env: { ...COMPLETE, PFENV_URL: "", PFENV_TOKEN: "secret-token-value-9" } });
      expect(printed).toContain("missing: PFENV_URL");
      expect(printed).not.toContain("secret-token-value-9");
    });

    it("says nothing when the process gives every key the selected nodes need", async () => {
      const { result, printed } = await run(project({ ...ENV_PROJECT }), { env: COMPLETE });
      expect(result?.status).toBe("clean");
      expect(printed).toBe("");
    });

    it("reports the profile's own files: a key in .env.ci is found under -e ci and missing without it", async () => {
      const dir = project({ ...ENV_PROJECT, ".env.ci": "PFENV_TOKEN=ci-token-value-1\nPFENV_URL=https://ci.example.test\n" });
      const withProfile = await run(dir, { environment: "ci", env: COMPLETE });
      expect(withProfile.result?.status).toBe("clean");
      const without = await run(dir, { env: {} });
      expect(without.printed).toContain("Env (1)");
      expect(without.printed).toContain('for the profile "default"');
    });

    it("prints nothing for a node that would be skipped: its requires is the author's choice, and the run reports each skip", async () => {
      const { result, printed } = await run(project({ ...ENV_PROJECT }), { env: { ...COMPLETE, PFENV_LOYALTY_KEY: "" } });
      expect(result?.status).toBe("clean");
      expect(printed).toBe("");
    });

    it("prints a node that would fail on a requires under env.onMissing: fail, with AM2525", async () => {
      const dir = project({ ...ENV_PROJECT, "autometa.config.ts": envConfig(`env: { onMissing: "fail" },`) });
      const { result, printed } = await run(dir, { env: { ...COMPLETE, PFENV_LOYALTY_KEY: "" } });
      expect(result?.status).toBe("findings");
      expect(printed).toContain("Env (1)");
      expect(printed).toContain("  loyalty  1 scenario will fail");
      expect(printed).toContain("AM2525:");
      expect(printed).toContain("requires env PFENV_LOYALTY_KEY");
    });

    it("does not read a node outside the selection: -g leaves another group's missing key unreported", async () => {
      const { result, printed } = await run(project({ ...ENV_PROJECT }), { env: { ...COMPLETE, PFENV_TOKEN: "" }, groups: ["loyalty"] });
      expect(result?.status).toBe("clean");
      expect(printed).toBe("");
    });

    it("stops under --strict with exit code 4 and the section, before anything starts", async () => {
      const { error, result, printed } = await run(project({ ...ENV_PROJECT }), { env: { ...COMPLETE, PFENV_TOKEN: "" }, strict: true });
      expect(result).toBeUndefined();
      expect(error?.exitCode).toBe(4);
      expect(error?.code).toBe("AM2524");
      expect(error?.message).toContain("Env (1)");
      expect(error?.message).toContain("--strict: the run did not start (exit code 4).");
      expect(printed).toBe("");
    });

    it("warns, and goes on, when a .env file does not parse, so the preflight never stops a run that works today", async () => {
      const dir = project({ ...ENV_PROJECT, ".env": 'PFENV_TOKEN="never closed\n' });
      const { result, printed, error } = await run(dir, { env: COMPLETE });
      expect(error).toBeUndefined();
      expect(result?.status).toBe("findings");
      expect(printed).toContain("AM1014");
      expect(printed).toContain(".env");
    });

    describe("a secret's value in another variable", () => {
      // PFENV_TOKEN is a secret and PFENV_URL is not: a value that is wrong for PFENV_URL quotes what it was given, which is the
      // token. The run masks every secret it resolved in the errors it raises, and so must what the preflight prints.
      const TOKEN = "tok-9f8e7d6c5b4a-secret";
      const shared = { ...COMPLETE, PFENV_TOKEN: TOKEN, PFENV_URL: TOKEN };

      it("masks it in what the preflight prints, and says which key is wrong", async () => {
        const { printed, error } = await run(project({ ...ENV_PROJECT }), { env: shared });
        expect(error).toBeUndefined();
        expect(printed).toContain("Env (");
        expect(printed).toContain("invalid: PFENV_URL");
        expect(printed).not.toContain(TOKEN);
      });

      it("masks it in the AM1014 warning for a guard whose error quotes the value", async () => {
        const quoting = {
          "groups/payments/node.ts": `import { root } from "../../suite";

export const payments = root.group("payments", {
  env: (parent) => ({
    PFENV_TOKEN: parent.PFENV_TOKEN.required(),
    PFENV_URL: parent.PFENV_URL.required().narrow((value): value is string => {
      throw new Error(\`cannot use \${value}\`);
    }),
  }),
});
export const { Given } = payments;
`,
        };
        const { printed, error } = await run(project({ ...ENV_PROJECT, ...quoting }), { env: { ...COMPLETE, PFENV_TOKEN: TOKEN, PFENV_URL: `https://pay.example.test/${TOKEN}` }, strict: true });
        expect(error?.code).toBe("AM1014");
        expect(error?.message).not.toContain(TOKEN);
        expect(JSON.stringify(error?.diagnostics)).not.toContain(TOKEN);
        expect(printed).not.toContain(TOKEN);
      });

      it("masks it in the diagnostics a stopped run carries, and in the report", async () => {
        const { error } = await run(project({ ...ENV_PROJECT }), { env: shared, strict: true });
        expect(error?.exitCode).toBe(4);
        expect(error?.message).not.toContain(TOKEN);
        expect(JSON.stringify(error?.diagnostics)).not.toContain(TOKEN);
        expect(JSON.stringify({ code: error?.code, detail: error?.detail })).not.toContain(TOKEN);
      });
    });

    describe("a guard that throws an ordinary error", () => {
      // `.narrow()` runs while the node's env is read. A plain error from it is not a parse failure: the executor fails that
      // node's scenarios with it, so the preflight must not abort the run over it.
      const THROWING: Record<string, string> = {
        ...ENV_PROJECT,
        "suite.ts": (ENV_PROJECT["suite.ts"] ?? "").replace("PFENV_URL: e.url().optional(),", "PFENV_URL: e.url().optional(),\n  PFENV_MODE: e.string().optional(),"),
        "groups/payments/node.ts": `import { root } from "../../suite";

export const payments = root.group("payments", {
  env: (parent) => ({
    PFENV_TOKEN: parent.PFENV_TOKEN.required(),
    PFENV_URL: parent.PFENV_URL.required(),
    PFENV_MODE: parent.PFENV_MODE.narrow((value): value is string => {
      throw new Error("the guard exploded");
    }),
  }),
});
export const { Given } = payments;
`,
      };
      const given = { ...COMPLETE, PFENV_MODE: "fast" };

      it("prints AM1014 naming the node and returns, so the run goes on", async () => {
        const { result, printed, error } = await run(project({ ...THROWING }), { env: given });
        expect(error).toBeUndefined();
        expect(result?.status).toBe("findings");
        expect(result?.model).toBeDefined();
        expect(printed).toContain("AM1014");
        expect(printed).toContain('could not check the env of the selected nodes, so the run goes ahead without it');
        expect(printed).toContain('"payments"');
        expect(printed).toContain("the guard exploded");
        expect(printed).not.toContain("Env (");
        expect(printed).toContain("The run continues");
      });

      it("stops under --strict with exit code 4, as it does for any warning", async () => {
        const { result, error } = await run(project({ ...THROWING }), { env: given, strict: true });
        expect(result).toBeUndefined();
        expect(error?.exitCode).toBe(4);
        expect(error?.code).toBe("AM1014");
      });

      it("keeps the error: the diagnostic's detail carries its stack", async () => {
        const { error } = await run(project({ ...THROWING }), { env: given, strict: true });
        expect(error?.diagnostics[0]?.detail).toContain("the guard exploded");
      });
    });

    it("says nothing about a project that declares no env", async () => {
      const dir = project({
        "autometa.config.ts": config(),
        "steps/orders.steps.ts": BASKET,
        "features/orders.feature": FEATURE("Given a basket", "When the customer pays"),
      });
      const { result, printed } = await run(dir, { env: {} });
      expect(result?.status).toBe("clean");
      expect(printed).toBe("");
    });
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

describe("runPreflight: test.serial and the @perf tags", () => {
  const files = (test: string, orders = FEATURE("Given a basket", "When the customer pays")): Record<string, string> => ({
    "autometa.config.ts": config(test),
    "steps/orders.steps.ts": BASKET,
    "features/orders.feature": orders,
  });

  it("says nothing when every test.serial entry matches a feature file", async () => {
    const { result, printed } = await run(project(files(`, test: { serial: ["features"] }`)));
    expect(result?.status).toBe("clean");
    expect(printed).toBe("");
  });

  it("warns about an entry that matches no feature file (AM1027), and the run goes on", async () => {
    const lax = await run(project(files(`, test: { serial: ["features/orders.feature", "features/biling"] }`)));
    expect(lax.error).toBeUndefined();
    expect(lax.result?.status).toBe("findings");
    expect(lax.printed).toContain("AM1027");
    expect(lax.printed).toContain('"features/biling"');
    expect(lax.printed).not.toContain('"features/orders.feature" matches no');
  });

  it("stops under --strict with exit code 4", async () => {
    const strict = await run(project(files(`, test: { serial: ["features/biling"] }`)), { strict: true });
    expect(strict.error?.exitCode).toBe(4);
    expect(strict.error?.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(["AM1027"]);
  });

  it("treats a scenario tagged @perf or @perf:weight=N as any other: nothing to say (D-204)", async () => {
    const tagged = project(files("", `@perf\nFeature: Orders\n\n  @perf:weight=2\n  Scenario: A customer orders\n    Given a basket\n`));
    expect((await run(tagged)).result?.status).toBe("clean");
    expect((await run(tagged, { strict: true })).error).toBeUndefined();
  });

  it("prints a weight the load cannot use (AM3604) and runs on; --strict stops", async () => {
    const tagged = project(files("", `Feature: Orders\n\n  @perf:weight=0\n  Scenario: A customer orders\n    Given a basket\n`));
    const lax = await run(tagged);
    expect(lax.error).toBeUndefined();
    expect(lax.printed).toContain("AM3604");
    expect((await run(tagged, { strict: true })).error?.exitCode).toBe(4);
  });

  it("warns about a @perf: tag outside the grammar (AM1028), with what it likely meant, and stops under --strict", async () => {
    const tagged = project(files("", `Feature: Orders\n\n  @perf:wieght=2\n  Scenario: A customer orders\n    Given a basket\n`));
    const lax = await run(tagged);
    expect(lax.result?.status).toBe("findings");
    expect(lax.printed).toContain("AM1028");
    expect(lax.printed).toContain("Did you mean @perf:weight=2?");
    const strict = await run(tagged, { strict: true });
    expect(strict.error?.exitCode).toBe(4);
  });

  it("does not warn about @serial, which is a tag Autometa gives a meaning", async () => {
    const { result } = await run(project(files("", `@serial\nFeature: Orders\n\n  Scenario: A customer orders\n    Given a basket\n`)));
    expect(result?.status).toBe("clean");
  });
});
