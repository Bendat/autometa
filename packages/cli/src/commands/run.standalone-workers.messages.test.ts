/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-workers-messages");

const environmentKeys = ["AUTOMETA_MANIFEST", "AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_DRY_RUN", "AUTOMETA_PREFLIGHT", "AUTOMETA_WORKERS", "WORKERS_TRACE"];

// How a killed worker is described: see run.standalone-workers.test.ts.
const KILLED = process.platform === "win32" ? "exit code \\d+" : "signal SIGKILL";

interface Reference {
  readonly uri?: string;
}
interface Envelope {
  readonly meta?: unknown;
  readonly source?: { readonly uri: string };
  readonly gherkinDocument?: { readonly uri: string };
  readonly pickle?: { readonly id: string; readonly uri: string; readonly name: string; readonly steps: readonly { readonly id: string; readonly text: string }[] };
  readonly stepDefinition?: { readonly id: string; readonly pattern: { readonly source: string }; readonly sourceReference: Reference };
  readonly hook?: { readonly id: string; readonly name?: string; readonly type: string };
  readonly testRunStarted?: { readonly id: string };
  readonly testCase?: {
    readonly id: string;
    readonly pickleId: string;
    readonly testRunStartedId?: string;
    readonly testSteps: readonly { readonly id: string; readonly pickleStepId?: string; readonly hookId?: string; readonly stepDefinitionIds?: readonly string[] }[];
  };
  readonly testCaseStarted?: { readonly id: string; readonly testCaseId: string; readonly attempt: number; readonly workerId?: string };
  readonly testStepStarted?: { readonly testCaseStartedId: string; readonly testStepId: string };
  readonly testStepFinished?: { readonly testCaseStartedId: string; readonly testStepId: string; readonly testStepResult: { readonly status: string; readonly message?: string } };
  readonly testCaseFinished?: { readonly testCaseStartedId: string; readonly willBeRetried?: boolean };
  readonly attachment?: { readonly mediaType: string; readonly body: string };
  readonly testRunHookStarted?: { readonly id: string; readonly hookId: string; readonly testRunStartedId: string; readonly workerId?: string };
  readonly testRunHookFinished?: { readonly testRunHookStartedId: string; readonly result: { readonly status: string } };
  readonly testRunFinished?: { readonly success: boolean; readonly message?: string; readonly testRunStartedId?: string };
}

const kindOf = (envelope: Envelope): string => Object.keys(envelope)[0] ?? "empty";

