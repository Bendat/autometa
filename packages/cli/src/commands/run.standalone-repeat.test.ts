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
const workRoot = join(packageDir, ".conformance", "run-standalone-repeat");

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_RETRIES",
  "AUTOMETA_REPEAT",
];

/**
 * Repeat runs in the standalone runtime (D-131): a scenario is run `test.repeat` times in one run, every repetition must pass,
 * and it is still one scenario in the summary. The project is written to a scratch folder and run in this process; what is
 * asserted is the summary object and the Messages stream.
 */
describe("the standalone runtime, for a scenario that is repeated", () => {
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
      "src/features/repeated.feature": features,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const ONCE = `Feature: Repeated
  Scenario: an order is paid
    Given a step that passes
`;
  // Fails the first time and passes after: of three repetitions, the first fails.
  const SECOND_FAILS = `Feature: Repeated
  Scenario: an order is paid
    Given a step that fails the first 1 time
`;

  it("runs the scenario that many times, and counts it once", async () => {
    scaffold(", test: { repeat: 3, timeout: 10_000 }", ONCE);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.success).toBe(true);
    expect(summary).toMatchObject({ total: 1, passed: 1, failed: 0 });
    expect(summary.scenarios).toMatchObject([
      { name: "an order is paid", status: "passed", repeat: { of: 3, passed: 3, failed: 0, other: 0 } },
    ]);
  });

  it("fails the scenario when one repetition fails, after every repetition ran", async () => {
    scaffold(", test: { repeat: 3, timeout: 10_000 }", SECOND_FAILS);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.success).toBe(false);
    expect(summary).toMatchObject({ total: 1, passed: 0, failed: 1 });
    expect(summary.scenarios[0]).toMatchObject({ status: "failed", repeat: { of: 3, passed: 2, failed: 1, other: 0 } });
    expect(summary.scenarios[0]?.error?.message).toContain("the till did not answer");
  });

  it("writes one test case for each repetition to the Messages stream, with the counts on the last record", async () => {
    scaffold(", test: { repeat: 3, timeout: 10_000 }", SECOND_FAILS);
    const file = join(dir, "reports", "run.ndjson");
    await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${file}`] });
    const envelopes = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as Envelope);

    expect(envelopes.flatMap((e) => (e.testCaseStarted ? [e.testCaseStarted.attempt] : []))).toEqual([0, 0, 0]);
    const records = envelopes.flatMap((e) =>
      e.attachment?.mediaType === "application/vnd.autometa.scenario-outcome+json" ? [JSON.parse(e.attachment.body)] : []
    );
    expect(records).toEqual([
      { version: 1, status: "failed", repeat: { index: 0, of: 3 } },
      { version: 1, status: "passed", repeat: { index: 1, of: 3 } },
      { version: 1, status: "passed", repeat: { index: 2, of: 3, passed: 2, failed: 1, other: 0 } },
    ]);
    expect(envelopes.flatMap((e) => (e.testRunFinished ? [e.testRunFinished.success] : []))).toEqual([false]);
  });

  it("takes the repetitions of --repeat over the config's, and does not leak AUTOMETA_REPEAT", async () => {
    scaffold(", test: { repeat: 1, timeout: 10_000 }", ONCE);
    const summary = await runFeatures({ cwd: dir, mode: "standalone", repeat: 4 });
    expect(summary.scenarios[0]?.repeat).toEqual({ of: 4, passed: 4, failed: 0, other: 0 });
    expect(process.env.AUTOMETA_REPEAT).toBeUndefined();
  });

  it("does not repeat a scenario by default", async () => {
    scaffold(", test: { timeout: 10_000 }", ONCE);
    const summary = await runFeatures({ cwd: dir, mode: "standalone" });
    expect(summary.scenarios[0]?.repeat).toBeUndefined();
  });

  it("refuses --repeat with no test.timeout (AM1022, exit code 2) before anything runs", async () => {
    scaffold("", ONCE);
    await expect(runFeatures({ cwd: dir, mode: "standalone", repeat: 2 })).rejects.toMatchObject({
      code: "AM1022",
      exitCode: 2,
    });
  });

  it("refuses test.repeat with no test.timeout the same way", async () => {
    scaffold(", test: { repeat: 2 }", ONCE);
    await expect(runFeatures({ cwd: dir, mode: "standalone" })).rejects.toThrow(
      /AM1022: test\.repeat is 2 but no test\.timeout is set/
    );
  });

  it("refuses a --repeat that is not a whole number of 1 or more (AM1022)", async () => {
    scaffold(", test: { timeout: 10_000 }", ONCE);
    await expect(runFeatures({ cwd: dir, mode: "standalone", repeat: 0 })).rejects.toMatchObject({ code: "AM1022" });
  });
});
