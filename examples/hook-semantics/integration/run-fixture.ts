import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { JournalEntry } from "../src/journal";

export type FixtureRunner = "vitest" | "jest";

export interface ScenarioOutcome {
  readonly title: string;
  readonly status: string;
  readonly failureMessages: readonly string[];
}

export interface SuiteOutcome {
  readonly file: string;
  readonly status: string;
  readonly message: string;
}

export interface FixtureRun {
  readonly runner: FixtureRunner;
  readonly exitCode: number;
  /** Everything the runner printed (stdout and stderr). */
  readonly output: string;
  readonly suites: readonly SuiteOutcome[];
  readonly scenarios: readonly ScenarioOutcome[];
  readonly journal: readonly JournalEntry[];
}

const fixtureRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

interface JsonReport {
  readonly testResults: ReadonlyArray<{
    readonly name: string;
    readonly status: string;
    readonly message?: string;
    readonly assertionResults: ReadonlyArray<{
      readonly title: string;
      readonly status: string;
      readonly failureMessages?: readonly string[];
    }>;
  }>;
}

function runnerCommand(runner: FixtureRunner, reportFile: string): { bin: string; args: string[] } {
  const bin = path.join(fixtureRoot, "node_modules", ".bin", runner);
  if (!existsSync(bin)) {
    throw new Error(`Cannot find the ${runner} binary at ${bin}. Run pnpm install first.`);
  }
  if (runner === "vitest") {
    return {
      bin,
      args: [
        "run",
        "--config",
        "vitest.config.ts",
        "--reporter=default",
        "--reporter=json",
        `--outputFile=${reportFile}`,
      ],
    };
  }
  return {
    bin,
    // --no-cache: the transformed .feature module embeds the resolved
    // autometa.config.ts, which is not part of Jest's cache key, so a warm
    // cache could run with a stale config.
    args: ["--config", "jest.config.cjs", "--no-cache", "--json", `--outputFile=${reportFile}`],
  };
}

/**
 * Runs every feature in ../features through the real runner, exactly as
 * `pnpm run features` (Vitest) or `pnpm run features:jest` (Jest) would, and
 * collects the runner's JSON report together with the fixture's journal.
 * Some scenarios fail on purpose, so a non-zero exit code is expected.
 */
export async function runFixture(runner: FixtureRunner): Promise<FixtureRun> {
  const workDir = await mkdtemp(path.join(tmpdir(), `hook-semantics-${runner}-`));
  const reportFile = path.join(workDir, "report.json");
  const journalFile = path.join(workDir, "journal.jsonl");

  try {
    const { bin, args } = runnerCommand(runner, reportFile);
    const { exitCode, output } = await new Promise<{ exitCode: number; output: string }>(
      (resolve, reject) => {
        const child = spawn(bin, args, {
          cwd: fixtureRoot,
          env: {
            ...process.env,
            HOOK_SEMANTICS_RUNNER: runner,
            HOOK_SEMANTICS_JOURNAL: journalFile,
            FORCE_COLOR: "0",
            NO_COLOR: "1",
            CI: "true",
          },
        });
        let text = "";
        child.stdout.on("data", (chunk: Buffer) => {
          text += chunk.toString();
        });
        child.stderr.on("data", (chunk: Buffer) => {
          text += chunk.toString();
        });
        child.once("error", reject);
        child.once("close", (code) => {
          resolve({ exitCode: code ?? 1, output: text });
        });
      }
    );

    if (!existsSync(reportFile)) {
      throw new Error(`${runner} did not write a JSON report. Output:\n${output}`);
    }

    const report = JSON.parse(await readFile(reportFile, "utf8")) as JsonReport;
    // A feature file that fails to load is reported as a failed suite with
    // no scenarios. Fail here with the runner's output rather than letting
    // every assertion fail with "found 0".
    if (report.testResults.every((suite) => suite.assertionResults.length === 0)) {
      throw new Error(`${runner} reported no scenarios. Output:\n${output}`);
    }
    const journalText = existsSync(journalFile) ? await readFile(journalFile, "utf8") : "";

    return {
      runner,
      exitCode,
      output,
      suites: report.testResults.map((suite) => ({
        file: path.basename(suite.name),
        status: suite.status,
        message: suite.message ?? "",
      })),
      scenarios: report.testResults.flatMap((suite) =>
        suite.assertionResults.map((result) => ({
          title: result.title,
          status: result.status,
          failureMessages: result.failureMessages ?? [],
        }))
      ),
      journal: journalText
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as JournalEntry),
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** The single scenario whose title starts with `title` (outline rows carry a suffix). */
export function scenario(run: FixtureRun, title: string): ScenarioOutcome {
  const matches = run.scenarios.filter((candidate) => candidate.title.startsWith(title));
  if (matches.length !== 1) {
    throw new Error(
      `Expected one scenario titled "${title}" in the ${run.runner} report, found ${matches.length}`
    );
  }
  return matches[0] as ScenarioOutcome;
}

/** The first failure message of a scenario, or "" when it did not fail. */
export function failureOf(run: FixtureRun, title: string): string {
  return scenario(run, title).failureMessages[0] ?? "";
}

/**
 * What the runner said about a scenario it timed out itself. Vitest 4's JSON report gives such a test only a placeholder
 * stack (`Error: STACK_TRACE_ERROR`), so for Vitest this is the block the default reporter printed: from the `FAIL` line
 * naming the scenario to the rule that closes the block (scenarios that failed the same way share one).
 */
export function runnerTimeoutOf(run: FixtureRun, title: string): string {
  if (run.runner !== "vitest") {
    return failureOf(run, title);
  }
  const lines = run.output.split("\n");
  const start = lines.findIndex((line) => line.startsWith(" FAIL ") && line.trimEnd().endsWith(`> ${title}`));
  if (start < 0) {
    return "";
  }
  const end = lines.findIndex((line, index) => index > start && line.startsWith("⎯"));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

/**
 * Hooks and steps recorded for a scenario, rule or feature, in the order they
 * ran. Error events from the listener are left out; see errorEvents().
 */
export function journalFor(run: FixtureRun, scope: string): string[] {
  return run.journal
    .filter((entry) => entry.scope === scope && !entry.name.startsWith("error event: "))
    .map((entry) => (entry.outcome === "threw" ? `${entry.name} (threw)` : entry.name));
}

/** Error messages the event listener saw for a scenario's hooks. */
export function errorEvents(run: FixtureRun, scope: string): string[] {
  return run.journal
    .filter((entry) => entry.scope === scope && entry.name.startsWith("error event: "))
    .map((entry) => entry.name.slice("error event: ".length));
}

/** Every scope a hook or step with this name was recorded for. */
export function scopesThatRan(run: FixtureRun, name: string): string[] {
  return [...new Set(run.journal.filter((entry) => entry.name === name).map((entry) => entry.scope))];
}
