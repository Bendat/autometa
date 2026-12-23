/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import {
  judgeRun,
  materializeProject,
  standaloneConformanceProjects,
  type ConformanceProject,
  type ExpectedScenario,
  type HostRun,
} from "@autometa/project/testing";
import { describe, expect, it } from "vitest";

/**
 * The conformance projects that only the standalone runtime runs (`standaloneConformanceProjects`: a worker count is its own),
 * driven through the built CLI as a user runs it. The run's results are read from what it prints: each scenario's mark
 * under its feature's heading. (The Messages stream of a run with workers is run.standalone-workers.messages.test.ts's.)
 *
 * The CLI under test is the built one (`dist/bin.cjs`); run `pnpm --filter @autometa/cli build` after changing it.
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliBin = join(packageDir, "dist", "bin.cjs");
const workDir = join(packageDir, ".conformance", "standalone-workers");

// How a killed worker is described. A POSIX process killed with SIGKILL ends with that signal; on Windows
// `process.kill(pid, "SIGKILL")` terminates the process with an exit code (Node gives no signal there), so the pool says
// "exit code 1". The accounting is the same on both: only the words for what ended the worker differ.
const KILLED = process.platform === "win32" ? "exit code \\d+" : "signal SIGKILL";

const PACKAGE_JSON = `{ "name": "kit-project", "private": true, "type": "module" }\n`;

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

interface RunResult extends HostRun {
  readonly output: string;
  readonly exitCode: number;
  /** Where the project was written. */
  readonly dir: string;
}

const MARKS: Readonly<Record<string, ExpectedScenario["status"]>> = { "✓": "passed", "✗": "failed", "○": "skipped", "◌": "skipped" };

/** The scenarios a run printed: each mark under its feature's heading, the heading mapped to the file that declares it. */
const scenariosFrom = (project: ConformanceProject, output: string): ExpectedScenario[] => {
  const fileOf = new Map<string, string>();
  for (const [path, text] of Object.entries(project.files)) {
    const name = /^Feature: (.*)$/mu.exec(text)?.[1];
    if (path.endsWith(".feature") && name) {
      fileOf.set(name.trim(), path);
    }
  }
  const scenarios: ExpectedScenario[] = [];
  let feature: string | undefined;
  for (const line of output.split("\n").map((text) => stripVTControlCharacters(text))) {
    const heading = /^Feature: (.*)$/u.exec(line);
    if (heading) {
      feature = heading[1]?.trim();
      continue;
    }
    const scenario = /^\s+([✓✗○◌]) Scenario: (.*?)(?: \([^()]*\))?$/u.exec(line);
    const file = feature === undefined ? undefined : fileOf.get(feature);
    const status = scenario?.[1] === undefined ? undefined : MARKS[scenario[1]];
    if (scenario && file && status) {
      scenarios.push({ file, title: (scenario[2] as string).trim(), status });
    }
  }
  return scenarios;
};

const drive = (project: ConformanceProject, variables: NodeJS.ProcessEnv = {}, label = "", args: readonly string[] = []): Promise<RunResult> =>
  new Promise((resolve, reject) => {
    const dir = join(workDir, `${project.name.replace(/\//gu, "__")}${label}`);
    rmSync(dir, { recursive: true, force: true });
    materializeProject(project, dir, { "package.json": PACKAGE_JSON });
    mkdirSync(dir, { recursive: true });
    const traceFile = join(dir, "trace.txt");
    writeFileSync(traceFile, "");
    const env: NodeJS.ProcessEnv = {
      ...cleanEnv(),
      ...project.env,
      ...variables,
      AUTOMETA_KIT_TRACE: traceFile,
      AUTOMETA_CACHE_DIR: join(dir, ".autometa/cache"),
    };
    const child = spawn(process.execPath, [cliBin, "run", "--standalone", ...args], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({
        scenarios: scenariosFrom(project, output),
        trace: readFileSync(traceFile, "utf8").split("\n").filter(Boolean),
        output,
        exitCode: code ?? 1,
        dir,
      });
    });
  });

