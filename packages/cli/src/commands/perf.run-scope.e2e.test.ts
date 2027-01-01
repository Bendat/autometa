import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { LoadSummaryRecord } from "@autometa/messages";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runPerf } from "./perf";

/**
 * The run's own scope under a load (D-221): a `run` fixture, `BeforeRun` and `AfterRun` are built and run once, in the
 * command's process, and the load's workers reach them as the standalone runtime's workers do.
 */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";
const LOG_VARIABLE = "PERF_TEST_CAFE_LOG";
/** What `BeforeRun` sets for the workers to start with. */
const BATCH_VARIABLE = "CAFE_BATCH";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-run-scope");

/** What one request said of the process that sent it. */
interface Visit {
  readonly worker: string;
  readonly shift: string;
  readonly spare: string;
  readonly batch: string;
}

const startCafe = async () => {
  const visits: Visit[] = [];
  const server: Server = createServer((request, response) => {
    const header = (name: string): string => String(request.headers[name] ?? "");
    visits.push({ worker: header("x-worker"), shift: header("x-shift"), spare: header("x-spare"), batch: header("x-batch") });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ items: ["espresso"] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, visits, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

interface SuiteOptions {
  /** What the `shift` factory returns. */
  readonly shift: string;
  /** What runs as the `shift` fixture closes. */
  readonly closing: string;
  readonly afterRun: string;
  /** The hook's options, written before its body. */
  readonly afterRunOptions: string;
}

const suite = ({ shift, closing, afterRun, afterRunOptions }: SuiteOptions) => `import { appendFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { defineSuite, httpClient } from "@autometa/autometa";

const note = (log: string) => appendFileSync(\`\${process.env.PERF_TEST_CAFE_LOG}/\${log}\`, \`\${process.pid}\\n\`);

class Till {
  total(): number {
    return 1;
  }
}

export const root = defineSuite({
  fixtures({ fixture, layers }) {
    return layers(
      { http: httpClient(() => ({ baseUrl: process.env.PERF_TEST_CAFE as string }), { scope: "worker" }) },
      {
        shift: fixture(
          ({ cleanup }) => {
            note("shift-built");
            cleanup.add("close the shift", () => {
              note("shift-closed");
              ${closing}
            });
            return ${shift};
          },
          { scope: "run" }
        ),
        spare: fixture(
          ({ cleanup }) => {
            note("spare-built");
            cleanup.add("put the spare away", () => note("spare-closed"));
            return { id: randomUUID() };
          },
          { scope: "run" }
        ),
      }
    );
  },
});

root.BeforeRun(() => {
  note("before-run");
  process.env.CAFE_BATCH = randomUUID();
});
root.AfterRun(${afterRunOptions}() => {
  note("after-run");
  ${afterRun}
});

root.When("Maya reads the menu", async ({ app, http, ready, ensure }) => {
  // Only a worker reads the spare, so the command's process builds it when a worker first asks.
  const spare = process.env.AUTOMETA_WORKER ? await ready("spare") : undefined;
  const headers = {
    "x-worker": process.env.AUTOMETA_WORKER ?? "",
    "x-shift": String((app.shift as { id?: string }).id ?? ""),
    "x-spare": spare?.id ?? "",
    "x-batch": process.env.CAFE_BATCH ?? "",
  };
  ensure((await http.route("menu").get({ headers })).status).toBe(200);
});
`;

const FEATURE = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When Maya reads the menu
`;

describe("the run's scope under a load", () => {
  let cafe: Awaited<ReturnType<typeof startCafe>>;
  let dir = "";
  let counter = 0;
  let lines: string[] = [];

  beforeAll(async () => {
    rmSync(workRoot, { recursive: true, force: true });
    cafe = await startCafe();
  });
  afterAll(async () => {
    await new Promise((resolve) => cafe.server.close(resolve));
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    lines = [];
    cafe.visits.length = 0;
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[CAFE_URL_VARIABLE] = cafe.url;
    process.env[LOG_VARIABLE] = join(dir, "log");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
    delete process.env[LOG_VARIABLE];
    delete process.env[BATCH_VARIABLE];
  });

  const project = (options: Partial<SuiteOptions> = {}) => {
    const files = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: {
    load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 4, iterations: 3 } } },
  },
});
`,
      "src/suite.ts": suite({ shift: "{ id: randomUUID() }", closing: "", afterRun: "", afterRunOptions: "", ...options }),
      "src/features/cafe.feature": FEATURE,
    };
    mkdirSync(join(dir, "log"), { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const perf = (options: Parameters<typeof runPerf>[0] = {}) =>
    runPerf({
      cwd: dir,
      environment: "load",
      formats: ["json:reports/load.json"],
      write: (line) => void lines.push(line),
      live: () => undefined,
      interrupt: new AbortController().signal,
      ...options,
    });

  const record = (): LoadSummaryRecord => JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
  const teardownLines = (): string[] => lines.filter((line) => line.startsWith("Teardown failed"));
  /** The processes that wrote a line to a log, one entry a line. */
  const noted = (log: string): string[] => {
    const file = join(dir, "log", log);
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  };

  it.each([1, 2])("builds and runs the run's own once, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project();
    expect((await perf({ workers })).exitCode).toBe(0);
    const command = String(process.pid);
    expect(noted("before-run")).toEqual([command]);
    expect(noted("after-run")).toEqual([command]);
    expect(noted("shift-built")).toEqual([command]);
    expect(noted("shift-closed")).toEqual([command]);
    // The smoke pass and every worker read the one build, and started with what BeforeRun set.
    expect(cafe.visits).toHaveLength(13);
    expect(new Set(cafe.visits.map((visit) => visit.shift)).size).toBe(1);
    expect(cafe.visits[0]?.shift).not.toBe("");
    expect(new Set(cafe.visits.map((visit) => visit.batch)).size).toBe(1);
    expect(cafe.visits[0]?.batch).not.toBe("");
    if (workers > 1) {
      expect(new Set(cafe.visits.map((visit) => visit.worker))).toEqual(new Set(["", "1", "2"]));
      expect(noted("spare-built")).toEqual([command]);
      expect(noted("spare-closed")).toEqual([command]);
      const spares = cafe.visits.filter((visit) => visit.worker !== "").map((visit) => visit.spare);
      expect(new Set(spares).size).toBe(1);
      expect(spares[0]).not.toBe("");
    }
  });

  it.each([1, 2])("names a failing run fixture tear-down once, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project({ closing: `throw new Error("the shift would not close");` });
    expect((await perf({ workers })).exitCode).toBe(1);
    expect(record().iterations).toBe(12);
    expect(record().scenarios[0]?.latency.count).toBe(12);
    expect(record().teardownFailures).toStrictEqual([
      { kind: "fixture", name: "shift", scope: "run", error: expect.stringContaining("the shift would not close"), count: 1 },
    ]);
    expect(teardownLines()).toEqual([`Teardown failed · fixture "shift" (run) · the figures are complete`]);
  });

  it.each([1, 2])("names a failing AfterRun hook once, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project({ afterRun: `throw new Error("the lights stayed on");` });
    expect((await perf({ workers })).exitCode).toBe(1);
    expect(record().iterations).toBe(12);
    expect(record().teardownFailures).toStrictEqual([
      { kind: "hook", name: "AfterRun", hook: "afterRun", error: expect.stringContaining("the lights stayed on"), count: 1 },
    ]);
    expect(teardownLines()).toEqual([`Teardown failed · hook "AfterRun" · the figures are complete`]);
    expect(noted("shift-closed")).toHaveLength(1);
  });

  it("says a named AfterRun hook is the run's, with no smoke pass and no workers", { timeout: 120_000 }, async () => {
    project({ afterRun: `throw new Error("the lights stayed on");`, afterRunOptions: `{ name: "lock up" }, ` });
    expect((await perf({ workers: 2 })).exitCode).toBe(1);
    expect(record().teardownFailures).toStrictEqual([
      { kind: "hook", name: "lock up", hook: "afterRun", error: expect.stringContaining("the lights stayed on"), count: 1 },
    ]);
    expect(teardownLines()).toEqual([`Teardown failed · hook "lock up" · the figures are complete`]);
  });

  it.each([1, 2])("refuses a run fixture that is not data, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project({ shift: "{ till: new Till() }" });
    expect((await perf({ workers })).exitCode).toBe(1);
    expect(lines.join("\n")).toContain('AM2535: The run fixture "shift" of "root" returned something that is not data');
    expect(noted("shift-built")).toHaveLength(1);
    expect(cafe.visits).toHaveLength(0);
  });
});
