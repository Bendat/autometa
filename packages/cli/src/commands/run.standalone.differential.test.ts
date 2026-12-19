/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { loadProject, planProject, resolveLoadedProject, writeManifest } from "@autometa/project";
import {
  conformanceProjects,
  judgeRun,
  materializeProject,
  renderParityTable,
  type ConformanceProject,
  type HostRun,
  type ParityCell,
} from "@autometa/project/testing";
import { describe, expect, it } from "vitest";

/**
 * The differential run for the standalone runtime. Every conformance project is driven through the
 * built CLI (`autometa run --standalone`, as a user runs it) two ways:
 *
 * - `no-manifest`: the project model, resolved in the CLI process from the config it already loaded;
 * - `static-manifest`: the project model read from a manifest written without step definitions,
 *   named by `AUTOMETA_MANIFEST`.
 *
 * A manifest that lists every step, with the plan's recorded bindings, is a third way the adapters are
 * driven. The standalone runtime reads one, checks it and runs the bindings (see "failures name their
 * code" and "runs the bindings the manifest records"), so it is not a column here. In the `no-manifest`
 * column the run's own preflight supplies the same model, bindings included.
 *
 * Each mode must meet each project's expectations, and the static manifest must report what `no-manifest`
 * reports, scenario for scenario and trace entry for trace entry. Scenario results come from the run's own
 * Cucumber Messages output (`--format messages`). The parity table is printed so the pull request can
 * quote it.
 *
 * The CLI under test is the built one (`dist/bin.cjs`); run `pnpm --filter @autometa/cli build` after
 * changing it. The scratch folders sit under `packages/cli/.conformance`, below this package's
 * `node_modules`, which holds `@autometa/config` and `@autometa/suite-tree` for the files in them.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
const workDir = join(packageDir, ".conformance", "standalone");

const MODES = ["no-manifest", "static-manifest"] as const;
type Mode = (typeof MODES)[number];

const PACKAGE_JSON = `{ "name": "kit-project", "private": true, "type": "module" }\n`;

interface RunResult extends HostRun {
  readonly output: string;
  readonly exitCode: number;
}

const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    // A nested run must not inherit this run's Vitest identity or any Autometa selection.
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

const execute = (args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ code: number; output: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliBin, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });

interface ExamplesNode {
  readonly name: string;
  readonly tableHeader?: { readonly cells: readonly { readonly value: string }[] };
  readonly tableBody: readonly { readonly id: string; readonly cells: readonly { readonly value: string }[] }[];
}

interface ScenarioNode {
  readonly examples?: readonly ExamplesNode[];
}

interface Message {
  readonly gherkinDocument?: {
    readonly feature?: {
      readonly children: readonly { readonly scenario?: ScenarioNode; readonly rule?: { readonly children: readonly { readonly scenario?: ScenarioNode }[] } }[];
    };
  };
  readonly pickle?: { readonly id: string; readonly uri: string; readonly name: string; readonly astNodeIds?: readonly string[] };
  readonly testCase?: { readonly id: string; readonly pickleId: string };
  readonly testCaseStarted?: { readonly id: string; readonly testCaseId: string };
  readonly testCaseFinished?: { readonly testCaseStartedId: string; readonly willBeRetried: boolean };
  readonly testStepFinished?: { readonly testCaseStartedId: string; readonly testStepResult: { readonly status: string } };
  readonly testRunHookStarted?: { readonly id: string };
  readonly attachment?: { readonly mediaType: string; readonly body: string; readonly testRunHookStartedId?: string; readonly testCaseStartedId?: string };
  readonly testRunHookFinished?: { readonly testRunHookStartedId: string; readonly result: { readonly status: string } };
}

/**
 * What the other hosts add to the title of an outline's example (`[Example 1 · row=one]`): the position of its row
 * in its Examples, the Examples' name when it has one, and the row's values. A pickle's name is the outline's alone.
 */