/** Every id a message points at is written by an earlier message; a started test case finishes; the run finishes once, last. */
const problemsIn = (envelopes: readonly Envelope[]): string[] => {
  const problems: string[] = [];
  const known = new Map<string, Set<string>>();
  const add = (kind: string, id: string | undefined): void => {
    const ids = known.get(kind) ?? new Set<string>();
    if (id !== undefined && ids.has(id)) {
      problems.push(`${kind} ${id} is written twice`);
    }
    if (id !== undefined) {
      ids.add(id);
    }
    known.set(kind, ids);
  };
  const need = (kind: string, id: string | undefined, by: string): void => {
    if (id !== undefined && !(known.get(kind)?.has(id) ?? false)) {
      problems.push(`${by}: ${kind} ${id} is not written before it is used`);
    }
  };
  const started = new Set<string>();
  const finished = new Set<string>();
  let runFinished = 0;
  for (const envelope of envelopes) {
    if (runFinished > 0) {
      problems.push(`${kindOf(envelope)} is written after testRunFinished`);
    }
    if (envelope.pickle) {
      add("pickle", envelope.pickle.id);
      envelope.pickle.steps.forEach((step) => add("pickleStep", step.id));
    }
    if (envelope.stepDefinition) add("stepDefinition", envelope.stepDefinition.id);
    if (envelope.hook) add("hook", envelope.hook.id);
    if (envelope.testRunStarted) add("testRunStarted", envelope.testRunStarted.id);
    if (envelope.testCase) {
      add("testCase", envelope.testCase.id);
      need("pickle", envelope.testCase.pickleId, "testCase");
      need("testRunStarted", envelope.testCase.testRunStartedId, "testCase");
      for (const step of envelope.testCase.testSteps) {
        add("testStep", step.id);
        need("pickleStep", step.pickleStepId, "test step");
        need("hook", step.hookId, "test step");
        (step.stepDefinitionIds ?? []).forEach((id) => need("stepDefinition", id, "test step"));
      }
    }
    if (envelope.testCaseStarted) {
      add("testCaseStarted", envelope.testCaseStarted.id);
      need("testCase", envelope.testCaseStarted.testCaseId, "testCaseStarted");
      started.add(envelope.testCaseStarted.id);
    }
    if (envelope.testStepStarted) {
      need("testCaseStarted", envelope.testStepStarted.testCaseStartedId, "testStepStarted");
      need("testStep", envelope.testStepStarted.testStepId, "testStepStarted");
    }
    if (envelope.testStepFinished) {
      need("testCaseStarted", envelope.testStepFinished.testCaseStartedId, "testStepFinished");
      need("testStep", envelope.testStepFinished.testStepId, "testStepFinished");
    }
    if (envelope.testCaseFinished) {
      need("testCaseStarted", envelope.testCaseFinished.testCaseStartedId, "testCaseFinished");
      finished.add(envelope.testCaseFinished.testCaseStartedId);
    }
    if (envelope.testRunHookStarted) {
      add("testRunHookStarted", envelope.testRunHookStarted.id);
      need("hook", envelope.testRunHookStarted.hookId, "testRunHookStarted");
      need("testRunStarted", envelope.testRunHookStarted.testRunStartedId, "testRunHookStarted");
    }
    if (envelope.testRunHookFinished) need("testRunHookStarted", envelope.testRunHookFinished.testRunHookStartedId, "testRunHookFinished");
    if (envelope.testRunFinished) {
      runFinished += 1;
      need("testRunStarted", envelope.testRunFinished.testRunStartedId, "testRunFinished");
    }
  }
  for (const id of started) {
    if (!finished.has(id)) problems.push(`testCaseStarted ${id} never finishes`);
  }
  if (runFinished !== 1) problems.push(`testRunFinished is written ${runFinished} times`);
  return problems;
};

/** What each test case ran and how each step ended, by file and name: the part of a stream that is not ids, workers or order. */
const casesOf = (envelopes: readonly Envelope[]): { readonly uri: string; readonly name: string; readonly attempt: number; readonly steps: readonly string[]; readonly worker?: string }[] => {
  const pickles = new Map<string, { uri: string; name: string; steps: Map<string, string> }>();
  const hooks = new Map<string, string>();
  const cases = new Map<string, { pickleId: string; steps: Map<string, string> }>();
  const runs = new Map<string, { testCaseId: string; attempt: number; worker?: string; results: string[] }>();
  for (const envelope of envelopes) {
    if (envelope.pickle) {
      pickles.set(envelope.pickle.id, { uri: envelope.pickle.uri, name: envelope.pickle.name, steps: new Map(envelope.pickle.steps.map((step) => [step.id, step.text])) });
    }
    if (envelope.hook) hooks.set(envelope.hook.id, envelope.hook.name ?? envelope.hook.type);
    if (envelope.testCase) {
      const { testCase } = envelope;
      cases.set(testCase.id, {
        pickleId: testCase.pickleId,
        steps: new Map(
          testCase.testSteps.map((step) => [step.id, step.hookId !== undefined ? `hook ${hooks.get(step.hookId) ?? "?"}` : `step ${pickles.get(testCase.pickleId)?.steps.get(step.pickleStepId ?? "") ?? "?"}`])
        ),
      });
    }
    if (envelope.testCaseStarted) {
      const { id, testCaseId, attempt, workerId } = envelope.testCaseStarted;
      runs.set(id, { testCaseId, attempt, results: [], ...(workerId !== undefined ? { worker: workerId } : {}) });
    }
    if (envelope.testStepFinished) {
      const { testCaseStartedId, testStepId, testStepResult } = envelope.testStepFinished;
      const run = runs.get(testCaseStartedId);
      run?.results.push(`${cases.get(run.testCaseId)?.steps.get(testStepId) ?? "?"}: ${testStepResult.status}`);
    }
  }
  return [...runs.values()]
    .map((run) => {
      const pickle = pickles.get(cases.get(run.testCaseId)?.pickleId ?? "");
      return { uri: pickle?.uri ?? "?", name: pickle?.name ?? "?", attempt: run.attempt, steps: run.results, ...(run.worker !== undefined ? { worker: run.worker } : {}) };
    })
    .sort((a, b) => `${a.uri}|${a.name}|${a.attempt}`.localeCompare(`${b.uri}|${b.name}|${b.attempt}`));
};

