import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  FeatureReportRecord,
  StepReportRecord,
} from "../reporting/support/step-reporter.events";

const exampleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const vitestBin = path.join(path.dirname(require.resolve("vitest/package.json")), "vitest.mjs");

export interface ReportingRun {
  readonly exitCode: number;
  readonly output: string;
  /** The scenario and step records the reporter (`reporting/support/step-reporter.events.ts`) wrote. */
  readonly records: readonly StepReportRecord[];
  /** Every record the reporter wrote, feature events included, in the order written. */
  readonly allRecords: ReadonlyArray<StepReportRecord | FeatureReportRecord>;
}

/**
 * Runs the `reporting/` project with the real vitest runner, exactly as
 * `pnpm run features` does, and collects what its event reporter wrote and
 * what the runner printed.
 */
export async function runReportingProject(options: {
  readonly features?: readonly string[];
  readonly env?: Record<string, string>;
} = {}): Promise<ReportingRun> {
  const workDir = mkdtempSync(path.join(tmpdir(), "autometa-step-report-"));
  const reportFile = path.join(workDir, "report.jsonl");

  // Do not leak the outer vitest run's environment into the nested run.
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|TEST$|NODE_ENV$|AUTOMETA_ENV$)/.test(key)) {
      env[key] = value;
    }
  }

  try {
    const { exitCode, output } = await new Promise<{ exitCode: number; output: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          [
            vitestBin,
            "run",
            "--config",
            "reporting/vitest.config.ts",
            ...(options.features ?? []),
          ],
          {
            cwd: exampleRoot,
            env: {
              ...env,
              ...options.env,
              STEP_REPORT_FILE: reportFile,
              NO_COLOR: "1",
              FORCE_COLOR: "0",
            },
            stdio: ["ignore", "pipe", "pipe"],
          }
        );
        let combined = "";
        child.stdout.on("data", (chunk: Buffer) => (combined += chunk.toString()));
        child.stderr.on("data", (chunk: Buffer) => (combined += chunk.toString()));
        child.on("error", reject);
        child.on("close", (code) => resolve({ exitCode: code ?? 1, output: combined }));
      }
    );

    const allRecords = existsSync(reportFile)
      ? readFileSync(reportFile, "utf8")
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line) => JSON.parse(line) as StepReportRecord | FeatureReportRecord)
      : [];
    const records = allRecords.filter(
      (record): record is StepReportRecord =>
        record.kind !== "feature.started" && record.kind !== "feature.completed"
    );

    return { exitCode, output, records, allRecords };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

/** Records for one scenario (one Examples row for outlines), in emission order. */
export function recordsFor(
  run: ReportingRun,
  scenario: string
): readonly StepReportRecord[] {
  return run.records.filter((record) => record.scenario === scenario);
}

/**
 * Console output vitest printed for one test, without its `stdout | ...`
 * headers. vitest may split a test's output into several blocks; they are
 * joined in order.
 */
export function consoleOutputFor(run: ReportingRun, testName: string): string[] {
  // eslint-disable-next-line no-control-regex
  const lines = run.output.replace(/\u001b\[[0-9;]*m/g, "").split(/\r?\n/);
  const collected: string[] = [];
  let capturing = false;
  for (const line of lines) {
    if (line.startsWith("stdout | ") || line.startsWith("stderr | ")) {
      capturing = line.startsWith("stdout | ") && line.includes(testName);
      continue;
    }
    if (line.trim() === "") {
      capturing = false;
      continue;
    }
    if (capturing) {
      collected.push(line);
    }
  }
  return collected;
}