const exampleSuffix = (documents: readonly NonNullable<Message["gherkinDocument"]>[], rowId: string | undefined): string => {
  for (const document of documents) {
    const scenarios = (document.feature?.children ?? []).flatMap((child) => [
      ...(child.scenario ? [child.scenario] : []),
      ...(child.rule?.children ?? []).flatMap((inner) => (inner.scenario ? [inner.scenario] : [])),
    ]);
    for (const scenario of scenarios) {
      for (const examples of scenario.examples ?? []) {
        const index = examples.tableBody.findIndex((row) => row.id === rowId);
        if (index >= 0) {
          const headers = examples.tableHeader?.cells.map((cell) => cell.value) ?? [];
          const values = headers.map((header, at) => `${header}=${examples.tableBody[index]?.cells[at]?.value ?? ""}`);
          return ` [${[`Example ${index + 1}`, ...(examples.name.trim() ? [examples.name.trim()] : []), ...(values.length > 0 ? [values.join(", ")] : [])].join(" · ")}]`;
        }
      }
    }
  }
  return "";
};

/**
 * One scenario per pickle, from the test cases it has. An attempt that was followed by a retry (`willBeRetried`) does not
 * count; a repeated scenario has one test case for each repetition, and each of them must pass. A test case passed when
 * every step passed, skipped when a step was skipped or pending and none failed (a step that calls `skip(reason)` ends the
 * scenario pending), failed otherwise; the scenario is failed when any test case failed, else skipped when any was.
 */
const scenariosFrom = (ndjson: string): HostRun["scenarios"][number][] => {
  const pickles = new Map<string, { uri: string; name: string; astNodeIds?: readonly string[] }>();
  const documents: NonNullable<Message["gherkinDocument"]>[] = [];
  const pickleOfCase = new Map<string, string>();
  const caseOfStart = new Map<string, string>();
  const failed = new Set<string>();
  const skipped = new Set<string>();
  const started: string[] = [];
  const retried = new Set<string>();
  for (const line of ndjson.split("\n")) {
    if (!line.trim()) continue;
    const message = JSON.parse(line) as Message;
    if (message.pickle) pickles.set(message.pickle.id, message.pickle);
    if (message.gherkinDocument) documents.push(message.gherkinDocument);
    // A scenario with no steps has no step result to say it was skipped: its outcome record does (D-117).
    if (message.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" && message.attachment.testCaseStartedId) {
      if ((JSON.parse(message.attachment.body) as { status?: string }).status === "skipped") {
        skipped.add(message.attachment.testCaseStartedId);
      }
    }
    if (message.testCase) pickleOfCase.set(message.testCase.id, message.testCase.pickleId);
    if (message.testCaseStarted) {
      caseOfStart.set(message.testCaseStarted.id, message.testCaseStarted.testCaseId);
      started.push(message.testCaseStarted.id);
    }
    if (message.testCaseFinished?.willBeRetried) retried.add(message.testCaseFinished.testCaseStartedId);
    if (message.testStepFinished) {
      const { testCaseStartedId, testStepResult } = message.testStepFinished;
      if (testStepResult.status === "SKIPPED" || testStepResult.status === "PENDING") {
        skipped.add(testCaseStartedId);
      } else if (testStepResult.status !== "PASSED") {
        failed.add(testCaseStartedId);
      }
    }
  }
  const statusOf = (id: string): "passed" | "failed" | "skipped" => {
    if (failed.has(id)) {
      return "failed";
    }
    return skipped.has(id) ? "skipped" : "passed";
  };
  const byPickle = new Map<string, string[]>();
  for (const id of started.filter((candidate) => !retried.has(candidate))) {
    const pickleId = pickleOfCase.get(caseOfStart.get(id) as string) as string;
    byPickle.set(pickleId, [...(byPickle.get(pickleId) ?? []), id]);
  }
  const scenarios: HostRun["scenarios"][number][] = [...byPickle].map(([pickleId, ids]) => {
    const pickle = pickles.get(pickleId);
    const suffix = pickle?.astNodeIds && pickle.astNodeIds.length > 1 ? exampleSuffix(documents, pickle.astNodeIds[1]) : "";
    const statuses = ids.map(statusOf);
    const status = statuses.includes("failed") ? "failed" : statuses.includes("skipped") ? "skipped" : "passed";
    return { file: pickle?.uri ?? "?", title: `${pickle?.name ?? "?"}${suffix}`, status } as const;
  });
  return [...scenarios, ...failedFeaturesFrom(ndjson)];
};