/**
 * `--format messages` with workers (D-149): the main process writes the head and the end of the stream, each worker maps its
 * own scenarios and sends each one as a batch. Driven in this process, as the workers' own spec is: it forks the built
 * worker entry (`dist/worker.cjs`), so `@autometa/cli` has to be built first.
 */
describe("--format messages with workers", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let warned: string[] = [];

  beforeAll(() => {
    expect(existsSync(join(packageDir, "dist", "worker.cjs")), "build @autometa/cli first: dist/worker.cjs is the worker entry").toBe(true);
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of [...environmentKeys, "AUTOMETA_CACHE_DIR"]) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env.WORKERS_TRACE = join(dir, "trace.txt");
    warned = [];
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
      warned.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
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

  const scaffold = (files: Record<string, string>, test = ""): void => {
    const all: Record<string, string> = {
      "package.json": `{ "name": "workers-messages-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({ default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }${test} } });
`,
      "src/suite.ts": `import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
const { Given, AfterAll } = root;

Given("a step that passes", () => undefined);
Given("an order of {int} drinks", (count: number) => {
  if (count > 3) {
    throw new Error("too many drinks");
  }
});
Given("a step that fails", () => {
  throw new Error("the apples ran out");
});
Given("a step that kills its process", () => {
  process.kill(process.pid, "SIGKILL");
});
let attempts = 0;
let repetitions = 0;
Given("a step that passes once and then kills its process", () => {
  repetitions += 1;
  if (repetitions > 1) {
    process.kill(process.pid, "SIGKILL");
  }
});
Given("a step that fails once and then kills its process", () => {
  attempts += 1;
  if (attempts === 1) {
    throw new Error("the till did not answer");
  }
  process.kill(process.pid, "SIGKILL");
});
Given("a step that meets the other worker", async () => {
  // Each of the first two files holds its worker until both workers have a scenario running, so each is handed one. A serial
  // run has one process to wait for, so it does not wait.
  if (process.env.WORKERS_MEET !== "1") {
    return;
  }
  const busy = (process.env.WORKERS_TRACE as string) + ".busy";
  appendFileSync(busy, process.pid + "\\n");
  const seen = (): number => new Set(readFileSync(busy, "utf8").split("\\n").filter(Boolean)).size;
  for (let waited = 0; waited < 600 && seen() < 2; waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
});
root.BeforeFeature({ name: "open the shop" }, () => undefined);
if (process.env.WORKERS_CLOSING === "1") {
  AfterAll({ name: "close the shop" }, () => undefined);
}
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    writeFileSync(join(dir, ".keep"), "");
  };

  const feature = (name: string, scenarios: readonly (readonly [string, string])[]): string =>
    `Feature: ${name}\n\n${scenarios.map(([title, step]) => `  Scenario: ${title}\n    Given ${step}\n    And a step that passes\n`).join("\n")}`;

  const OUTLINE = `Feature: Drinks

  Scenario Outline: A round of drinks
    Given an order of <count> drinks
    And a step that passes

    Examples:
      | count |
      | 1     |
      | 5     |
`;

  const cafe = (): Record<string, string> => ({
    "src/features/a-orders.feature": feature("Orders", [
      ["A flat white is ordered", "a step that meets the other worker"],
      ["An order needs a drink", "a step that passes"],
    ]),
    "src/features/b-bills.feature": feature("Bills", [
      ["A bill adds up", "a step that meets the other worker"],
      ["A bill is refused", "a step that fails"],
    ]),
    "src/features/c-tabs.feature": feature("Tabs", [["A tab is closed", "a step that passes"]]),
    "src/features/d-drinks.feature": OUTLINE,
    "src/features/e-till.feature": feature("Till", [["The till opens", "a step that passes"]]),
  });

  const stream = async (workers: number | undefined, name: string): Promise<Envelope[]> => {
    const file = join(dir, "reports", `${name}.ndjson`);
    if ((workers ?? 1) > 1) {
      process.env.WORKERS_MEET = "1";
    }
    try {
      await runFeatures({ cwd: dir, mode: "standalone", ...(workers !== undefined ? { workers } : {}), formats: [`messages:${file}`] });
    } finally {
      delete process.env.WORKERS_MEET;
    }
    return readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);
  };

  it("writes a well formed stream with workers: the head once, every scenario, one testRunFinished last", async () => {
    scaffold(cafe());
    const envelopes = await stream(2, "workers");
    expect(problemsIn(envelopes)).toEqual([]);
    expect(kindOf(envelopes[0] as Envelope)).toBe("meta");
    expect(envelopes.filter((envelope) => envelope.testRunStarted)).toHaveLength(1);
    expect(kindOf(envelopes.at(-1) as Envelope)).toBe("testRunFinished");
    expect(envelopes.at(-1)?.testRunFinished?.success).toBe(false);
    // Every feature's source and pickles are in the head, before testRunStarted: the main process wrote them once.
    const head = envelopes.slice(0, envelopes.findIndex((envelope) => envelope.testRunStarted)).map(kindOf);
    expect(head.filter((kind) => kind === "source")).toHaveLength(5);
    expect(head.filter((kind) => kind === "pickle")).toHaveLength(8);
    expect(envelopes.filter((envelope) => envelope.pickle)).toHaveLength(8);
  }, 120_000);

  it("is the serial stream but for ids, worker ids and order", async () => {
    scaffold(cafe());
    const serial = await stream(1, "serial");
    const parallel = await stream(2, "workers");

    const kinds = (envelopes: readonly Envelope[]): Record<string, number> =>
      envelopes.reduce<Record<string, number>>((counts, envelope) => ({ ...counts, [kindOf(envelope)]: (counts[kindOf(envelope)] ?? 0) + 1 }), {});
    expect(kinds(parallel)).toEqual(kinds(serial));
    expect(casesOf(parallel).map(({ worker: _worker, ...rest }) => rest)).toEqual(casesOf(serial).map(({ worker: _worker, ...rest }) => rest));
    // The head is the same text: sources, definitions and hooks, in the same order.
    const headOf = (envelopes: readonly Envelope[]): unknown[] =>
      envelopes
        .slice(0, envelopes.findIndex((envelope) => envelope.testRunStarted))
        .map((envelope) => envelope.source ?? envelope.stepDefinition?.pattern ?? envelope.hook?.name ?? envelope.pickle?.name ?? kindOf(envelope));
    expect(headOf(parallel)).toEqual(headOf(serial));
    expect(serial.at(-1)?.testRunFinished?.success).toBe(parallel.at(-1)?.testRunFinished?.success);
    // A serial run has no worker; the main process of a run with workers runs no scenario of its own.
    expect(casesOf(serial).every((entry) => entry.worker === undefined)).toBe(true);
  }, 120_000);

  it("names the worker that ran each test case, and every worker that was started ran some", async () => {
    scaffold(cafe());
    const envelopes = await stream(2, "workers");
    const workers = casesOf(envelopes).map((entry) => entry.worker);
    expect(workers.every((worker) => worker === "1" || worker === "2")).toBe(true);
    expect(new Set(workers)).toEqual(new Set(["1", "2"]));
    // A file is never split: the scenarios of one file ran in one worker.
    const byFile = new Map<string, Set<string | undefined>>();
    for (const entry of casesOf(envelopes)) {
      byFile.set(entry.uri, (byFile.get(entry.uri) ?? new Set()).add(entry.worker));
    }
    for (const [file, ran] of byFile) {
      expect(ran.size, file).toBe(1);
    }
  }, 120_000);

  it("keeps a failure's message and the steps that did not run, as a serial run writes them", async () => {
    scaffold(cafe());
    const envelopes = await stream(3, "workers");
    const failed = casesOf(envelopes).find((entry) => entry.name === "A bill is refused");
    // The step that failed, the step after it that did not run, and the hook that cleans up after every scenario.
    expect(failed?.steps).toEqual(["step a step that fails: FAILED", "step a step that passes: SKIPPED", "hook Autometa: scenario cleanups: PASSED"]);
    const result = envelopes.flatMap((envelope) => (envelope.testStepFinished?.testStepResult.status === "FAILED" ? [envelope.testStepFinished.testStepResult] : []));
    expect(result.map((entry) => entry.message?.split("\n")[0])).toEqual(expect.arrayContaining(["Error: the apples ran out", "Error: too many drinks"]));
  }, 120_000);

  it("writes a run hook as the worker that ran it, with the hook defined once", async () => {
    process.env.WORKERS_CLOSING = "1";
    try {
      scaffold(cafe());
      const serial = await stream(1, "serial");
      const envelopes = await stream(2, "workers");
      expect(problemsIn(envelopes)).toEqual([]);
      const idsOf = (written: readonly Envelope[]): string[] => written.flatMap((envelope) => (envelope.hook?.name === "close the shop" ? [envelope.hook.id] : []));
      // Two workers each reached the hook, and the stream defines it once.
      expect(idsOf(envelopes)).toHaveLength(1);
      const startedBy = (written: readonly Envelope[]): (string | undefined)[] =>
        written.flatMap((envelope) => (envelope.testRunHookStarted?.hookId === idsOf(written)[0] ? [envelope.testRunHookStarted.workerId] : []));
      expect(new Set(startedBy(envelopes))).toEqual(new Set(["1", "2"]));
      expect(startedBy(envelopes)).toHaveLength(startedBy(serial).length);
      expect(startedBy(serial).every((worker) => worker === undefined)).toBe(true);
      // Every run hook that started finished, as the serial stream's did.
      const unfinished = (written: readonly Envelope[]): number =>
        written.filter((envelope) => envelope.testRunHookStarted).length - written.filter((envelope) => envelope.testRunHookFinished).length;
      expect(unfinished(envelopes)).toBe(unfinished(serial));
    } finally {
      delete process.env.WORKERS_CLOSING;
    }
  }, 120_000);

  it("writes what a dead worker lost: the scenario it was running failed, the rest of its file skipped, as the terminal says", async () => {
    scaffold({
      "src/features/a-first.feature": feature("First", [
        ["A scenario that passes", "a step that passes"],
        ["A scenario that is killed", "a step that kills its process"],
        ["A scenario that never runs", "a step that passes"],
      ]),
      "src/features/b-second.feature": feature("Second", [["The other file", "a step that passes"]]),
    });
    const file = join(dir, "reports", "dead.ndjson");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2, formats: [`messages:${file}`] });
    const envelopes = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);

    // Every id a message points at resolves, as a reader such as @cucumber/query needs.
    expect(problemsIn(envelopes)).toEqual([]);
    const end = envelopes.at(-1)?.testRunFinished;
    expect(end?.success).toBe(false);
    expect(end?.message).toMatch(new RegExp(`AM3501: Worker \\d ended while this scenario was running \\(${KILLED}\\)`, "u"));

    // What the stream says of each scenario is what the terminal says: a step that failed or a failing hook is failed, steps
    // that did not run are skipped.
    const statusOf = (steps: readonly string[]): string => (steps.some((step) => step.endsWith(": FAILED")) ? "failed" : steps.every((step) => step.endsWith(": SKIPPED")) ? "skipped" : "passed");
    const inStream = Object.fromEntries(casesOf(envelopes).map((entry) => [entry.name, statusOf(entry.steps)]));
    const inTerminal = Object.fromEntries(summary.scenarios.map((scenario) => [scenario.name, scenario.status]));
    expect(inTerminal).toMatchObject({ "A scenario that passes": "passed", "A scenario that is killed": "failed", "A scenario that never runs": "skipped", "The other file": "passed" });
    expect(inStream).toEqual(inTerminal);

    // The failed one carries the worker's failure, and the skipped one says why it was.
    const killed = envelopes.flatMap((envelope) => (envelope.testStepFinished?.testStepResult.status === "FAILED" ? [envelope.testStepFinished.testStepResult] : []));
    expect(killed).toHaveLength(1);
    expect(killed[0]?.message).toMatch(new RegExp(`AM3501: Worker \\d ended while this scenario was running \\(${KILLED}\\)`, "u"));
    const dead = casesOf(envelopes).find((entry) => entry.name === "A scenario that is killed")?.worker;
    expect(dead).toMatch(/^\d$/u);
    expect(casesOf(envelopes).filter((entry) => entry.uri.endsWith("a-first.feature")).every((entry) => entry.worker === dead)).toBe(true);
    const reasons = envelopes.flatMap((envelope) => (envelope.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" ? [(JSON.parse(envelope.attachment.body) as { reason?: string }).reason] : []));
    expect(reasons).toEqual(["worker-ended"]);
  }, 120_000);

  it("writes a scenario that died during its retry as its second attempt, and the rest of its file as skipped", async () => {
    scaffold(
      {
        "src/features/a-first.feature": feature("First", [
          ["A scenario that passes", "a step that passes"],
          ["A scenario that is retried and killed", "a step that fails once and then kills its process"],
          ["A scenario that never runs", "a step that passes"],
        ]),
        "src/features/b-second.feature": feature("Second", [["The other file", "a step that passes"]]),
      },
      ", test: { retries: 1, timeout: 10_000 }"
    );
    const file = join(dir, "reports", "retry-dead.ndjson");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2, formats: [`messages:${file}`] });
    const envelopes = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);

    expect(problemsIn(envelopes)).toEqual([]);
    const statusOf = (steps: readonly string[]): string => (steps.some((step) => step.endsWith(": FAILED")) ? "failed" : steps.every((step) => step.endsWith(": SKIPPED")) ? "skipped" : "passed");
    const cases = casesOf(envelopes);
    const inTerminal = Object.fromEntries(summary.scenarios.map((scenario) => [scenario.name, scenario.status]));
    expect(inTerminal).toMatchObject({
      "A scenario that passes": "passed",
      "A scenario that is retried and killed": "failed",
      "A scenario that never runs": "skipped",
      "The other file": "passed",
    });
    // The scenario's last attempt says what the terminal says of it, and every other scenario has the one attempt it had.
    const last = Object.fromEntries(cases.map((entry) => [entry.name, statusOf(entry.steps)]));
    expect(last).toEqual(inTerminal);
    const retried = cases.filter((entry) => entry.name === "A scenario that is retried and killed");
    expect(retried.map((entry) => [entry.attempt, statusOf(entry.steps)])).toEqual([
      [0, "failed"],
      [1, "failed"],
    ]);
    expect(retried[0]?.steps).toContain("step a step that fails once and then kills its process: FAILED");
    // The first attempt is the one that will be retried; the second is the worker's end.
    const finishes = envelopes.flatMap((envelope) => (envelope.testCaseFinished ? [envelope.testCaseFinished] : []));
    const startedAttempts = new Map(envelopes.flatMap((envelope) => (envelope.testCaseStarted ? [[envelope.testCaseStarted.id, envelope.testCaseStarted.attempt] as const] : [])));
    const retriedFinishes = finishes.filter((finish) => finish.willBeRetried === true).map((finish) => startedAttempts.get(finish.testCaseStartedId));
    expect(retriedFinishes).toEqual([0]);
    const killed = envelopes.flatMap((envelope) => (envelope.testStepFinished?.testStepResult.message?.includes("AM3501") ? [envelope.testStepFinished] : []));
    expect(killed).toHaveLength(1);
    expect(startedAttempts.get(killed[0]?.testCaseStartedId ?? "")).toBe(1);
    // Every scenario of the file ran in the worker that died, and the scenario that never ran took the pickle after the retried one.
    const dead = retried[0]?.worker;
    expect(cases.filter((entry) => entry.uri.endsWith("a-first.feature")).every((entry) => entry.worker === dead)).toBe(true);
    expect(envelopes.filter((envelope) => envelope.testCase && envelope.testCase.pickleId === envelopes.find((e) => e.pickle?.name === "A scenario that never runs")?.pickle?.id)).toHaveLength(1);
  }, 120_000);

  it("writes a scenario that died during its second repetition for its own pickle, and the rest of its file as skipped", async () => {
    scaffold(
      {
        "src/features/a-first.feature": feature("First", [
          ["A scenario that passes", "a step that passes"],
          ["A scenario that is repeated and killed", "a step that passes once and then kills its process"],
          ["A scenario that never runs", "a step that passes"],
        ]),
        "src/features/b-second.feature": feature("Second", [["The other file", "a step that passes"]]),
      },
      ", test: { repeat: 2, timeout: 10_000 }"
    );
    const file = join(dir, "reports", "repeat-dead.ndjson");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 2, formats: [`messages:${file}`] });
    const envelopes = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);

    expect(problemsIn(envelopes)).toEqual([]);
    expect(summary.scenarios.find((scenario) => scenario.name === "A scenario that never runs")?.status).toBe("skipped");
    expect(summary.scenarios.find((scenario) => scenario.name === "A scenario that is repeated and killed")?.status).toBe("failed");
    const pickleOf = (name: string): string | undefined => envelopes.find((envelope) => envelope.pickle?.name === name)?.pickle?.id;
    const testCasesOf = (name: string): number => envelopes.filter((envelope) => envelope.testCase?.pickleId === pickleOf(name)).length;
    // Each repetition is a test case of the scenario's pickle; the scenario after it has one of its own.
    expect(testCasesOf("A scenario that is repeated and killed")).toBe(2);
    expect(testCasesOf("A scenario that never runs")).toBe(1);
    const cases = casesOf(envelopes).filter((entry) => entry.uri.endsWith("a-first.feature"));
    expect(cases.map((entry) => [entry.name, entry.steps.some((step) => step.endsWith(": FAILED")), entry.steps.every((step) => step.endsWith(": SKIPPED"))])).toEqual([
      ["A scenario that is repeated and killed", false, false],
      ["A scenario that is repeated and killed", true, false],
      ["A scenario that never runs", false, true],
      // The scenario that passed was repeated, so it has two test cases, both passed.
      ["A scenario that passes", false, false],
      ["A scenario that passes", false, false],
    ]);
    const killed = envelopes.flatMap((envelope) => (envelope.testStepFinished?.testStepResult.message?.includes("AM3501") ? [envelope.testStepFinished] : []));
    expect(killed).toHaveLength(1);
  }, 120_000);

  it("does not write a stream, and says so, in a dry run with workers", async () => {
    scaffold(cafe());
    const file = join(dir, "reports", "dry.ndjson");
    await runFeatures({ cwd: dir, mode: "standalone", workers: 3, dryRun: true, formats: [`messages:${file}`] });
    expect(existsSync(file)).toBe(false);
    expect(warned.join("\n")).toContain("writes nothing in a dry run");
  }, 120_000);
});
