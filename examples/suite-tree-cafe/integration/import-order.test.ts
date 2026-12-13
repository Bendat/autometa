import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Playwright lists and runs the features a spec file imports in the order of its imports. Each spec runs in a process of
// its own, from the fixture in ./import-order, with the loader registered as `pnpm run features:playwright` does.

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "import-order");
const playwrightCli = join(dirname(createRequire(import.meta.url).resolve("@playwright/test/package.json")), "cli.js");

interface JsonTest {
  readonly status: string;
}
interface JsonSpec {
  readonly title: string;
  readonly tests: readonly JsonTest[];
}
interface JsonSuite {
  readonly title: string;
  readonly specs?: readonly JsonSpec[];
  readonly suites?: readonly JsonSuite[];
}
interface SpecRun {
  readonly code: number;
  readonly output: string;
  /** `feature/scenario` for each scenario, in the order the report lists them (the declaration order). */
  readonly scenarios: readonly string[];
  readonly statuses: readonly string[];
  /** The steps, in the order they ran. */
  readonly trace: readonly string[];
}

/** The environment a nested run gets: none of this run's Vitest or Playwright state, and no Autometa selection. */
const cleanEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!/^(VITEST|PLAYWRIGHT_|AUTOMETA_|CUCUMBER_FILTER_TAGS|NODE_OPTIONS)/u.test(key) && key !== "NODE_ENV") {
      env[key] = value;
    }
  }
  return env;
};

const runSpec = (spec: string): Promise<SpecRun> => {
  const dir = mkdtempSync(join(tmpdir(), "import-order-"));
  const report = join(dir, "report.json");
  const trace = join(dir, "trace.txt");
  writeFileSync(trace, "");
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ["--import", "@autometa/playwright-loader/register", playwrightCli, "test", "--config", "playwright.config.ts"],
      {
        cwd: fixture,
        env: {
          ...cleanEnv(),
          IMPORT_ORDER_SPEC: spec,
          IMPORT_ORDER_TRACE: trace,
          IMPORT_ORDER_OUTPUT: join(dir, "output"),
          PLAYWRIGHT_JSON_OUTPUT_NAME: report,
        },
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        const scenarios: string[] = [];
        const statuses: string[] = [];
        const visit = (suite: JsonSuite, path: readonly string[]): void => {
          for (const found of suite.specs ?? []) {
            // The feature's describe is nested under the file's suite (and may repeat its title), so the nearest one names it.
            scenarios.push(`${path.at(-1) ?? ""}/${found.title}`);
            statuses.push(found.tests.every((test) => test.status === "expected") ? "passed" : "failed");
          }
          for (const child of suite.suites ?? []) visit(child, [...path, child.title]);
        };
        try {
          const json = JSON.parse(readFileSync(report, "utf8")) as { suites: readonly JsonSuite[] };
          json.suites.forEach((suite) => visit(suite, []));
        } catch {
          // No report: the run failed before it registered anything; the caller's expectations say so.
        }
        const steps = readFileSync(trace, "utf8").split("\n").filter(Boolean);
        rmSync(dir, { recursive: true, force: true });
        resolve({
          code: typeof error?.code === "number" ? error.code : 0,
          output: `${stdout}${stderr}`,
          scenarios,
          statuses,
          trace: steps,
        });
      }
    );
  });
};

describe("Playwright lists and runs the features of a spec file in import order", () => {
  it("a spec that imports the slow feature first declares and runs it first", async () => {
    const outcome = await runSpec("slow-first.spec.mjs");
    expect(outcome.code, outcome.output).toBe(0);
    expect(outcome.scenarios).toEqual(["Slow/slow scenario", "Fast/fast scenario"]);
    expect(outcome.statuses).toEqual(["passed", "passed"]);
    expect(outcome.trace).toEqual(["slow", "fast"]);
  }, 180_000);

  it("a spec that imports the fast feature first declares and runs it first", async () => {
    const outcome = await runSpec("fast-first.spec.mjs");
    expect(outcome.code, outcome.output).toBe(0);
    expect(outcome.scenarios).toEqual(["Fast/fast scenario", "Slow/slow scenario"]);
    expect(outcome.statuses).toEqual(["passed", "passed"]);
    expect(outcome.trace).toEqual(["fast", "slow"]);
  }, 180_000);
});
