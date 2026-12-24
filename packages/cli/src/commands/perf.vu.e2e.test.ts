import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runPerf } from "./perf";
import { runFeatures } from "./run";

/**
 * The `vu` scope under a load (performance-mode PF15), counted where it shows: at a café that signs users in and out.
 * Every request says which worker process made it (`0` is the command's own, which runs the smoke pass).
 */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-vu");

interface Session {
  readonly id: string;
  readonly worker: string;
  reads: number;
  signedOut: number;
}

const startCafe = async () => {
  let sessions: Session[] = [];
  /** The sign-ins to refuse, by their place in the order they arrive, from 1. */
  let refused = new Set<number>();
  let signOutStatus = 204;
  let attempts = 0;
  const server: Server = createServer((request, response) => {
    const worker = String(request.headers["x-worker"]);
    const send = (status: number, body?: unknown): void => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    if (request.method === "POST" && request.url === "/sessions") {
      attempts += 1;
      if (refused.has(attempts)) return send(503, { error: "busy" });
      const session = { id: `session-${attempts}`, worker, reads: 0, signedOut: 0 };
      sessions.push(session);
      return send(201, { id: session.id });
    }
    const session = sessions.find((each) => request.url?.endsWith(`/${each.id}`));
    if (session === undefined) return send(404, {});
    if (request.method === "DELETE") {
      session.signedOut += 1;
      return send(signOutStatus);
    }
    session.reads += 1;
    return send(200, { items: ["espresso"] });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    sessions: (): readonly Session[] => sessions,
    attempts: () => attempts,
    reset: (options: { refuse?: number[]; signOut?: number } = {}) => {
      sessions = [];
      attempts = 0;
      refused = new Set(options.refuse);
      signOutStatus = options.signOut ?? 204;
    },
  };
};

const suite = `import { defineSuite, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  fixtures({ fixture, layers }) {
    return layers(
      { http: httpClient(() => ({ baseUrl: process.env.PERF_TEST_CAFE as string }), { scope: "worker" }) },
      {
        session: fixture(
          async ({ http, cleanup, ensure }) => {
            const cafe = http.header("x-worker", process.env.AUTOMETA_WORKER ?? "0");
            const signedIn = await cafe.route("sessions").returns<{ id: string }>().post();
            ensure(signedIn.status).toBe(201);
            const { id } = signedIn.data;
            cleanup.add("sign out", async () => {
              ensure((await cafe.route("sessions", id).delete()).status).toBe(204);
            });
            return { id, cafe };
          },
          { scope: "vu" }
        ),
      }
    );
  },
});
const { Given, When } = root;

Given("Maya is signed in", { perf: "setup" }, ({ app }) => {
  void app.session.id;
});
When("Maya reads the menu", async ({ app, ensure }) => {
  ensure((await app.session.cafe.route("menu", app.session.id).get()).status).toBe(200);
});
let visits = 0;
// The third visit of a process goes to an origin the load does not list; the first is the smoke pass's.
When("Maya later pays elsewhere", async () => {
  visits += 1;
  if (visits === 3) await fetch("http://127.0.0.1:9/pay");
});
// Worker 2 falls over once its user is well into the load.
When("worker 2 later falls over", async () => {
  visits += 1;
  if (process.env.AUTOMETA_WORKER === "2" && visits === 3) process.exit(3);
});
`;

const FEATURE = `Feature: The café under load

  @perf
  Scenario: Read the menu
    Given Maya is signed in
    When Maya reads the menu
`;

describe("vu fixtures", () => {
  let cafe: Awaited<ReturnType<typeof startCafe>>;
  let dir = "";
  let counter = 0;
  let lines: string[] = [];
  let liveLines: string[] = [];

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
    liveLines = [];
    cafe.reset();
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[CAFE_URL_VARIABLE] = cafe.url;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
  });

  const project = (perf: string, feature = FEATURE) => {
    const files = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], ${perf} } } },
});
`,
      "src/suite.ts": suite,
      "src/features/cafe.feature": feature,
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
      write: (line) => void lines.push(line),
      live: (line) => void liveLines.push(line),
      interrupt: new AbortController().signal,
      ...options,
    });

  /** How many sessions each worker process signed in. */
  const signedInBy = (): Record<string, number> =>
    cafe.sessions().reduce<Record<string, number>>((by, { worker }) => ({ ...by, [worker]: (by[worker] ?? 0) + 1 }), {});
  const signOuts = (): number[] => cafe.sessions().map((session) => session.signedOut);
  /** How often each session read the menu. */
  const reads = (): number[] => cafe.sessions().map((session) => session.reads).sort((a, b) => a - b);

  it("signs each virtual user of two workers in once, and out when the load ends", { timeout: 120_000 }, async () => {
    project(`model: { kind: "closed", vus: 4, iterations: 3 }`);
    expect((await perf({ workers: 2 })).exitCode).toBe(0);
    // Two users in each worker, and the smoke pass's one in the command's process.
    expect(signedInBy()).toEqual({ "0": 1, "1": 2, "2": 2 });
    expect(signOuts()).toEqual([1, 1, 1, 1, 1]);
    // Each user kept its session for its three iterations; the smoke pass had one.
    expect(reads()).toEqual([1, 3, 3, 3, 3]);
  });

  it("gives two users of one process a session each, kept from the warm-up into the measured load", { timeout: 60_000 }, async () => {
    project(`model: { kind: "closed", vus: 2, iterations: 3 }, warmUp: "200ms"`);
    expect((await perf()).exitCode).toBe(0);
    expect(cafe.sessions()).toHaveLength(3);
    expect(signOuts()).toEqual([1, 1, 1]);
  });

  it("gives each group's users their own", { timeout: 60_000 }, async () => {
    project(
      `groups: { morning: { select: "@perf", model: { kind: "closed", vus: 1, iterations: 2 } }, evening: { select: "@evening", model: { kind: "closed", vus: 1, iterations: 2 } } }`
    );
    writeFileSync(
      join(dir, "src/features/evening.feature"),
      `Feature: The café in the evening

  @perf @evening
  Scenario: Read the menu late
    Given Maya is signed in
    When Maya reads the menu
