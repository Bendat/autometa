/* eslint-disable turbo/no-undeclared-env-vars -- the test sets the variables it hands to the processes it starts */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-standalone-identity");

const environmentKeys = ["AUTOMETA_MANIFEST", "AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG", "AUTOMETA_DRY_RUN", "AUTOMETA_PREFLIGHT", "AUTOMETA_WORKERS", "AUTOMETA_RUN_ID", "AUTOMETA_WORKER", "IDENTITY_TRACE"];

/**
 * The run's identity and `unique` across real worker processes (U1): `run.id` is the id of the Messages stream's
 * `testRunStarted`, the same in every worker; `run.worker` is the worker's number; and the values `unique` makes in
 * four workers of one run never collide. Driven in this process, as the workers' own specs are: it forks the built worker
 * entry (`dist/worker.cjs`), so `@autometa/cli` has to be built first.
 */
describe("the run's identity and unique values, standalone", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;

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
    process.env.IDENTITY_TRACE = join(dir, "trace.txt");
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

  const scaffold = (files: Record<string, string>): void => {
    const all: Record<string, string> = {
      "package.json": `{ "name": "identity-project", "private": true, "type": "module" }\n`,
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({ default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } } });
`,
      "src/suite.ts": `import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

const note = (line: string): void => appendFileSync(process.env.IDENTITY_TRACE as string, line + "\\n");

export const root = defineSuite({});
const { Given } = root;

Given("the run is noted", ({ run }) => {
  note(\`run \${run.id} \${run.worker} \${process.pid}\`);
});
Given("{int} integers and ids are noted", (count: number, { unique, run }) => {
  // Each value is written with the worker that made it, so a check never depends on how the files were shared out.
  const lines: string[] = [];
  for (let call = 0; call < count; call += 1) {
    lines.push(\`int \${unique.int()} \${run.worker} \${process.pid}\`, \`id \${unique.id()} \${run.worker} \${process.pid}\`);
  }
  appendFileSync(process.env.IDENTITY_TRACE as string, lines.join("\\n") + "\\n");
});
Given("the order is named", ({ unique }) => {
  note(\`named \${unique.id("order")} \${unique.id("order")} \${unique.int("order")} \${unique.int("order")}\`);
});
`,
      ...files,
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const feature = (name: string, steps: readonly string[]): string =>
    `Feature: ${name}\n\n  Scenario: ${name} one\n${steps.map((step) => `    Given ${step}\n`).join("")}`;

  const trace = (): string[] => (existsSync(join(dir, "trace.txt")) ? readFileSync(join(dir, "trace.txt"), "utf8").split("\n").filter(Boolean) : []);

  const streamIds = (): string[] =>
    readFileSync(join(dir, "run.ndjson"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { testRunStarted?: { id: string } })
      .flatMap((envelope) => (envelope.testRunStarted ? [envelope.testRunStarted.id] : []));

  it("is one process, worker 0, and the run's id is the Messages stream's testRunStarted id", async () => {
    scaffold({ "src/features/a.feature": feature("A", ["the run is noted", "the order is named"]) });
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 1, formats: ["messages:run.ndjson"] });
    expect(summary.success).toBe(true);
    const [noted, named] = trace();
    const [, id, worker, pid] = (noted as string).split(" ");
    expect(id).toMatch(/^[0-9a-z]{13}$/u);
    expect(worker).toBe("0");
    expect(pid).toBe(String(process.pid));
    expect(streamIds()).toEqual([id]);
    // A name is one value for the scenario, an integer and an id apart.
    const [, firstId, secondId, firstInt, secondInt] = (named as string).split(" ");
    expect(secondId).toBe(firstId);
    expect(secondInt).toBe(firstInt);
    expect(firstId).toMatch(new RegExp(`^${id}-0-[0-9a-z]{5}-[0-9a-z]+$`, "u"));
  }, 60_000);

  it("is a new run id for each run", async () => {
    scaffold({ "src/features/a.feature": feature("A", ["the run is noted"]) });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    await runFeatures({ cwd: dir, mode: "standalone", workers: 1 });
    const ids = trace().map((line) => line.split(" ")[1]);
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe(ids[0]);
  }, 60_000);

  it("takes the run id from AUTOMETA_RUN_ID, and refuses one that is not a run id with AM2537", async () => {
    scaffold({ "src/features/a.feature": feature("A", ["the run is noted"]) });
    process.env.AUTOMETA_RUN_ID = "ci4build9871";
    await runFeatures({ cwd: dir, mode: "standalone", workers: 1, formats: ["messages:run.ndjson"] });
    expect(trace()[0]?.split(" ")[1]).toBe("ci4build9871");
    expect(streamIds()).toEqual(["ci4build9871"]);
    process.env.AUTOMETA_RUN_ID = "Not A Run Id";
    await expect(runFeatures({ cwd: dir, mode: "standalone", workers: 1 })).rejects.toMatchObject({ code: "AM2537", exitCode: 2 });
  }, 60_000);

  it("is the same id in every worker, the stream's, and each worker's own number from 1", async () => {
    scaffold(Object.fromEntries([1, 2, 3, 4].map((index) => [`src/features/f${index}.feature`, feature(`F${index}`, ["the run is noted", "the order is named"])])));
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 4, formats: ["messages:run.ndjson"] });
    expect(summary.success).toBe(true);
    const noted = trace().filter((line) => line.startsWith("run ")).map((line) => line.split(" "));
    expect(noted).toHaveLength(4);
    const [stream] = streamIds();
    expect(streamIds()).toHaveLength(1);
    for (const [, id, worker, pid] of noted) {
      expect(id).toBe(stream);
      expect(Number(worker)).toBeGreaterThanOrEqual(1);
      expect(Number(worker)).toBeLessThanOrEqual(4);
      expect(pid).not.toBe(String(process.pid));
    }
    // One worker number for each worker process.
    const byProcess = new Map<string, Set<string>>();
    for (const [, , worker, pid] of noted) {
      byProcess.set(pid as string, (byProcess.get(pid as string) ?? new Set()).add(worker as string));
    }
    for (const workers of byProcess.values()) {
      expect(workers.size).toBe(1);
    }
    // An id a worker made carries the run's id and the worker's number.
    for (const line of trace().filter((entry) => entry.startsWith("named "))) {
      const [, id] = line.split(" ");
      expect(id).toMatch(new RegExp(`^${stream}-[1-4]-[0-9a-z]{5}-[0-9a-z]+$`, "u"));
    }
  }, 120_000);

  it("makes 10 000 integers and 10 000 ids in four workers, and no two are the same, whichever workers the files went to", async () => {
    scaffold(Object.fromEntries([1, 2, 3, 4].map((index) => [`src/features/f${index}.feature`, feature(`F${index}`, ["2500 integers and ids are noted"])])));
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers: 4, formats: ["messages:run.ndjson"] });
    expect(summary.success).toBe(true);
    const [stream] = streamIds();
    const lines = trace().map((line) => line.split(" "));
    const ints = lines.filter(([kind]) => kind === "int");
    const ids = lines.filter(([kind]) => kind === "id");
    expect(ints).toHaveLength(10000);
    expect(ids).toHaveLength(10000);
    expect(new Set(ints.map(([, value]) => value)).size).toBe(10000);
    expect(new Set(ids.map(([, value]) => value)).size).toBe(10000);
    for (const [, value] of ints) {
      const number = Number(value);
      expect(Number.isInteger(number) && number >= 1 && number < 2 ** 31).toBe(true);
    }
    // How the files were shared out is the queue's business and depends on timing (one worker may have run them all). What
    // is checked is that each value says the worker that wrote it, in a worker that is not this process.
    const workers = new Set<string>();
    for (const [, value, worker, pid] of [...ints, ...ids]) {
      expect(Number(worker)).toBeGreaterThanOrEqual(1);
      expect(Number(worker)).toBeLessThanOrEqual(4);
      expect(pid).not.toBe(String(process.pid));
      workers.add(worker as string);
      if (value?.startsWith(`${stream}-`)) {
        expect(value.startsWith(`${stream}-${worker}-`)).toBe(true);
      }
    }
    expect(workers.size).toBeGreaterThanOrEqual(1);
  }, 180_000);
});
