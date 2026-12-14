/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PreflightError } from "../preflight";
import { reportCommandError } from "../utils/report-command-error";

import { runFeatures } from "./run";

/**
 * The preflight through `autometa run`, with a real Vitest process and with the standalone runtime.
 * The step files append to a trace file when a scenario's step runs, so a test can say whether the
 * runner started at all, and what it ran. The preflight's report goes to standard error, which the
 * test captures with a spy and orders against the trace by time.
 *
 * The scratch folders sit under `packages/cli/.conformance`, below this package's `node_modules`.
 * The Vitest plugin is loaded from the sibling package's source, and the executor it generates imports
 * is linked into the scratch folder. The orchestrator starts `vitest` from the PATH, which a package
 * script (`pnpm test`) extends with this package's `node_modules/.bin`.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pluginEntry = join(packageDir, "..", "vitest-plugins", "src", "index.ts").replace(/\\/gu, "/");
const workRoot = join(packageDir, ".conformance", "run-preflight");

const VITEST_CONFIG = `import { defineConfig } from "vitest/config";
import { autometa } from ${JSON.stringify(pluginEntry)};

export default defineConfig({
  plugins: [autometa()],
  test: { include: ["**/*.feature"], pool: "forks", reporters: ["dot"] },
});
`;

const CONFIG = (extra = ""): string => `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] }${extra} },
});
`;

const STEPS = `import { appendFileSync } from "node:fs";

import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given } = root;

