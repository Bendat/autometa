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

const suite = (scope: "worker" | "vu", signOut: string, hooks: string) => `import { defineEnv, defineSuite, e, httpClient } from "@autometa/autometa";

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
      }
    );
  },
});
root.When("Maya reads the menu", async ({ app, http, ensure }) => {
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

  const project = (options: { scope?: "worker" | "vu"; signOut?: string; hooks?: string; perf?: string } = {}) => {
    const files = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], ${options.perf ?? MODEL} } } },
});
`,
      "src/suite.ts": suite(options.scope ?? "vu", options.signOut ?? SIGN_OUT, options.hooks ?? ""),
      "src/features/cafe.feature": FEATURE,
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

  // The smoke pass, in the command's own process, is a user and a process of its own.
  it.each([
    ["worker", 1, "1 worker", 1],
    ["vu", 1, "5 users", 5],
    ["worker", 2, "3 workers", 3],
    ["vu", 2, "5 users", 5],
  ] as const)(
    "keeps the figures and names a failing %s fixture, with %i worker(s)",
    { timeout: 120_000 },
    async (scope, workers, who, count) => {
      project({ scope });
      expect((await perf({ workers })).exitCode).toBe(1);
      expectFigures(12);
      expect(teardownLines()).toEqual([`Teardown failed · fixture "session" (${scope}) · ${who} · the figures above are complete`]);
      expect(record().teardownFailures).toEqual([
        { kind: "fixture", name: "session", scope, error: expect.stringContaining('cleanup "sign out" failed'), count },
      ]);
      // What failed is said under the line, too.
      expect(lines.join("\n")).toContain("Received: 500");
      // Every user was still signed out, or tried.
      expect(cafe.signOuts()).toBe(count);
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
    const processes = workers === 1 ? "1 worker" : "3 workers";
    expect(teardownLines()).toEqual([`Teardown failed · hook "AfterAll" · ${processes} · the figures above are complete`]);
    expect(record().teardownFailures).toEqual([
      { kind: "hook", name: "AfterAll", error: expect.stringContaining("the till would not close"), count: workers === 1 ? 1 : 3 },
    ]);
  });

  it("tears down everything else when a feature hook fails first", { timeout: 60_000 }, async () => {
    project({ hooks: `root.AfterFeature(() => {\n  throw new Error("the board would not wipe");\n});` });
    expect((await perf()).exitCode).toBe(1);
    expect(cafe.signOuts()).toBe(5);
    expect(record().teardownFailures?.map(({ kind, name, count }) => ({ kind, name, count }))).toEqual([
      { kind: "fixture", name: "session", count: 5 },
      { kind: "hook", name: "AfterFeature", count: 1 },
    ]);
  });

  it.each([1, 2])("never writes a secret an error holds, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project({ signOut: "throw new Error(`the till refused the token ${env.CAFE_TOKEN}`);" });
    expect((await perf({ workers })).exitCode).toBe(1);
    expect(recordText()).not.toContain(TOKEN);
    expect(lines.join("\n")).not.toContain(TOKEN);
    expect(record().teardownFailures?.[0]).toMatchObject({ error: expect.stringContaining("‹CAFE_TOKEN›"), count: 5 });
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
    expect(teardownLines()).toEqual([`Teardown failed · fixture "session" (vu) · 5 users · the figures above are complete`]);
  });

  it("says it after a warm-up iteration that failed, with no figures to speak of", { timeout: 60_000 }, async () => {
    cafe.reset({ menu: 500 });
    project();
    expect((await perf()).exitCode).toBe(1);
    expect(lines.join("\n")).toContain("The load did not start");
    expect(teardownLines()).toEqual([`Teardown failed · fixture "session" (vu) · 1 user`]);
  });

  it.each([1, 2])(
    "keeps the figures when a tear-down reaches an origin the load does not list, with %i worker(s)",
    { timeout: 120_000 },
    async (workers) => {
      project({ signOut: `await fetch("http://127.0.0.1:9/gone");` });
      await expect(perf({ workers })).rejects.toMatchObject({ code: "AM3601" });
      expectFigures(12);
      expect(record().teardownFailures?.[0]).toMatchObject({ name: "session", error: expect.stringContaining("AM3601"), count: 5 });
    }
  );

  it("is a lost worker when one dies as it tears down, and keeps what it measured", { timeout: 120_000 }, async () => {
    project({ signOut: `if (process.env.AUTOMETA_WORKER === "2") process.exit(3);` });
    expect((await perf({ workers: 2 })).exitCode).toBe(1);
    expect(record().iterations).toBe(12);
    expect(record().stoppedBy).toEqual({ worker: 2, error: expect.stringContaining("ended while it tore down") });
    expect(existsSync(join(dir, "reports/load.json"))).toBe(true);
  });
});