interface Envelope {
  readonly pickle?: { readonly id: string; readonly uri: string; readonly name: string; readonly steps: readonly { readonly id: string }[] };
  readonly stepDefinition?: { readonly id: string; readonly pattern: { readonly source: string } };
  readonly hook?: { readonly id: string; readonly name?: string; readonly type: string; readonly sourceReference: unknown };
  readonly testCase?: { readonly id: string; readonly pickleId: string; readonly testSteps: readonly { readonly id: string }[] };
  readonly testCaseStarted?: { readonly id: string; readonly testCaseId: string; readonly attempt: number };
  readonly testRunStarted?: { readonly id: string };
  readonly testRunHookStarted?: { readonly id: string; readonly hookId: string };
  readonly testRunHookFinished?: { readonly testRunHookStartedId: string; readonly result: { readonly message?: string } };
  readonly testStepFinished?: { readonly testStepResult: { readonly message?: string } };
  readonly meta?: unknown;
}

/** What differs between two runs of one project however they are run: ids, times, and which worker it was. */
const VOLATILE: ReadonlySet<string> = new Set(["timestamp", "duration", "workerId", "meta"]);

const envelopesOf = (file: string): readonly Envelope[] =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Envelope);

/**
 * A stack trace with the project's frames only. Which of Autometa's and Node's frames lie under them says which process ran
 * the code (a run fixture is built in the command's process of a run with workers), not what happened.
 */
const projectFrames = (text: string, project: string): string =>
  text
    .split("\n")
    .filter((line) => !/^\s+at /u.test(line) || line.includes(project))
    .join("\n");

/**
 * A Messages stream as the messages it holds, each id written as what it names and no time or worker: what two runs of a
 * project share, whatever their worker count. Sorted, because workers finish in any order. `project` is the name of the
 * folder the runs were made in.
 */
const contentsOf = (envelopes: readonly Envelope[], project: string): string[] => {
  const names = new Map<string, string>();
  const named = (id: string): string => names.get(id) ?? "*";
  for (const { pickle, stepDefinition, hook, testCase, testCaseStarted, testRunStarted, testRunHookStarted } of envelopes) {
    if (pickle) {
      names.set(pickle.id, `pickle ${pickle.uri} ${pickle.name}`);
      pickle.steps.forEach((step, index) => names.set(step.id, `${pickle.uri} ${pickle.name} pickle step ${index}`));
    }
    if (stepDefinition) names.set(stepDefinition.id, `definition ${stepDefinition.pattern.source}`);
    if (hook) names.set(hook.id, `hook ${hook.name ?? ""} ${hook.type} ${JSON.stringify(hook.sourceReference)}`);
    if (testCase) {
      names.set(testCase.id, `case of ${named(testCase.pickleId)}`);
      testCase.testSteps.forEach((step, index) => names.set(step.id, `${named(testCase.pickleId)} test step ${index}`));
    }
    if (testCaseStarted) names.set(testCaseStarted.id, `attempt ${testCaseStarted.attempt} of ${named(testCaseStarted.testCaseId)}`);
    if (testRunStarted) names.set(testRunStarted.id, "the run");
    if (testRunHookStarted) names.set(testRunHookStarted.id, `a run of ${named(testRunHookStarted.hookId)}`);
  }
  const idKey = /^id$|Ids?$/u;
  return envelopes
    .filter((envelope) => envelope.meta === undefined)
    .map((envelope) =>
      JSON.stringify(envelope, (key, value: unknown) => {
        if (VOLATILE.has(key)) return undefined;
        if (!idKey.test(key)) return typeof value === "string" ? projectFrames(value, project) : value;
        return Array.isArray(value) ? value.map((id) => named(String(id))) : named(String(value));
      })
    )
    .sort();
};