/**
 * A feature that fails before it has scenarios (no steps environment for its node, a feature that cannot
 * be placed) has no pickle. The Messages stream reports it as a failed test-run hook with an Autometa
 * `feature-failure` attachment (issue 617), and the host reports it as a failed "scenario" titled by the
 * feature's uri, as the adapters report the file.
 */
const failedFeaturesFrom = (ndjson: string): HostRun["scenarios"][number][] => {
  const messages = ndjson
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as Message);
  const failedHooks = new Set(
    messages.flatMap((message) =>
      message.testRunHookFinished?.result.status === "FAILED" ? [message.testRunHookFinished.testRunHookStartedId] : []
    )
  );
  return messages.flatMap((message) => {
    const attachment = message.attachment;
    if (attachment?.mediaType !== "application/vnd.autometa.feature-failure+json" || !failedHooks.has(attachment.testRunHookStartedId ?? "")) {
      return [];
    }
    const { uri } = JSON.parse(attachment.body) as { uri: string };
    return [{ file: uri, title: uri, status: "failed" as const }];
  });
};

interface Drive {
  /** Write the manifest this way and name it with AUTOMETA_MANIFEST. */
  readonly manifest?: "static" | "definitions" | "missing";
  /** Change the project's files after the manifest is written. */
  readonly afterManifest?: (dir: string) => void;
  readonly directory?: string;
  /** The cache folder, relative to the project: where the bundle and manifests go. The CLI's own default is a mapped folder. */
  readonly cache?: string;
  /** Extra environment for the CLI process. */
  readonly env?: NodeJS.ProcessEnv;
  /** Extra command-line arguments, such as `-g api`. */
  readonly args?: readonly string[];
}

/** Where the command runs: the project's folder, or the folder the project says (`cwd`), which is below it. */
const commandFolder = (project: ConformanceProject, dir: string): string =>
  project.cwd === undefined ? dir : join(dir, ...project.cwd.split("/"));

