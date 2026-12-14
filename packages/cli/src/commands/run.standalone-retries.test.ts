import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

/** The envelope fields these tests read. */
interface Envelope {
  readonly testCaseStarted?: { readonly attempt: number };
  readonly testCaseFinished?: { readonly willBeRetried: boolean };
  readonly attachment?: { readonly mediaType: string; readonly body: string };
  readonly testRunFinished?: { readonly success: boolean };
}

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-retries");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_RETRIES",
];

/**
 * Retries in the standalone runtime (D-127): a scenario that fails is run again, the one that passes on a retry is flaky
 * (counted in `flaky` and in `passed`, never failed), and the run's exit status is the last attempt's. The project is written
 * to a scratch folder and run in this process; what is asserted is the summary object and the Messages stream, not the
 * terminal text, which the next renderer owns.
 */
describe("the standalone runtime, for a scenario that is retried", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;

  beforeAll(() => {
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
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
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

  const scaffold = (test: string, features: string): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }${test} },
});
`,
      "src/suite.ts": `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
const calls = new Map<string, number>();
root.Given("a step that passes", () => undefined);
root.Given("a step that fails the first {int} time(s)", (times: number) => {
  const key = "flaky";
  const call = calls.get(key) ?? 0;
  calls.set(key, call + 1);
  if (call < times) {
    throw new Error("the till did not answer (call " + (call + 1) + ")");
  }
});
root.Given("a step that always fails", () => {
  throw new Error("the apples ran out");
});
`,
      "src/features/retried.feature": features,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const FLAKY = `Feature: Retried
  Scenario: a scenario that fails now and then
    Given a step that fails the first 1 time
`;

  it("counts a scenario that passed on a retry as flaky and passed, and the run succeeds", async () => {
    scaffold(", test: { retries: 2, timeout: 10_000 }", FLAKY);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.success).toBe(true);
    expect(summary).toMatchObject({ total: 1, passed: 1, failed: 0, flaky: 1 });
    expect(summary.scenarios).toMatchObject([
      { name: "a scenario that fails now and then", status: "passed", flaky: true, attempts: 2 },
    ]);
  });

  it("writes the retry to the Messages stream: a failed attempt to be retried, a passed one, and a flaky record", async () => {
    scaffold(", test: { retries: 2, timeout: 10_000 }", FLAKY);
    const file = join(dir, "reports", "run.ndjson");
    await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${file}`] });
    const envelopes = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);

    expect(envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted.attempt] : []))).toEqual([0, 1]);
    expect(envelopes.flatMap((e) => (e.testCaseFinished ? [e.testCaseFinished.willBeRetried] : []))).toEqual([true, false]);
    const records = envelopes.flatMap((e) =>
      e.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" ? [JSON.parse(e.attachment.body)] : []
    );
    expect(records).toEqual([{ version: 1, status: "passed", attempts: 2, flaky: true }]);
    expect(envelopes.flatMap((e) => (e.testRunFinished ? [e.testRunFinished.success] : []))).toEqual([true]);
  });

  it("fails the run, with the last attempt's error, when every attempt fails", async () => {
    scaffold(
      ", test: { retries: 1, timeout: 10_000 }",
      `Feature: Retried
  Scenario: a scenario that always fails
    Given a step that always fails
`
    );
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.success).toBe(false);
    expect(summary).toMatchObject({ total: 1, passed: 0, failed: 1, flaky: 0 });
    expect(summary.scenarios[0]).toMatchObject({ status: "failed", attempts: 2 });
    expect(summary.scenarios[0]?.error?.message).toContain("the apples ran out");
  });

  it("counts no flaky scenario when nothing is retried", async () => {
    scaffold(", test: { timeout: 10_000 }", FLAKY);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.success).toBe(false);
    expect(summary).toMatchObject({ total: 1, passed: 0, failed: 1, flaky: 0 });
    expect(summary.scenarios[0]?.attempts).toBeUndefined();
  });

  it("takes the retries of --retries over the config's, and does not leak AUTOMETA_RETRIES", async () => {
    scaffold(", test: { retries: 0, timeout: 10_000 }", FLAKY);
    const summary = await runFeatures({ cwd: dir, mode: "standalone", retries: 1 });
    expect(summary.success).toBe(true);
    expect(summary.flaky).toBe(1);
    expect(process.env.AUTOMETA_RETRIES).toBeUndefined();
  });

  it("refuses --retries with no test.timeout (AM1022, exit code 2) before anything runs", async () => {
    scaffold("", FLAKY);
    await expect(runFeatures({ cwd: dir, mode: "standalone", retries: 1 })).rejects.toMatchObject({
      code: "AM1022",
      exitCode: 2,
    });
  });

  it("refuses test.retries with no test.timeout the same way", async () => {
    scaffold(", test: { retries: 1 }", FLAKY);
    await expect(runFeatures({ cwd: dir, mode: "standalone" })).rejects.toThrow(
      /AM1022: test\.retries is 1 but no test\.timeout is set/
    );
  });
});