Given("a customer has a basket", () => {
  appendFileSync(process.env.AUTOMETA_KIT_TRACE as string, \`\${Date.now()} basket\\n\`);
});
`;

// The second scenario's step has no definition.
const FEATURE = `Feature: Orders

  Scenario: A customer has a basket
    Given a customer has a basket

  Scenario: A customer is refunded
    Given a customer has a basket
    Then the refund reaches the customer's card
`;

/** A step file that throws a diagnostic while it loads, as `@autometa/http`'s mapping does for a key it does not have. */
const REFUSES = `throw Object.assign(new Error("AM2502: the mapping refuses this"), { code: "AM2502", detail: "the mapping refuses this" });\n`;

// A root whose env has one required key: no layer gives it, so the scenarios fail when they start.
const ENV_STEPS = `import { appendFileSync } from "node:fs";

import { defineEnv, defineSuite, e } from "@autometa/suite-tree";

export const root = defineSuite({ env: defineEnv({ PFE2E_TOKEN: e.string().secret() }) });
export const { Given } = root;

Given("a customer has a basket", () => {
  appendFileSync(process.env.AUTOMETA_KIT_TRACE as string, \`\${Date.now()} basket\\n\`);
});
`;

// A guard that throws an ordinary error: the executor fails the node's scenarios with it, and the preflight must not abort the run.
const THROWING_STEPS = ENV_STEPS.replace(
  "PFE2E_TOKEN: e.string().secret()",
  "PFE2E_TOKEN: e.string().secret().narrow((value): value is string => { throw new Error(\"the guard exploded\"); })"
);

const ENV_FEATURE = "Feature: Orders\n\n  Scenario: A customer has a basket\n    Given a customer has a basket\n\n  Scenario: A second basket\n    Given a customer has a basket\n";

const environmentKeys = ["AUTOMETA_MANIFEST", "AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_DRY_RUN", "AUTOMETA_PREFLIGHT", "PFE2E_TOKEN"];

describe("autometa run: the preflight", () => {
  const saved: Record<string, string | undefined> = {};
  let dir: string;
  let cache: string;
  let trace: string;
  let counter = 0;
  /** `[time, text]` of what the preflight printed to standard error. */
  let printed: Array<[number, string]>;

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    const scope = join(workRoot, "node_modules", "@autometa");
    mkdirSync(scope, { recursive: true });
    symlinkSync(join(packageDir, "..", "vitest-executor"), join(scope, "vitest-executor"), "junction");
  });

  const scaffold = (files: Record<string, string>): void => {
    for (const [path, content] of Object.entries({
      "autometa.config.ts": CONFIG(),
      "vitest.config.ts": VITEST_CONFIG,
      "features/orders.feature": FEATURE,
      "steps/orders.steps.ts": STEPS,
      ...files,
    })) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  beforeEach(() => {
    const nested = Object.keys(process.env).filter((key) => key.startsWith("VITEST") || key === "NODE_ENV");
    for (const key of [...environmentKeys, ...nested, "AUTOMETA_CACHE_DIR", "AUTOMETA_KIT_TRACE"]) {
      saved[key] = process.env[key];
    }
    for (const key of [...environmentKeys, ...nested]) {
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    cache = join(dir, ".cache");
    trace = join(dir, "trace.txt");
    mkdirSync(dir, { recursive: true });
    writeFileSync(trace, "");
    process.env.AUTOMETA_CACHE_DIR = cache;
    process.env.AUTOMETA_KIT_TRACE = trace;
    printed = [];
    vi.spyOn(console, "warn").mockImplementation((text: unknown) => {
      printed.push([Date.now(), String(text)]);
    });
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const ran = (): number[] =>
    readFileSync(trace, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => Number(line.split(" ")[0]));

  const preflightText = (): string => printed.map(([, text]) => text).join("\n");

  describe("with a native runner (Vitest)", () => {
    it("prints an undefined step before the runner starts, and the run goes on", async () => {
      scaffold({});

      const result = await runFeatures({ cwd: dir });

      // The scenarios whose steps are all defined ran; the other failed, as it does without a preflight.
      expect(result.exitCode).toBe(1);
      expect(ran().length).toBeGreaterThanOrEqual(1);
      const text = preflightText();
      expect(text).toContain("Preflight: 1 undefined step.");
      expect(text).toContain("features/orders.feature");
      expect(text).toContain("line 8  Then the refund reaches the customer's card");
      expect(text).toContain("AM2101: no definition matches; runs on the root");
      expect(text).toContain("The run continues");
      // Printed up front: before the first step ran in the worker.
      const firstReport = printed.find(([, line]) => line.includes("Preflight:"))?.[0] as number;
      expect(firstReport).toBeLessThanOrEqual(Math.min(...ran()));
    }, 120_000);

    it("says nothing when every step is defined", async () => {
      scaffold({ "features/orders.feature": FEATURE.replace("    Then the refund reaches the customer's card\n", "") });

      const result = await runFeatures({ cwd: dir });

      expect(result.exitCode).toBe(0);
      expect(preflightText()).not.toContain("Preflight");
    }, 120_000);

    it("stops before the runner spawns, with exit code 3, when a step file throws", async () => {
      scaffold({ "steps/broken.steps.ts": `throw new Error("the ledger is offline");\n` });

      const error = await runFeatures({ cwd: dir }).then(
        () => undefined,
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(PreflightError);
      expect((error as PreflightError).exitCode).toBe(3);
      expect((error as PreflightError).message).toContain("AM1109");
      expect((error as PreflightError).message).toContain("steps/broken.steps.ts");
      expect((error as PreflightError).message).toContain("the ledger is offline");
      // Nothing started: no worker ran a step and no manifest was written for one.
      expect(ran()).toEqual([]);
      expect(existsSync(join(cache, "manifests"))).toBe(false);
    }, 120_000);

    it("prints a feature on a group the config does not declare (AM2108) and runs the other features (D-63)", async () => {
      scaffold({
        "autometa.config.ts": CONFIG(`, modules: { groups: { api: { root: "groups/api", modules: ["main"] } } }`),
        "features/orders.feature": `@scope(ghost)\n${FEATURE}`,
        "features/basket.feature": "Feature: Basket\n\n  Scenario: A customer has a basket\n    Given a customer has a basket\n",
      });

      // The preflight no longer stops the run for a feature that cannot be placed: that feature fails, as it
      // does when Vitest runs without the CLI, and the other feature's scenario runs.
      const result = await runFeatures({ cwd: dir });

      expect(result.exitCode).toBe(1);
      expect(ran()).toHaveLength(1);
      const text = preflightText();
      expect(text).toContain("AM2108");
      expect(text).toContain("The run continues, and a feature that cannot be placed fails");
      expect(text).not.toContain("The run did not start");
    }, 120_000);

    it("stops on a feature that cannot be placed under --strict, with exit code 4, before the runner starts", async () => {
      scaffold({
        "autometa.config.ts": CONFIG(`, modules: { groups: { api: { root: "groups/api", modules: ["main"] } } }`),
        "features/orders.feature": `@scope(ghost)\n${FEATURE}`,
      });

      const error = await runFeatures({ cwd: dir, strict: true }).then(
        () => undefined,
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(PreflightError);
      expect((error as PreflightError).exitCode).toBe(4);
      expect((error as PreflightError).message).toContain("AM2108");
      expect(ran()).toEqual([]);
    }, 120_000);

    it("stops under --strict with exit code 4 before the runner starts", async () => {
      scaffold({});

      const error = await runFeatures({ cwd: dir, strict: true }).then(
        () => undefined,
        (caught: unknown) => caught
      );

      expect((error as PreflightError).exitCode).toBe(4);
      expect(ran()).toEqual([]);
    }, 120_000);

    it("stops before the runner spawns, with exit code 2, when the quarantine file is not valid (AM7001)", async () => {
      scaffold({
        "autometa.quarantine.json": JSON.stringify({ version: 1, entries: [{ id: "basket", reason: "flaky", since: "2026-12-01", expires: "soon" }] }),
      });

      const error = await runFeatures({ cwd: dir }).then(
        () => undefined,
        (caught: unknown) => caught
      );

      expect((error as { exitCode?: number }).exitCode).toBe(2);
      expect((error as Error).message).toContain("AM7001");
      expect((error as Error).message).toContain("entries[0]");
      expect(ran()).toEqual([]);
    }, 120_000);

    it("prints an expired quarantine entry (AM7002) and the run goes on", async () => {
      scaffold({
        "features/orders.feature": FEATURE.replace("    Then the refund reaches the customer's card\n", ""),
        "autometa.quarantine.json": JSON.stringify({
          version: 1,
          entries: [{ feature: "features/orders.feature", scenario: "A customer has a basket", reason: "flaky", owner: "orders", since: "2026-11-01", expires: "2026-11-30" }],
        }),
      });

      const result = await runFeatures({ cwd: dir });

      expect(result.exitCode).toBe(0);
      expect(ran().length).toBeGreaterThanOrEqual(1);
      expect(preflightText()).toContain("AM7002");
      expect(preflightText()).toContain("The run continues");
    }, 120_000);

    it("is skipped by preflight: false and by AUTOMETA_PREFLIGHT=0", async () => {
      scaffold({});

      await runFeatures({ cwd: dir, preflight: false });
      expect(preflightText()).not.toContain("Preflight");

      process.env.AUTOMETA_PREFLIGHT = "0";
      await runFeatures({ cwd: dir });
      expect(preflightText()).not.toContain("Preflight");

      // Skipped, a broken step file reaches the runner, as it did before the preflight.
      scaffold({ "steps/broken.steps.ts": `throw new Error("the ledger is offline");\n` });
      const result = await runFeatures({ cwd: dir });
      expect(result.exitCode).not.toBe(0);
    }, 180_000);
  });

  describe("with the standalone runtime", () => {
    it("prints an undefined step before any scenario runs, and the run goes on", async () => {
      scaffold({});

      const result = await runFeatures({ cwd: dir, mode: "standalone" });

      expect(result.success).toBe(false);
      expect(result).toMatchObject({ total: 2, passed: 1, failed: 1 });
      expect(preflightText()).toContain("Undefined steps (1)");
      expect(preflightText()).toContain("line 8  Then the refund reaches the customer's card");
      expect(ran()).toHaveLength(2);
      const firstReport = printed.find(([, line]) => line.includes("Preflight:"))?.[0] as number;
      expect(firstReport).toBeLessThanOrEqual(Math.min(...ran()));
    }, 60_000);

    it("fails only a feature on a group the config does not declare (AM2108) and runs the other features (D-63)", async () => {
      scaffold({
        "autometa.config.ts": CONFIG(`, modules: { groups: { api: { root: "groups/api", modules: ["main"] } } }`),
        "features/orders.feature": `@scope(ghost)\n${FEATURE}`,
        "features/basket.feature": "Feature: Basket\n\n  Scenario: A customer has a basket\n    Given a customer has a basket\n",
      });

      const summary = await runFeatures({ cwd: dir, mode: "standalone" });

      expect(summary).toMatchObject({ success: false, total: 2, passed: 1, failed: 1 });
      expect(summary.scenarios.find((scenario) => scenario.status === "failed")?.name).toBe("features/orders.feature");
      expect(ran()).toHaveLength(1);
      expect(preflightText()).toContain("The run continues, and a feature that cannot be placed fails");
    }, 60_000);

    it("stops with the diagnostic a step file throws, under its own code and exit code 3, with and without the preflight (D-137)", async () => {
      scaffold({ "steps/refuses.steps.ts": REFUSES });

      // The preflight meets it first: the headline is the diagnostic's own code and text, with the file and line.
      const stopped = await runFeatures({ cwd: dir, mode: "standalone" }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect(stopped).toBeInstanceOf(PreflightError);
      expect((stopped as PreflightError).exitCode).toBe(3);
      expect((stopped as PreflightError).code).toBe("AM2502");
      expect((stopped as PreflightError).message).toContain("AM2502 error: the mapping refuses this  (steps/refuses.steps.ts:");
      expect((stopped as PreflightError).message).not.toContain("AM1109");
      expect(ran()).toEqual([]);

      // Without the preflight the runtime meets the failure itself, and says the same thing.
      const met = await runFeatures({ cwd: dir, mode: "standalone", preflight: false }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect(met).toMatchObject({ code: "AM2502", exitCode: 3 });
      expect((met as Error).message).toBe("AM2502 error: the mapping refuses this");
      expect((met as Error).message).not.toContain("AM1109");
      expect(ran()).toEqual([]);

      // What the command prints names the file that failed, as StepLoadError did, with the diagnostic's own code and no stack.
      const errors: string[] = [];
      vi.spyOn(console, "error").mockImplementation((text: unknown) => {
        errors.push(String(text));
      });
      reportCommandError(met);
      expect(errors).toEqual([
        "AM2502 error: the mapping refuses this  (steps/refuses.steps.ts)",
        "See https://bendat.github.io/autometa/docs/reference/error-codes#am2502",
      ]);
      process.exitCode = undefined;
    }, 60_000);

    it("keeps the whole preflight report when it stops on a diagnostic a step file throws while it loads (D-137)", async () => {
      // A second file reads an environment variable at load: AM1102, a warning the report lists beside the stop.
      scaffold({
        "steps/refuses.steps.ts": REFUSES,
        "steps/reads-env.steps.ts": "export const base = process.env.PFE2E_LOADING_URL;\n",
      });

      const stopped = await runFeatures({ cwd: dir, mode: "standalone" }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect(stopped).toBeInstanceOf(PreflightError);

      const errors: string[] = [];
      vi.spyOn(console, "error").mockImplementation((text: unknown) => {
        errors.push(String(text));
      });
      reportCommandError(stopped);
      process.exitCode = undefined;

      // What the command prints is the report the preflight formatted, not only the stopping diagnostic.
      const text = errors.join("\n");
      expect(text).toContain("Preflight: 1 error, 1 warning.");
      expect(text).toContain("AM2502 error: the mapping refuses this  (steps/refuses.steps.ts:");
      expect(text).toContain("Warnings (1)");
      expect(text).toContain("AM1102");
      expect(text).toContain("The run did not start (exit code 3).");
      expect(text).toContain("See https://bendat.github.io/autometa/docs/reference/error-codes#am2502");
      expect(text).not.toContain("AM1109");
    }, 60_000);

    it("prints a node whose env would fail before any scenario runs, then fails its scenarios (exit code 1)", async () => {
      scaffold({ "steps/orders.steps.ts": ENV_STEPS, "features/orders.feature": ENV_FEATURE });

      const summary = await runFeatures({ cwd: dir, mode: "standalone" });

      expect(summary).toMatchObject({ success: false, total: 2, passed: 0, failed: 2 });
      const text = preflightText();
      expect(text).toContain("Preflight: 1 node whose env would fail.");
      expect(text).toContain("Env (1)");
      expect(text).toContain("  root  2 scenarios will fail");
      expect(text).toContain('AM2524: The env of "root" could not be resolved for the profile "default":');
      expect(text).toContain("missing: PFE2E_TOKEN");
      expect(text).toContain("The run continues");
      // No step ran: the scenarios failed on the node's env, as they do without a preflight.
      expect(ran()).toEqual([]);
    }, 60_000);

    it("stops under --strict with exit code 4, and prints nothing under preflight: false", async () => {
      scaffold({ "steps/orders.steps.ts": ENV_STEPS, "features/orders.feature": ENV_FEATURE });

      const error = await runFeatures({ cwd: dir, mode: "standalone", strict: true }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect(error).toBeInstanceOf(PreflightError);
      expect((error as PreflightError).exitCode).toBe(4);
      expect((error as PreflightError).message).toContain("Env (1)");
      expect(ran()).toEqual([]);

      const off = await runFeatures({ cwd: dir, mode: "standalone", preflight: false });
      expect(off).toMatchObject({ success: false, failed: 2 });
      expect(preflightText()).not.toContain("Env (");
    }, 60_000);

    it("goes on when a node's guard throws an ordinary error: AM1014, then the scenarios decide the exit; --strict stops with 4", async () => {
      scaffold({ "steps/orders.steps.ts": THROWING_STEPS, "features/orders.feature": ENV_FEATURE });
      process.env.PFE2E_TOKEN = "token-value-123456";

      const summary = await runFeatures({ cwd: dir, mode: "standalone" });

      expect(summary.success).toBe(false);
      expect(summary.total).toBe(2);
      const text = preflightText();
      expect(text).toContain("AM1014");
      expect(text).toContain("the guard exploded");
      expect(text).not.toContain("Env (");
      expect(ran()).toEqual([]);

      const error = await runFeatures({ cwd: dir, mode: "standalone", strict: true }).then(
        () => undefined,
        (caught: unknown) => caught
      );
      expect((error as PreflightError).exitCode).toBe(4);
    }, 60_000);

    it("says nothing when the process gives the key", async () => {
      scaffold({ "steps/orders.steps.ts": ENV_STEPS, "features/orders.feature": ENV_FEATURE });
      process.env.PFE2E_TOKEN = "token-value-123456";

      const summary = await runFeatures({ cwd: dir, mode: "standalone" });

      expect(summary).toMatchObject({ success: true, total: 2, passed: 2 });
      expect(preflightText()).not.toContain("Env (");
    }, 60_000);

    it("runs the step files once more afterwards without a clash: the same project, preflight on and off", async () => {
      scaffold({ "features/orders.feature": FEATURE.replace("    Then the refund reaches the customer's card\n", "") });

      const on = await runFeatures({ cwd: dir, mode: "standalone" });
      const off = await runFeatures({ cwd: dir, mode: "standalone", preflight: false });

      expect(on).toMatchObject({ success: true, total: 2, passed: 2 });
      expect(off).toMatchObject({ success: true, total: 2, passed: 2 });
    }, 60_000);
  });
});