const directoryFor = (project: ConformanceProject, mode: Mode): string =>
  join(workDir, mode, project.name.replace(/\//gu, "__"));

const driveProject = async (project: ConformanceProject, mode: Mode, drive: Drive = {}): Promise<RunResult> => {
  const dir = drive.directory ?? directoryFor(project, mode);
  rmSync(dir, { recursive: true, force: true });
  materializeProject(project, dir, { "package.json": PACKAGE_JSON });
  mkdirSync(dir, { recursive: true });

  const cacheDir = join(dir, drive.cache ?? ".autometa/cache");
  const traceFile = join(dir, "trace.txt");
  const messagesFile = join(dir, "run.ndjson");
  writeFileSync(traceFile, "");
  const env: NodeJS.ProcessEnv = {
    ...cleanEnv(),
    ...project.env,
    AUTOMETA_KIT_TRACE: traceFile,
    AUTOMETA_CACHE_DIR: cacheDir,
    ...drive.env,
  };

  const manifest = drive.manifest ?? (mode === "static-manifest" ? "static" : undefined);
  if (manifest === "missing") {
    env.AUTOMETA_MANIFEST = join(cacheDir, "manifests", "missing.json");
  } else if (manifest) {
    // A definitions manifest is what `autometa run` writes after its preflight: the features and every step
    // definition, with the plan's recorded bindings.
    const definitions = manifest === "definitions";
    const loaded = await loadProject({ cwd: dir, env: { ...env }, features: definitions, definitions });
    const model = resolveLoadedProject(loaded);
    const bindings = definitions ? planProject(model, { live: loaded.live }).bindings : undefined;
    env.AUTOMETA_MANIFEST = writeManifest(bindings ? { ...model, bindings } : model, { cacheDir, env });
  }
  drive.afterManifest?.(dir);

  const outcome = await execute(["run", "--standalone", "-f", `messages:${messagesFile}`, ...(drive.args ?? [])], commandFolder(project, dir), env);
  const scenarios = existsSync(messagesFile) ? scenariosFrom(readFileSync(messagesFile, "utf8")) : [];
  const trace = readFileSync(traceFile, "utf8").split("\n").filter(Boolean);
  return { scenarios, trace, output: outcome.output, exitCode: outcome.code };
};

const sorted = (hostRun: HostRun): HostRun => ({
  scenarios: [...hostRun.scenarios].sort((a, b) => `${a.file}::${a.title}`.localeCompare(`${b.file}::${b.title}`)),
  trace: [...hostRun.trace].sort(),
});

const passed = (scenarios: HostRun["scenarios"]): string[] =>
  scenarios.filter((scenario) => scenario.status === "passed").map((scenario) => `${scenario.file}::${scenario.title}`).sort();

describe("standalone differential: the manifest agrees with the run that has none", () => {
  const runs = new Map<string, RunResult>();
  const key = (project: ConformanceProject, mode: Mode): string => `${project.name}|${mode}`;

  it(
    "drives every conformance project through every mode",
    async () => {
      expect(existsSync(cliBin), `${cliBin} must exist: build @autometa/cli first`).toBe(true);
      // A few at a time: each run is a Node process.
      const queue = conformanceProjects.flatMap((project) => MODES.map((mode) => ({ project, mode })));
      const workers = Array.from({ length: 4 }, async () => {
        for (let item = queue.shift(); item; item = queue.shift()) {
          runs.set(key(item.project, item.mode), await driveProject(item.project, item.mode));
        }
      });
      await Promise.all(workers);
      expect(runs.size).toBe(conformanceProjects.length * MODES.length);
    },
    300_000
  );

  for (const project of conformanceProjects) {
    describe(project.name, () => {
      for (const mode of MODES) {
        it(`${mode} meets the project's expectations (or is a known failure)`, () => {
          const result = runs.get(key(project, mode));
          expect(result, "the run exists").toBeDefined();
          if (!result) return;
          const cell = judgeRun(project, "standalone", mode, result);
          expect(
            cell.outcome === "pass" || cell.outcome === "known",
            `${cell.outcome}: ${(cell.detail ?? []).join("; ")}\n${result.output}`
          ).toBe(true);
        });
      }

      for (const mode of MODES.filter((candidate) => candidate !== "no-manifest")) {
        const reference: Mode = "no-manifest";
        it(`${mode} reports exactly what ${reference} reports`, () => {
          const wanted = runs.get(key(project, reference));
          const other = runs.get(key(project, mode));
          expect(wanted).toBeDefined();
          expect(other).toBeDefined();
          if (!wanted || !other) return;
          expect(sorted(other)).toEqual(sorted(wanted));
          expect(other.exitCode).toBe(wanted.exitCode);
        });
      }
    });
  }

  it("prints the parity table", () => {
    const cells: ParityCell[] = [];
    for (const project of conformanceProjects) {
      for (const mode of MODES) {
        const result = runs.get(key(project, mode));
        if (result) cells.push(judgeRun(project, "standalone", mode, result));
      }
    }
    const table = renderParityTable(cells);
    // eslint-disable-next-line no-console -- the pull request quotes this table
    console.log(`\n${table}\n`);
    expect(cells.length).toBe(conformanceProjects.length * MODES.length);
  });
});

const scoped = conformanceProjects.find((project) => project.name === "scope/scoped-groups") as ConformanceProject;

describe("standalone and the manifest: failures name their code", () => {
  const rename = (dir: string): void => {
    const file = join(dir, "suite.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace("the service is up", "the service is running"));
  };

  it("an out-of-scope step fails with the plan's AM2103, naming the definition, and an undefined one with AM2101", async () => {
    // The preflight and the run say the same thing about a step defined on a node the feature cannot see.
    const outcome = await driveProject(scoped, "no-manifest", { directory: join(workDir, "out-of-scope") });
    expect(outcome.exitCode).toBe(1);
    expect(outcome.output).toContain(
      'AM2103: "Given an api admin signs in" (groups/shop/crossover.feature:4) is defined, but not where a feature on "shop" can see it:'
    );
    expect(outcome.output).toContain('- Given "an api admin signs in" on "api" (groups/api/api.steps.ts:4)');
    expect(outcome.output).not.toContain("AM2101");
    expect(outcome.output).not.toContain("No step definition matched");
  }, 60_000);

  it("a manifest that lists every step is accepted while it is current", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "definitions"),
      manifest: "definitions",
    });
    expect(outcome.output).not.toContain("AM1010");
    expect(sorted(outcome)).toEqual(sorted(await driveProject(scoped, "no-manifest", { directory: join(workDir, "definitions-plain") })));
  }, 60_000);

  it("an edited step file stops a run that reads a definitions manifest with AM1010, as in the adapters", async () => {
    // The bundle's inline source map gives each step the file it was written in, so the check can
    // tell that the step the manifest lists is no longer the one the file registers.
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "stale"),
      manifest: "definitions",
      afterManifest: rename,
    });
    expect(outcome.output).toContain("AM1010");
    expect(outcome.exitCode).not.toBe(0);
  }, 60_000);

  it("a custom cache folder maps steps to their files, so the AM1010 check still runs", async () => {
    // Call-site capture maps any bundle with an inline source map, not only the CLI's own folders.
    const current = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "custom-cache"),
      cache: "elsewhere",
      manifest: "definitions",
    });
    expect(current.output).not.toContain("AM1010");
    expect(sorted(current)).toEqual(sorted(await driveProject(scoped, "no-manifest", { directory: join(workDir, "custom-cache-plain") })));
  }, 60_000);

  it("an edited step file stops a run with AM1010 in a custom cache folder too", async () => {
    const outcome = await driveProject(scoped, "no-manifest", {
      directory: join(workDir, "custom-cache-stale"),
      cache: "elsewhere",
      manifest: "definitions",
      afterManifest: rename,
    });
    expect(outcome.output).toContain("AM1010");
    expect(outcome.exitCode).not.toBe(0);
  }, 60_000);

  it("the files a manifest lists are the files the run loads, not the config's", async () => {
    // Take the api group's environment out of the manifest's step list: its features lose their steps.
    const dropApi = (dir: string): void => {
      const folder = join(dir, ".autometa", "cache", "manifests");
      // Manifests are in a folder named for the project: `manifests/<project key>/<rev>.json`.
      for (const name of readdirSync(folder).flatMap((key) => readdirSync(join(folder, key)).map((entry) => join(key, entry)))) {
        const file = join(folder, name);
        const model = JSON.parse(readFileSync(file, "utf8")) as { files: { steps: string[] } };
        model.files.steps = model.files.steps.filter((step) => !step.startsWith("groups/api/"));
        writeFileSync(file, JSON.stringify(model));
      }
    };
    const outcome = await driveProject(scoped, "static-manifest", { directory: join(workDir, "listed"), afterManifest: dropApi });
    const config = await driveProject(scoped, "no-manifest", { directory: join(workDir, "listed-config") });
    expect(passed(config.scenarios)).toContain("groups/api/login.feature::a group's own step wins over the root's");
    expect(passed(outcome.scenarios)).not.toContain("groups/api/login.feature::a group's own step wins over the root's");
  }, 60_000);

  it("a static manifest is never stale, whatever changes in the step files", async () => {
    const outcome = await driveProject(scoped, "static-manifest", {
      directory: join(workDir, "static-edit"),
      afterManifest: rename,
    });
    expect(outcome.output).not.toContain("AM1010");
  }, 60_000);

  it("a manifest that does not exist stops the run with AM1011 and exit code 3", async () => {
    const outcome = await driveProject(scoped, "no-manifest", { directory: join(workDir, "missing"), manifest: "missing" });
    expect(outcome.output).toContain("AM1011");
    expect(outcome.exitCode).toBe(3);
    expect(outcome.scenarios).toEqual([]);
  }, 60_000);
});