describe("standalone conformance projects: workers", () => {
  it("has the built CLI to drive", () => {
    expect(existsSync(cliBin), `${cliBin} must exist: build @autometa/cli first`).toBe(true);
  });

  const named = (name: string): ConformanceProject => {
    const project = standaloneConformanceProjects.find((candidate) => candidate.name === name);
    if (!project) {
      throw new Error(`There is no conformance project ${name}.`);
    }
    return project;
  };

  it("fails the run, and says what ended the worker (AM3501) and what would not end (AM3502)", async () => {
    const result = await drive(named("behaviour/standalone-workers"), {}, "__said");
    const text = stripVTControlCharacters(result.output);
    expect(result.exitCode).toBe(1);
    expect(text).toMatch(new RegExp(`AM3501: Worker \\d ended while this scenario was running \\(${KILLED}\\)`, "u"));
    expect(text).toContain("(skipped: worker-ended)");
    expect(text).toMatch(new RegExp(`AM3501: worker \\d ended \\(${KILLED}\\) while it had features/3-crash\\.feature`, "u"));
    expect(text.match(/AM3502 warning: Worker \d did not exit 2 seconds after its teardown/gu)?.length).toBeGreaterThanOrEqual(1);
    expect(text).toMatch(/\| Workers: 2$/mu);
  }, 120_000);

  it("gives the same results for the run's data with one worker as with three", async () => {
    const project = named("behaviour/standalone-run-data");
    const [one, three] = [await drive(project, { AUTOMETA_WORKERS: "1" }, "__one"), await drive(project, {}, "__three")];
    const results = (run: RunResult) => ({
      scenarios: [...run.scenarios].sort((left, right) => `${left.file} ${left.title}`.localeCompare(`${right.file} ${right.title}`)),
      trace: [...run.trace].sort(),
      exitCode: run.exitCode,
    });
    expect(results(three), three.output).toEqual(results(one));
    expect(stripVTControlCharacters(three.output)).toMatch(/\| Workers: 3$/mu);
    for (const run of [one, three]) {
      const text = stripVTControlCharacters(run.output);
      expect(text).toContain("TypeError: Cannot add property 2, object is not extensible");
      expect(text.match(/AM2515: The run-scoped fixture "till" \(declared on "root"\) could not be created: the till is locked/gu)).toHaveLength(2);
    }
  }, 240_000);

  it("writes the same Messages stream for the run's data with one worker as with three", async () => {
    const project = named("behaviour/standalone-run-data");
    const format = ["--format", "messages:run.ndjson"];
    // Both runs in one folder, so the paths in their stack traces are the same; each stream is read before the next run.
    let folder = "";
    const streamed = async (variables: NodeJS.ProcessEnv): Promise<readonly Envelope[]> => {
      const run = await drive(project, variables, "__stream", format);
      folder = basename(run.dir);
      return envelopesOf(join(run.dir, "run.ndjson"));
    };
    const serial = await streamed({ AUTOMETA_WORKERS: "1" });
    const parallel = await streamed({});

    expect(contentsOf(parallel, folder)).toEqual(contentsOf(serial, folder));
    for (const envelopes of [serial, parallel]) {
      // The hook that failed is written once, with its error, ahead of every test case.
      const failed = envelopes.filter((envelope) => envelope.testRunHookFinished?.result.message !== undefined);
      expect(failed.map((envelope) => envelope.testRunHookFinished?.result.message?.split("\n").slice(0, 2))).toEqual([
        [expect.stringContaining('BeforeRun hook "open the cellar"'), "Error: the cellar is locked"],
      ]);
      expect(envelopes.indexOf(failed[0] as Envelope)).toBeLessThan(envelopes.findIndex((envelope) => envelope.testCase !== undefined));
      // Each test case it reached says which hook stopped it, and no more.
      const stopped = envelopes.flatMap((envelope) => envelope.testStepFinished?.testStepResult.message ?? []).filter((message) => message.includes("cellar"));
      expect(stopped).toHaveLength(2);
      for (const message of stopped) {
        expect(message).toContain('BeforeRun "open the cellar" of "root" failed, so this scenario did not run.');
        expect(message).not.toContain("the cellar is locked");
      }
    }
  }, 240_000);

  for (const project of standaloneConformanceProjects) {
    describe(project.name, () => {
      const runs: { result?: RunResult } = {};

      it("runs", async () => {
        runs.result = await drive(project);
        expect(runs.result.scenarios.length).toBeGreaterThan(0);
      }, 120_000);

      it("meets the project's expectations", () => {
        const result = runs.result;
        expect(result, "the run exists").toBeDefined();
        if (!result) return;
        const cell = judgeRun(project, "standalone", "workers", result);
        expect(cell.outcome, `${(cell.detail ?? []).join("; ")}\n${result.output}`).toBe("pass");
      });
    });
  }
});
