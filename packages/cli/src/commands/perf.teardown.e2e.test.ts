import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { LoadSummaryRecord } from "@autometa/messages";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runPerf } from "./perf";

/**
 * A tear-down that fails after a load (performance-mode PF15): the load ran, so its figures are printed and recorded, the
 * failure is named beside them, and the command exits 1. The café here lets users in and will not let them out.
 */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";
const TOKEN_VARIABLE = "CAFE_TOKEN";
const TOKEN = "maya-till-token-77310";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-teardown");

const startCafe = async () => {
  let signOutStatus = 500;
  let menuStatus = 200;
  let signOuts = 0;
  let menuReads = 0;
  let next = 0;
  const server: Server = createServer((request, response) => {
    const send = (status: number, body?: unknown): void => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/sessions") return send(201, { id: `session-${++next}` });
    if (request.method === "DELETE") {
      signOuts += 1;
      return send(signOutStatus);
    }
    menuReads += 1;
    return send(menuStatus, { items: ["espresso"] });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    signOuts: () => signOuts,
    menuReads: () => menuReads,
    reset: (options: { signOut?: number; menu?: number } = {}) => {
      signOutStatus = options.signOut ?? 500;
      menuStatus = options.menu ?? 200;
      signOuts = 0;
      menuReads = 0;
      next = 0;
    },
  };
};

const SIGN_OUT = `ensure((await http.route("sessions", id).delete()).status).toBe(204);`;

/** Fixtures of the other scopes, each with a cleanup that fails; the scenario's fails every third time it is built. */
const OTHER_FIXTURES = {
  run: `oven: fixture(({ cleanup }) => (cleanup.add("cool it", () => { throw new Error("too hot"); }), 180), { scope: "run" }),`,
  feature: `board: fixture(({ cleanup }) => (cleanup.add("wipe it", () => { throw new Error("wet paint"); }), 1), { scope: "feature" }),`,
  scenario: `cup: fixture(({ cleanup }) => {
          const nth = ++cups;
          cleanup.add("wash it", () => {
            if (nth % 3 === 0) throw new Error("the cup slipped");
          });
          return nth;
        }),`,
};
const OTHER_NAMES = { run: "oven", feature: "board", scenario: "cup" };

interface SuiteOptions {
  readonly scope: "worker" | "vu";
  readonly signOut: string;
  readonly hooks: string;
  readonly step: string;
  readonly fixtures: readonly (keyof typeof OTHER_FIXTURES)[];
}

const suite = ({ scope, signOut, hooks, step, fixtures }: SuiteOptions) => `import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

let cups = 0;

export const root = defineSuite({
  env: defineEnv({ CAFE_TOKEN: e.string().secret() }),
  fixtures({ fixture, layers }) {
    return layers(
      { http: httpClient(() => ({ baseUrl: process.env.PERF_TEST_CAFE as string }), { scope: "worker" }) },
      {
        session: fixture(
          async ({ env, http, cleanup, ensure }) => {
            const signedIn = await http.route("sessions").returns<{ id: string }>().post();
            ensure(signedIn.status).toBe(201);
            const { id } = signedIn.data;
            cleanup.add("sign out", async () => {
              ${signOut}
            });
            return { id };
          },
          { scope: "${scope}" }
        ),
        ${fixtures.map((each) => OTHER_FIXTURES[each]).join("\n        ")}
      }
    );
  },
});
root.When("Maya reads the menu", async ({ app, http, ensure }) => {
  ${fixtures.map((each) => `void app.${OTHER_NAMES[each]};`).join(" ")}
  ${step}
  ensure((await http.route("menu", app.session.id).get()).status).toBe(200);
});
${hooks}
`;

const FEATURE = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When Maya reads the menu
`;

const MODEL = `model: { kind: "closed", vus: 4, iterations: 3 }`;

describe("a tear-down that fails after a load", () => {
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
    cafe.reset();
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[CAFE_URL_VARIABLE] = cafe.url;
    process.env[TOKEN_VARIABLE] = TOKEN;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
    delete process.env[TOKEN_VARIABLE];
  });

  const project = (options: Partial<SuiteOptions> & { perf?: string; features?: number } = {}) => {
    const files = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], ${options.perf ?? MODEL} } } },
});
`,
      "src/suite.ts": suite({ scope: "vu", signOut: SIGN_OUT, hooks: "", step: "", fixtures: [], ...options }),
      "src/features/cafe.feature": FEATURE,
      // A second feature of its own, with a scenario of its own, so that each feature's fixtures are built and end.
      ...(options.features === 2 ? { "src/features/takeaway.feature": FEATURE.replace("The café under load", "Takeaway") } : {}),
    };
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

  const recordText = (): string => readFileSync(join(dir, "reports/load.json"), "utf8");
  const record = (): LoadSummaryRecord => JSON.parse(recordText()) as LoadSummaryRecord;
  const teardownLines = (): string[] => lines.filter((line) => line.startsWith("Teardown failed"));
  /** The figures are whole, and the failures are said after them. */
  const expectFigures = (iterations: number): void => {
    const figures = lines.findIndex((line) => line.startsWith(`${iterations} iterations in `));
    expect(figures).toBeGreaterThan(-1);
    expect(lines.findIndex((line) => line.startsWith("Teardown failed"))).toBeGreaterThan(figures);
    expect(record().iterations).toBe(iterations);
    expect(record().scenarios[0]?.latency.count).toBe(iterations);
    expect(record().stopped).toBe(false);
    expect(record().stoppedBy).toBeUndefined();
    expect(lines.join("\n")).not.toContain("stopped the load");
  };

  // A count is of the load's own users or workers. The smoke pass is a user of its own, and with workers its process
  // is the command's own: what failed there too is said, not counted. With one process, that process carries the load.
  it.each([
    ["worker", 1, "1 worker", 1, false, 1],
    ["vu", 1, "4 users · and the smoke pass", 4, true, 5],
    ["worker", 2, "2 workers · and the smoke pass", 2, true, 3],
    ["vu", 2, "4 users · and the smoke pass", 4, true, 5],
  ] as const)(
    "keeps the figures and names a failing %s fixture, with %i worker(s)",
    { timeout: 120_000 },
    async (scope, workers, who, count, smokePass, signOuts) => {
      project({ scope });
      expect((await perf({ workers })).exitCode).toBe(1);
      expectFigures(12);
      expect(teardownLines()).toEqual([`Teardown failed · fixture "session" (${scope}) · ${who} · the figures are complete`]);
      expect(record().teardownFailures).toStrictEqual([
        {
          kind: "fixture",
          name: "session",
          scope,
          error: expect.stringContaining('cleanup "sign out" failed'),
          count,
          ...(smokePass ? { smokePass: true } : {}),
        },
      ]);
      // What failed is said under the line, too.
      expect(lines.join("\n")).toContain("Received: 500");
      // Every user was still signed out, or tried.
      expect(cafe.signOuts()).toBe(signOuts);
    }
  );

  it("exits 8 when a threshold failed as well", { timeout: 120_000 }, async () => {
    project({ perf: `${MODEL}, thresholds: { run: { p95: "< 0.001ms" } }` });
    expect((await perf({ workers: 2 })).exitCode).toBe(8);
    expectFigures(12);
    expect(teardownLines()).toHaveLength(1);
    expect(record().teardownFailures).toHaveLength(1);
  });

  it("says nothing of tear-down when it passed", { timeout: 60_000 }, async () => {
    cafe.reset({ signOut: 204 });
    project();
    expect((await perf()).exitCode).toBe(0);
    expect(teardownLines()).toEqual([]);
    expect(record()).not.toHaveProperty("teardownFailures");
  });

  it.each([1, 2])("names a failing AfterAll hook, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    cafe.reset({ signOut: 204 });
    project({ hooks: `root.AfterAll(() => {\n  throw new Error("the till would not close");\n});` });
    expect((await perf({ workers })).exitCode).toBe(1);
    expectFigures(12);
    const who = workers === 1 ? "1 worker" : "2 workers · and the smoke pass";
    expect(teardownLines()).toEqual([`Teardown failed · hook "AfterAll" · ${who} · the figures are complete`]);
    expect(record().teardownFailures).toStrictEqual([
      {
        kind: "hook",
        name: "AfterAll",
        hook: "afterAll",
        error: expect.stringContaining("the till would not close"),
        count: workers,
        ...(workers === 1 ? {} : { smokePass: true }),
      },
    ]);
  });

  it("tears down everything else when a feature hook fails first", { timeout: 60_000 }, async () => {
    project({ hooks: `root.AfterFeature(() => {\n  throw new Error("the board would not wipe");\n});` });
    expect((await perf()).exitCode).toBe(1);
    expect(cafe.signOuts()).toBe(5);
    expect(record().teardownFailures?.map(({ kind, name, count }) => ({ kind, name, count }))).toEqual([
      { kind: "fixture", name: "session", count: 4 },
      { kind: "hook", name: "AfterFeature", count: 1 },
    ]);
  });

  it.each([1, 2])("never writes a secret an error holds, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project({ signOut: "throw new Error(`the till refused the token ${env.CAFE_TOKEN}`);" });
    expect((await perf({ workers })).exitCode).toBe(1);
    expect(recordText()).not.toContain(TOKEN);
    expect(lines.join("\n")).not.toContain(TOKEN);
    expect(record().teardownFailures?.[0]).toMatchObject({ error: expect.stringContaining("‹CAFE_TOKEN›"), count: 4 });
  });

  it.each([1, 2])("still exits 130 on Ctrl-C, with the failure said, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project({ perf: `model: { kind: "closed", vus: 4, duration: "60s", pacing: "10ms" }` });
    const interrupt = new AbortController();
    const started = Date.now();
    const poll = setInterval(() => {
      if (cafe.menuReads() > 40 || Date.now() - started > 60_000) interrupt.abort();
    }, 20);
    try {
      expect((await perf({ workers, interrupt: interrupt.signal })).exitCode).toBe(130);
    } finally {
      clearInterval(poll);
    }
    expect(record().iterations).toBeGreaterThan(0);
    expect(teardownLines()).toEqual([
      `Teardown failed · fixture "session" (vu) · 4 users · and the smoke pass · the figures are complete`,
    ]);
  });

  it("says it after a warm-up iteration that failed, with no figures to speak of", { timeout: 60_000 }, async () => {
    cafe.reset({ menu: 500 });
    project();
    expect((await perf()).exitCode).toBe(1);
    expect(lines.join("\n")).toContain("The load did not start");
    expect(teardownLines()).toEqual([`Teardown failed · fixture "session" (vu) · the smoke pass only`]);
  });

  it.each([1, 2])(
    "keeps the figures when a tear-down reaches an origin the load does not list, with %i worker(s)",
    { timeout: 120_000 },
    async (workers) => {
      project({ signOut: `await fetch("http://127.0.0.1:9/gone");` });
      await expect(perf({ workers })).rejects.toMatchObject({ code: "AM3601" });
      expectFigures(12);
      expect(record().teardownFailures?.[0]).toMatchObject({ name: "session", error: expect.stringContaining("AM3601"), count: 4 });
    }
  );

  it("carries on when a worker dies as it tears down, and says which", { timeout: 120_000 }, async () => {
    // Worker 1 is still running its iterations when worker 2 dies: told to stop, it would run fewer.
    project({
      signOut: `if (process.env.AUTOMETA_WORKER === "2") process.exit(3);\n${SIGN_OUT}`,
      step: `if (process.env.AUTOMETA_WORKER === "1") await new Promise((resolve) => setTimeout(resolve, 200));`,
    });
    cafe.reset({ signOut: 204 });
    expect((await perf({ workers: 2 })).exitCode).toBe(1);
    expectFigures(12);
    expect(teardownLines()).toEqual([`Teardown failed · worker 2 · the figures are complete`]);
    expect(record().teardownFailures).toStrictEqual([
      { kind: "worker", worker: 2, error: expect.stringContaining("ended while it tore down"), count: 1 },
    ]);
    expect(existsSync(join(dir, "reports/load.json"))).toBe(true);
  });

  it("does not call the figures complete beside a worker lost with its share", { timeout: 120_000 }, async () => {
    project({ step: `if (process.env.AUTOMETA_WORKER === "2") process.exit(3);` });
    expect((await perf({ workers: 2 })).exitCode).toBe(1);
    expect(lines.join("\n")).toContain("Worker 2 stopped the load");
    expect(teardownLines()).not.toEqual([]);
    for (const line of teardownLines()) expect(line).not.toContain("complete");
  });

  it.each([1, 2])("names run and feature fixtures as fixtures, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    cafe.reset({ signOut: 204 });
    project({ fixtures: ["run", "feature"], features: 2 });
    expect((await perf({ workers })).exitCode).toBe(1);
    // A feature fixture is built by each process; a run fixture once for the whole load (D-221).
    const who = workers === 1 ? "1 worker" : "2 workers · and the smoke pass";
    expect(teardownLines().sort()).toEqual([
      `Teardown failed · fixture "board" (feature) · ${who} · the figures are complete`,
      `Teardown failed · fixture "oven" (run) · the figures are complete`,
    ]);
    expect(record().teardownFailures?.map((failure) => failure.kind)).toEqual(["fixture", "fixture"]);
  });

  it("counts a scenario fixture's failed cleanup in its iteration, not as a failed teardown", { timeout: 60_000 }, async () => {
    cafe.reset({ signOut: 204 });
    project({ fixtures: ["scenario"] });
    // Failed iterations, so the default errorRate bound fails.
    expect((await perf()).exitCode).toBe(8);
    expect(record().iterations).toBe(12);
    // Every third one fails: the smoke pass took the first, so four of the load's twelve.
    expect(record().scenarios[0]?.errors).toBe(4);
    expect(Object.entries(record().errors)).toEqual([[expect.stringContaining("the cup slipped"), 4]]);
    expect(teardownLines()).toEqual([]);
    expect(record()).not.toHaveProperty("teardownFailures");
  });
});
