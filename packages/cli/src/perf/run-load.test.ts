import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { resolveProjectCacheDir, resolveProjectRoot } from "@autometa/project";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { loadExecutorConfig } from "../loaders/config";
import { registerFeatures } from "../runtime/standalone-features";
import { createLoadRuntime } from "./load-runtime";
import { runLoad, warmUpModel } from "./run-load";
import { stepDefinitionsOf } from "./step-definitions";
import { summaryLines } from "./summary";
import { TIMER_SLACK_MS } from "./__tests__/timing";

/** Where the project under load reads the café's URL. */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-run-load");

/**
 * A small café on a loopback port the system picks: the only target these tests load. Every fifth order is refused
 * with a 503, so a load has failures to group, while the first order (the smoke gate's) succeeds.
 */
const startCafe = async (): Promise<{ server: Server; url: string; menuReads: () => number }> => {
  let orders = 0;
  let menuReads = 0;
  const server = createServer((request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (request.method === "GET" && request.url === "/menu") {
      menuReads += 1;
      return send(200, { items: ["espresso", "latte"] });
    }
    if (request.method === "POST" && request.url === "/orders") {
      orders += 1;
      return orders % 5 === 0 ? send(503, { error: "busy" }) : send(201, { id: `order-${orders}` });
    }
    if (request.method === "GET" && request.url?.startsWith("/orders/")) return send(200, { id: request.url.slice(8) });
    return send(404, {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, menuReads: () => menuReads };
};

const suite = `import { defineSuite, httpClient, slot } from "@autometa/autometa";

export const root = defineSuite({
  state: { order: slot<string>(), drinks: slot<number>() },
  fixtures() {
    return { http: httpClient(() => ({ baseUrl: process.env.PERF_TEST_CAFE as string }), { scope: "worker" }) };
  },
});
const { Given, When, Then } = root;

Given("the café is open", { perf: "setup" }, async ({ http, ensure }) => {
  ensure((await http.route("menu").get()).status).toBe(200);
});
When("I read the menu", async ({ http, state, ensure }) => {
  const menu = await http.route("menu").returns<{ items: string[] }>().get();
  ensure(menu.status).toBe(200);
  state.drinks = menu.data.items.length;
});
Then("the menu lists drinks", ({ state, ensure }) => {
  ensure(state.drinks).toBeGreaterThan(0);
});
When("I order an espresso", async ({ http, state, ensure }) => {
  const order = await http.route("orders").data({ drink: "espresso" }).returns<{ id: string }>().post();
  ensure(order.status).toBe(201);
  state.order = order.data.id;
});
Then("the order can be looked up", async ({ http, state, ensure }) => {
  ensure((await http.route("orders", state.order).get()).status).toBe(200);
});
Then("the café is closed", ({ ensure }) => {
  ensure("open").toBe("closed");
});
`;

const write = (dir: string, files: Record<string, string>): void => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
};

describe("a load that sends its figures away", () => {
  it("is refused with a live line or checks of its own, which would read only the second just sent", async () => {
    // Nothing is loaded: the options are refused before the load's scenarios are read.
    const load = {} as Parameters<typeof runLoad>[0]["load"];
    const onWindow = () => undefined;
    await expect(runLoad({ load, onWindow, onTick: () => undefined })).rejects.toThrow(RangeError);
    await expect(runLoad({ load, onWindow, watch: { everyMs: 1000, check: () => undefined } })).rejects.toThrow(
      "onWindow cannot be combined with onTick or watch"
    );
  });
});

describe("a warm-up's model", () => {
  it("is a closed model's users for the warm-up, and an open model's stages cut there", () => {
    expect(warmUpModel({ kind: "closed", vus: 4, iterations: 10, pacingMs: 50 }, 5000)).toEqual({ kind: "closed", vus: 4, durationMs: 5000, pacingMs: 50 });
    expect(
      warmUpModel(
        {
          kind: "open",
          maxVus: 10,
          stages: [
            { durationMs: 1000, from: 0, to: 20 },
            { durationMs: 4000, from: 20, to: 20 },
          ],
        },
        500
      )
    ).toEqual({ kind: "open", maxVus: 10, stages: [{ durationMs: 500, from: 0, to: 10 }] });
  });

  it("holds an open model's last rate for a warm-up longer than its stages", () => {
    // A 3 s warm-up of a 2 s ramp: it ramps as the load would, then keeps to the rate it reached for the last second.
    expect(
      warmUpModel(
        {
          kind: "open",
          maxVus: 10,
          stages: [
            { durationMs: 1000, from: 0, to: 20 },
            { durationMs: 1000, from: 20, to: 40 },
          ],
        },
        3000
      )
    ).toEqual({
      kind: "open",
      maxVus: 10,
      stages: [
        { durationMs: 1000, from: 0, to: 20 },
        { durationMs: 1000, from: 20, to: 40 },
        { durationMs: 1000, from: 40, to: 40 },
      ],
    });
  });
});

describe("a load through the real executor", () => {
  let cafe: Awaited<ReturnType<typeof startCafe>>;
  let dir = "";
  let counter = 0;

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

  /** Writes a project whose feature is `feature`, and registers it with a load runtime. */
  const register = async (feature: string) => {
    write(dir, {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, test: { tagFilter: "@perf" } },
});
`,
      "src/suite.ts": suite,
      "src/features/cafe.feature": feature,
    });
    const { resolved, config, filePath } = await loadExecutorConfig(dir, {});
    const projectRoot = resolveProjectRoot(filePath);
    const load = createLoadRuntime();
    const registered = await registerFeatures({
      cwd: dir,
      projectRoot,
      cacheDir: resolveProjectCacheDir(projectRoot),
      config,
      configPath: filePath,
      executorConfig: resolved.config,
      environment: resolved.environment,
      featureFiles: [join(dir, "src", "features", "cafe.feature")],
      runtime: load.runtime,
    });
    return { load, definitionOf: stepDefinitionsOf(registered.plans) };
  };

  it("runs the tagged scenarios as a closed load and measures each step and call", { timeout: 60_000 }, async () => {
    const { load, definitionOf } = await register(`Feature: The café under load

  @perf
  Scenario: Read the menu
    Given the café is open
    When I read the menu
    Then the menu lists drinks

  @perf
  Scenario: Order a drink
    When I order an espresso
    Then the order can be looked up

  Scenario: Not in the load
    Then the café is closed
`);
    expect(load.scenarios().map((s) => s.name)).toEqual(["Read the menu", "Order a drink"]);

    const outcome = await runLoad({ load, definitionOf, model: { kind: "closed", vus: 4, iterations: 10 } });
    if (outcome.kind !== "ran") throw new Error("the smoke gate failed");
    const { figures } = outcome;
    expect(outcome.iterations).toBe(40);
    const scenarios = Object.fromEntries(figures.scenarios.map((s) => [s.scenario, s]));
    const read = scenarios["The café under load › Read the menu"];
    const order = scenarios["The café under load › Order a drink"];
    expect((read?.latency.count ?? 0) + (order?.latency.count ?? 0)).toBe(40);
    expect(read?.errors).toBe(0);
    // Every fifth order is a 503; the smoke gate took the first.
    expect(order?.errors).toBeGreaterThan(0);

    // Every step is timed. The Given's definition says it is set-up: marked, and its call is not an operation.
    expect(figures.steps.map((s) => `${s.keyword} ${s.text}${s.setUp ? " (set-up)" : ""}`).sort()).toEqual([
      "Given the café is open (set-up)",
      "Then the menu lists drinks",
      "Then the order can be looked up",
      "When I order an espresso",
      "When I read the menu",
    ]);

    // Without a spec, calls are tabled by the step that made them.
    const operations = Object.fromEntries(figures.operations.map((o) => [o.key, o]));
    expect(Object.keys(operations).sort()).toEqual([
      "Then the order can be looked up › GET",
      "When I order an espresso › POST",
      "When I read the menu › GET",
    ]);
    expect(operations["When I order an espresso › POST"]?.outcomes["503"]).toBe(order?.errors);
    expect(figures.unattributed).toBe(0);
    expect(Object.keys(figures.errors)).toEqual([
      expect.stringContaining("Order a drink › When I order an espresso: "),
    ]);

    const lines = summaryLines(outcome);
    expect(lines[0]).toMatch(/^40 iterations in /u);
    expect(lines).toContain("HTTP operations");
    expect(lines).toContain("    Given the café is open  (set-up)");
  });

  it("runs the model unmeasured for its warm-up, then measures the load from a fresh start", { timeout: 60_000 }, async () => {
    const { load } = await register(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const before = cafe.menuReads();
    const outcome = await runLoad({ load, warmUpMs: 200, model: { kind: "closed", vus: 2, iterations: 3 } });
    if (outcome.kind !== "ran") throw new Error("the smoke gate failed");
    expect(outcome.iterations).toBe(6);
    expect(outcome.figures.scenarios[0]?.latency.count).toBe(6);
    // The smoke iteration, the six measured ones, and the warm-up's.
    expect(cafe.menuReads() - before).toBeGreaterThan(7);
  });

  it("says as each phase starts, the warm-up only when there is one", { timeout: 60_000 }, async () => {
    const { load } = await register(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const phases: string[] = [];
    await runLoad({ load, warmUpMs: 50, model: { kind: "closed", vus: 1, iterations: 1 }, onPhase: (phase) => void phases.push(phase) });
    expect(phases).toEqual(["set-up", "smoke", "warm-up", "load", "tear-down"]);
  });

  it("runs a worker's share: no smoke gate, and its figures sent a second at a time", { timeout: 60_000 }, async () => {
    const { load } = await register(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const phases: string[] = [];
    const windows: { iterations: number; reads: number; arrived: number; dropped: number }[] = [];
    const started = performance.now();
    const outcome = await runLoad({
      load,
      smoke: false,
      // Long enough that two one-a-second windows fall inside it with a second to spare.
      model: { kind: "closed", vus: 1, durationMs: 3300, pacingMs: 100 },
      onPhase: (phase) => void phases.push(phase),
      onWindow: (window) =>
        void windows.push({
          iterations: window.iterations,
          reads: window.figures.scenarios[0]?.latency.count ?? 0,
          arrived: window.arrivals?.arrived ?? 0,
          dropped: window.arrivals?.dropped ?? 0,
        }),
    });
    if (outcome.kind !== "ran") throw new Error("the smoke gate ran");
    expect(phases).toEqual(["set-up", "load", "tear-down"]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(3300 - TIMER_SLACK_MS);
    // Each second's figures went to onWindow and were forgotten; the outcome holds only what came after the last one.
    expect(windows.length).toBeGreaterThanOrEqual(2);
    const sent = windows.reduce((sum, window) => sum + window.reads, 0);
    const ran = windows.reduce((sum, window) => sum + window.iterations, 0) + outcome.iterations;
    expect(sent + (outcome.figures.scenarios[0]?.latency.count ?? 0)).toBe(ran);
    // Every one of the 33 slots due is accounted for once: sent with a window, or in the outcome, which holds only those
    // after the last window as its figures do. Each ran, or a machine too slow for it dropped it.
    const arrived = windows.reduce((sum, window) => sum + window.arrived, 0) + (outcome.arrivals?.arrived ?? 0);
    const dropped = windows.reduce((sum, window) => sum + window.dropped, 0) + (outcome.arrivals?.dropped ?? 0);
    expect(arrived).toBe(33);
    expect(ran + dropped).toBe(33);
    expect(outcome.arrivals?.arrived).toBeLessThan(33);
  });

  it("runs an open load on its schedule", { timeout: 60_000 }, async () => {
    const { load } = await register(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
    Then the menu lists drinks
`);
    const before = cafe.menuReads();
    // As many users as arrivals: none can be dropped, however slowly the machine answers.
    const outcome = await runLoad({
      load,
      model: { kind: "open", stages: [{ durationMs: 500, from: 40, to: 40 }], maxVus: 20 },
    });
    if (outcome.kind !== "ran") throw new Error("the smoke gate failed");
    expect(outcome.arrivals).toEqual({ arrived: 20, dropped: 0 });
    expect(outcome.iterations).toBe(20);
    // Each arrival reached the café, after the smoke pass's one.
    expect(cafe.menuReads() - before).toBe(21);
    expect(outcome.wallMs).toBeGreaterThanOrEqual(475);
  });

  it("does not start the load when a scenario fails its warm-up iteration", { timeout: 60_000 }, async () => {
    const { load } = await register(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu

  @perf
  Scenario: Closed for the day
    Then the café is closed
`);
    const iterate = vi.spyOn(load, "iterate");
    const outcome = await runLoad({ load, model: { kind: "closed", vus: 2, iterations: 5 } });
    expect(outcome.kind).toBe("smoke-failed");
    if (outcome.kind !== "smoke-failed") return;
    expect(outcome.failures.map((f) => f.scenario)).toEqual(["The café under load › Closed for the day"]);
    // Only the two warm-up iterations ran.
    expect(iterate).toHaveBeenCalledTimes(2);
  });
});