describe("standalone runs the bindings the manifest records", () => {
  const ties = conformanceProjects.find((project) => project.name === "scope/equal-rank-tie") as ConformanceProject;

  /** Records the second definition of "a tied step" for the line that is bound to the first. */
  const rebind = (dir: string): void => {
    const folder = join(dir, ".autometa", "cache", "manifests");
    for (const name of readdirSync(folder).flatMap((key) => readdirSync(join(folder, key)).map((entry) => join(key, entry)))) {
      const file = join(folder, name);
      const manifest = JSON.parse(readFileSync(file, "utf8")) as {
        steps: Record<string, { expression: { source: string } }>;
        bindings: Record<string, Record<string, { step?: string }>>;
      };
      const [first, second] = Object.entries(manifest.steps)
        .filter(([, step]) => step.expression.source === "a tied step")
        .map(([id]) => id);
      const lines = manifest.bindings["features/ties.feature"] as Record<string, { step?: string }>;
      const line = Object.keys(lines).find((key) => lines[key]?.step === first);
      expect(line).toBeDefined();
      (lines[line as string] as { step?: string }).step = second as string;
      writeFileSync(file, JSON.stringify(manifest));
    }
  };

  it("runs the recorded definition where matching again would have picked another", async () => {
    const matched = await driveProject(ties, "no-manifest", { directory: join(workDir, "ties-matched"), manifest: "definitions" });
    expect(matched.trace).toContain("tie:first");
    expect(matched.trace).not.toContain("tie:second");

    const recorded = await driveProject(ties, "no-manifest", {
      directory: join(workDir, "ties-recorded"),
      manifest: "definitions",
      afterManifest: rebind,
    });
    expect(recorded.trace).toContain("tie:second");
    expect(recorded.trace).not.toContain("tie:first");
    expect(recorded.output).not.toContain("AM101");
  }, 60_000);

  it("matches the steps of a feature the manifest does not list", async () => {
    const outcome = await driveProject(ties, "no-manifest", {
      directory: join(workDir, "ties-new-feature"),
      manifest: "definitions",
      afterManifest: (dir) => {
        writeFileSync(join(dir, "features", "late.feature"), "Feature: Late\n  Scenario: Added later\n    Given a tied step\n");
      },
    });
    expect(outcome.output).not.toContain("AM101");
    expect(outcome.scenarios).toContainEqual({ file: "features/late.feature", title: "Added later", status: "passed" });
  }, 60_000);
});

