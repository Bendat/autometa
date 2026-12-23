/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the process it starts */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

const drive = (project: ConformanceProject, variables: NodeJS.ProcessEnv = {}, label = ""): Promise<RunResult> =>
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
    const child = spawn(process.execPath, [cliBin, "run", "--standalone"], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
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
      });
    });
  });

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