`,
      "utf8"
    );
    writeFileSync(join(dir, "src/features/cafe.feature"), FEATURE.replace("@perf", "@perf @morning"), "utf8");
    writeFileSync(
      join(dir, "autometa.config.ts"),
      `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], groups: {
    morning: { select: "@morning", model: { kind: "closed", vus: 1, iterations: 2 } },
    evening: { select: "@evening", model: { kind: "closed", vus: 1, iterations: 2 } },
  } } } },
});
`,
      "utf8"
    );
    expect((await perf()).exitCode).toBe(0);
    // The smoke pass, and user 1 of each group.
    expect(cafe.sessions()).toHaveLength(3);
    expect(signOuts()).toEqual([1, 1, 1]);
  });

  it("fails the iteration a sign-in fails in, and signs that user in again in its next", { timeout: 60_000 }, async () => {
    // The first sign-in is the smoke pass's; the second is the user's first iteration.
    cafe.reset({ refuse: [2] });
    project(`model: { kind: "closed", vus: 1, iterations: 3 }, thresholds: { run: { errorRate: "< 50%" } }`);
    expect((await perf()).exitCode).toBe(0);
    expect(cafe.attempts()).toBe(3);
    expect(cafe.sessions()).toHaveLength(2);
    expect(signOuts()).toEqual([1, 1]);
    expect(reads()).toEqual([1, 2]);
    expect(lines).toContain("  ✓ run errorRate < 50%  (33.3%)");
  });

  const stops: readonly (readonly [string, string, number, number])[] = [
    [
      "a threshold's stopOnFail",
      `model: { kind: "closed", vus: 2, duration: "20s", pacing: "10ms" }, thresholds: { run: { p95: { below: "0.001ms", stopOnFail: { delay: "1ms", hold: "1s" } } } }`,
      1,
      8,
    ],
    ["a threshold's stopOnFail, over two workers", `model: { kind: "closed", vus: 4, duration: "20s", pacing: "10ms" }, thresholds: { run: { p95: { below: "0.001ms", stopOnFail: { delay: "1ms", hold: "1s" } } } }`, 2, 8],
    ["the duration limit", `limits: { duration: "1s" }, model: { kind: "closed", vus: 2, iterations: 100000 }`, 1, 1],
    ["the duration limit, over two workers", `limits: { duration: "1s" }, model: { kind: "closed", vus: 4, iterations: 100000 }`, 2, 1],
  ];

  it.each(stops)("signs every user out when the load is stopped by %s", { timeout: 120_000 }, async (_, block, workers, code) => {
    project(block);
    expect((await perf({ workers })).exitCode).toBe(code);
    expect(cafe.sessions()).toHaveLength(workers === 1 ? 3 : 5);
    expect(signOuts()).toEqual(cafe.sessions().map(() => 1));
  });

  it.each([1, 2])("signs every user out on Ctrl-C, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project(`model: { kind: "closed", vus: ${workers * 2}, duration: "60s", pacing: "10ms" }`);
    const interrupt = new AbortController();
    const started = Date.now();
    const poll = setInterval(() => {
      const inLoad = cafe.sessions().filter((session) => session.reads > 1).length;
      if (inLoad === workers * 2 || Date.now() - started > 60_000) interrupt.abort();
    }, 20);
    try {
      expect((await perf({ workers, interrupt: interrupt.signal })).exitCode).toBe(130);
    } finally {
      clearInterval(poll);
    }
    expect(cafe.sessions()).toHaveLength(workers * 2 + 1);
    expect(signOuts()).toEqual(cafe.sessions().map(() => 1));
  });

  it("signs every user out when a request to an unlisted origin stops the load", { timeout: 60_000 }, async () => {
    project(`model: { kind: "closed", vus: 2, iterations: 20 }`, `${FEATURE}    And Maya later pays elsewhere\n`);
    await expect(perf()).rejects.toMatchObject({ code: "AM3601" });
    expect(cafe.sessions()).toHaveLength(3);
    expect(signOuts()).toEqual([1, 1, 1]);
  });

  it("signs out the users of the workers that are left when one is lost", { timeout: 120_000 }, async () => {
    project(`model: { kind: "closed", vus: 4, iterations: 20, pacing: "20ms" }`, `${FEATURE}    And worker 2 later falls over\n`);
    expect((await perf({ workers: 2 })).exitCode).toBe(1);
    const left = cafe.sessions().filter((session) => session.worker !== "2");
    expect(left.map((session) => session.signedOut)).toEqual([1, 1, 1]);
    // The lost worker's users went with its process.
    expect(cafe.sessions().filter((session) => session.worker === "2").every((session) => session.signedOut === 0)).toBe(true);
  });

  it("reports a sign-out that fails as a worker fixture's teardown is, after trying every user's", { timeout: 60_000 }, async () => {
    cafe.reset({ signOut: 500 });
    project(`model: { kind: "closed", vus: 2, iterations: 2 }`);
    expect((await perf()).exitCode).toBe(1);
    expect(lines.join("\n")).toContain('Teardown failed · fixture "session" (vu) · 2 users · and the smoke pass');
    expect(signOuts()).toEqual([1, 1, 1]);
  });

  it.each([1, 2])("behaves as worker on a run that is not a load, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project(`model: { kind: "closed", vus: 2, iterations: 1 }`);
    // Two files, so that each of two workers has one; each holds two scenarios.
    for (const name of ["cafe", "takeaway"]) {
      writeFileSync(
        join(dir, `src/features/${name}.feature`),
        `Feature: ${name}
  Scenario: first
    Given Maya is signed in
    When Maya reads the menu
  Scenario: second
    Given Maya is signed in
    When Maya reads the menu
`,
        "utf8"
      );
    }
    const summary = await runFeatures({ cwd: dir, mode: "standalone", workers });
    expect(summary).toMatchObject({ failed: 0, passed: 4 });
    // One for each process that ran a scenario, shared by all of its scenarios, and signed out once.
    expect(cafe.sessions().length).toBeGreaterThanOrEqual(1);
    expect(cafe.sessions().length).toBeLessThanOrEqual(workers);
    expect(signOuts()).toEqual(cafe.sessions().map(() => 1));
    expect(reads().reduce((sum, each) => sum + each, 0)).toBe(4);
  });
});