/** A project built for one behaviour the kit does not cover. `expect` is unused here. */
const extra = (name: string, files: Record<string, string>): ConformanceProject => ({
  name,
  group: "behaviour",
  summary: name,
  files,
  expect: { model: { features: {} }, scenarios: [], trace: [] },
});

const TRACE_TS = `import { appendFileSync } from "node:fs";
export const trace = (label: string): void => {
  const file = process.env.AUTOMETA_KIT_TRACE;
  if (file) appendFileSync(file, label + "\\n");
};
`;

const configFile = (body: string): string =>
  `import { defineConfig } from "@autometa/config";\nexport default defineConfig(${body});\n`;

describe("standalone: behaviour outside the kit", () => {
  // A root, a group `api` with a module and a group `shop` whose step file throws when it is imported.
  const modules = extra("extra/relative-roots", {
    "support/trace.ts": TRACE_TS,
    "autometa.config.ts": configFile(`{
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["suite.ts"] },
    modules: {
      stepScoping: "global",
      relativeRoots: { steps: ["steps"], features: ["features"] },
      groups: { api: { root: "groups/api", modules: ["orders"] }, shop: { root: "groups/shop", modules: ["cart"] } },
    },
  },
}`),
    "suite.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "./support/trace";
export const root = defineSuite({});
export const { Given } = root;
Given("the service is up", () => trace("root"));
`,
    "groups/api/node.ts": `import { root } from "../../suite";
export const api = root.group("api", {});
`,
    "groups/api/orders/node.ts": `import { api } from "../node";
export const orders = api.module("orders", {});
export const { Given } = orders;
`,
    "groups/api/orders/steps/orders.steps.ts": `import { Given } from "../node";
import { trace } from "../../../../support/trace";
Given("an order exists", () => trace("api:order"));
`,
    "groups/shop/cart/steps/cart.steps.ts": `throw new Error("the shop's steps were loaded");\n`,
    "groups/api/orders/features/orders.feature": `Feature: Orders

  Scenario: An order is placed
    Given an order exists
`,
  });

  it("-g narrows the step files the run loads, as it always has", async () => {
    const outcome = await driveProject(modules, "no-manifest", { directory: join(workDir, "extra-g"), args: ["-g", "api"] });
    expect(outcome.output).not.toContain("AM1109");
    expect(passed(outcome.scenarios)).toEqual(["groups/api/orders/features/orders.feature::An order is placed"]);
    expect(outcome.trace).toEqual(["api:order"]);
  }, 60_000);

  it("without -g it loads every module's steps, so the shop's file stops the run with AM1109", async () => {
    const outcome = await driveProject(modules, "no-manifest", { directory: join(workDir, "extra-all") });
    expect(outcome.output).toContain("AM1109");
    expect(outcome.exitCode).toBe(3);
  }, 60_000);

  const unreachable = extra("extra/unreachable-step-file", {
    "support/trace.ts": TRACE_TS,
    "autometa.config.ts": configFile(`{
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps", "groups/**/steps/*.ts"] },
    modules: { stepScoping: "scoped", groups: { api: { root: "groups/api", modules: ["orders"] } } },
  },
}`),
    "steps/root.steps.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "../support/trace";
export const root = defineSuite({});
export const { Given } = root;
Given("the service is up", () => trace("root"));
`,
    "groups/api/steps/api.steps.ts": `throw new Error("a step file no feature can see was imported");\n`,
    "features/service.feature": `Feature: Service

  Scenario: The service is up
    Given the service is up
`,
  });

  it("a step file no feature can see is never imported", async () => {
    const current = await driveProject(unreachable, "no-manifest", { directory: join(workDir, "extra-unreachable") });
    // The run never imports the file. The preflight does, to report it, as a warning: no selected
    // feature can see it, so it does not stop the run.
    expect(current.output).not.toContain("AM1109 error");
    expect(current.output).toContain("No selected feature can see this file");
    expect(current.exitCode).toBe(0);
    expect(passed(current.scenarios)).toEqual(["features/service.feature::The service is up"]);
  }, 60_000);

  const sharedNode = extra("extra/group-without-node", {
    "support/trace.ts": TRACE_TS,
    "autometa.config.ts": configFile(`{
  default: {
    runner: "vitest",
    roots: { features: ["groups"], steps: ["steps", "groups/**/steps/*.ts"] },
    modules: { stepScoping: "global", groups: { api: { root: "groups/api", modules: ["orders"] } } },
  },
}`),
    "steps/root.steps.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "../support/trace";
export const root = defineSuite({});
export const { Given } = root;
Given("the service is up", () => trace("root"));
`,
    "groups/api/steps/api.steps.ts": `import { Given } from "../../../steps/root.steps";
import { trace } from "../../../support/trace";
Given("an api step", () => trace("api"));
`,
    "groups/api/api.feature": `Feature: Api

  Scenario: A group the tree gives no node
    Given the service is up
    And an api step
`,
  });

  it("a feature on a group the tree gives no node runs on the nearest node and warns with AM2532 (AM2112 is retired)", async () => {
    const current = await driveProject(sharedNode, "no-manifest", { directory: join(workDir, "extra-shared") });
    expect(passed(current.scenarios)).toEqual(["groups/api/api.feature::A group the tree gives no node"]);
    expect(current.trace.sort()).toEqual(["api", "root"]);
    expect(current.output).toContain("AM2532");
    expect(current.output).not.toContain("AM2112");
    expect(current.exitCode).toBe(0);
  }, 60_000);

  const noSteps = extra("extra/no-step-files", {
    "autometa.config.ts": configFile(`{ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } }`),
    "features/draft.feature": `Feature: Draft

  Scenario: A feature written before its steps
    Given nothing is defined yet
`,
  });

  it("a project with features and no step files reports undefined steps", async () => {
    const current = await driveProject(noSteps, "no-manifest", { directory: join(workDir, "extra-nosteps") });
    expect(current.scenarios).toEqual([{ file: "features/draft.feature", title: "A feature written before its steps", status: "failed" }]);
    expect(current.output).toContain("AM2101: No step definition matched:");
    expect(current.output).not.toContain("AM2103");
    expect(current.exitCode).toBe(1);
  }, 60_000);
});

describe("standalone: a stale keyword in the recorded bindings", () => {
  // One sentence is both a Given and a Then. The manifest binds the last line to the Given, as it would if
  // that line had been a Given when the manifest was written.
  const keywords = extra("extra/stale-keyword", {
    "support/trace.ts": TRACE_TS,
    "autometa.config.ts": configFile(`{ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } }`),
    "steps/refunds.steps.ts": `import { defineSuite } from "@autometa/suite-tree";
import { trace } from "../support/trace";
export const root = defineSuite({});
export const { Given, Then } = root;
Given("the refund is on the account", () => trace("given"));
Then("the refund is on the account", () => trace("then"));
`,
    "features/refunds.feature": `Feature: Refunds
  Scenario: A refund is checked
    Then the refund is on the account
`,
  });
  const toGiven = (dir: string): void => {
    const folder = join(dir, ".autometa", "cache", "manifests");
    for (const name of readdirSync(folder).flatMap((key) => readdirSync(join(folder, key)).map((entry) => join(key, entry)))) {
      const file = join(folder, name);
      const manifest = JSON.parse(readFileSync(file, "utf8")) as {
        steps: Record<string, { keyword: string }>;
        bindings: Record<string, Record<string, { step?: string }>>;
      };
      const given = Object.entries(manifest.steps).find(([, step]) => step.keyword === "Given")?.[0];
      for (const line of Object.values(manifest.bindings["features/refunds.feature"] ?? {})) {
        line.step = given as string;
      }
      writeFileSync(file, JSON.stringify(manifest));
    }
  };

  it("runs the Then the manifest records when it is still a Then", async () => {
    const outcome = await driveProject(keywords, "no-manifest", { directory: join(workDir, "keyword-current"), manifest: "definitions" });
    expect(outcome.trace).toEqual(["then"]);
    expect(outcome.exitCode).toBe(0);
  }, 60_000);

  it("fails the scenario with AM1018, runs neither definition and exits 1, an ordinary test failure", async () => {
    const outcome = await driveProject(keywords, "no-manifest", {
      directory: join(workDir, "keyword-stale"),
      manifest: "definitions",
      afterManifest: toGiven,
    });
    expect(outcome.output).toContain("AM1018");
    expect(outcome.output).toMatch(/is a Given step, but the step is now written with Then/u);
    expect(outcome.trace).toEqual([]);
    expect(outcome.scenarios).toEqual([{ file: "features/refunds.feature", title: "A refund is checked", status: "failed" }]);
    expect(outcome.exitCode).toBe(1);
  }, 60_000);
});

describe("standalone: other run options", () => {
  // What a dry run reports, without what differs from run to run: times, the project's folder (the
  // two runs use different ones), and the stack frames under an unresolved step. Features, scenarios
  // with their marks, the steps each failure lists with the file and line that registered them, and
  // the summary counts are compared.
  const report = (output: string): string[] =>
    output
      .replace(/[^\s(]*[\\/]dry-new[\\/]/gu, "<project>/")
      .split("\n")
      .map((line) => stripVTControlCharacters(line).trim())
      .filter((line) => /^(Feature:|[✓✗◌-] )/u.test(line) || line.startsWith("Environment:"))
      .map((line) =>
        line
          .replace(/ \([\d.]+ ms\)/u, "")
          .replace(/ \| Duration: \d+ ms/u, "")
          .replace(/ \([^()]*__modules__\.cjs:\d+\)/u, "")
      );

  it("--dry-run resolves the steps, fails what does not resolve and runs no handler", async () => {
    const current = await driveProject(scoped, "no-manifest", { directory: join(workDir, "dry-new"), args: ["--dry-run"] });
    const lines = report(current.output);
    expect(lines.some((line) => line.startsWith("Feature:"))).toBe(true);
    expect(lines.some((line) => line.startsWith("✗ Scenario:"))).toBe(true);
    // A dry run runs no handler.
    expect(current.trace).toEqual([]);
  }, 60_000);

  it("--tags still selects scenarios", async () => {
    const tagged = extra("extra/tags", {
      "autometa.config.ts": configFile(`{ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } }`),
      "steps/root.steps.ts": `import { defineSuite } from "@autometa/suite-tree";
export const root = defineSuite({});
export const { Given } = root;
Given("a step runs", () => {});
`,
      "features/tagged.feature": `Feature: Tagged

  @keep
  Scenario: kept
    Given a step runs

  @drop
  Scenario: dropped
    Given a step runs
`,
    });
    const outcome = await driveProject(tagged, "no-manifest", { directory: join(workDir, "tags"), args: ["--tags", "@keep"] });
    expect(passed(outcome.scenarios)).toEqual(["features/tagged.feature::kept"]);
  }, 60_000);
});
