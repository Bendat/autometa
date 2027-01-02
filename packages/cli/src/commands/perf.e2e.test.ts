import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { LOAD_SUMMARY_MEDIA_TYPE, LOAD_SUMMARY_SCHEMA, RUN_MEDIA_TYPE, type LoadSummaryRecord } from "@autometa/messages";
import { installedTransport } from "@autometa/http/internal";
import { validateRecord } from "@autometa/messages/testing";
import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AM3610 } from "../perf/groups";
import { LatencyHistogram } from "../perf/histogram";
import { AM3601 } from "../perf/targets";
import { AM3603, AM3605, AM3607, registerPerfCommand, runPerf } from "./perf";
import { UsageError } from "./run";

/** Where the project under load reads the café's URL, and the URL of a service the load does not list. */
const CAFE_URL_VARIABLE = "PERF_TEST_CAFE";
const ELSEWHERE_URL_VARIABLE = "PERF_TEST_ELSEWHERE";
/** A secret by `reporting.redact`: made up, for this test. */
const TILL_CODE_VARIABLE = "CAFE_TILL_CODE";
/** Where the suite below hangs on a ticker: `set-up`, `worker set-up` (a worker's alone), or none. */
const HANG_VARIABLE = "PERF_TEST_HANG";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "perf-command");

/**
 * Counts what reaches it: the café on one loopback port, "elsewhere" on another. `/moved` redirects to where `movedTo`
 * says.
 */
const startServer = async (
  movedTo?: () => string
): Promise<{ server: Server; url: string; hits: () => number; agents: () => Set<string>; streaming: () => number }> => {
  let hits = 0;
  // The ticker responses still streaming: one a load abandoned is closed once the load has let it go.
  let streaming = 0;
  // Node's fetch sends "user-agent: node"; undici's request() sends none: what each request came by.
  const agents = new Set<string>();
  const server = createServer((request, response) => {
    hits += 1;
    agents.add(request.headers["user-agent"] ?? "(none)");
    if (request.url === "/ticker") {
      // A response that streams and never ends.
      response.writeHead(200, { "content-type": "text/plain" });
      const beat = setInterval(() => response.write("."), 20);
      streaming += 1;
      response.on("close", () => {
        clearInterval(beat);
        streaming -= 1;
      });
      return;
    }
    if (request.url === "/moved" && movedTo) {
      response.writeHead(302, { location: movedTo() });
      response.end();
      return;
    }
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ items: ["espresso"] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits: () => hits,
    agents: () => agents,
    streaming: () => streaming,
  };
};

const suite = `import { defineSuite, HTTP, httpClient } from "@autometa/autometa";

export const root = defineSuite({
  fixtures() {
    return { http: httpClient(() => ({ baseUrl: process.env.PERF_TEST_CAFE as string }), { scope: "worker" }) };
  },
});
const { When, Then } = root;

// Set-up that hangs on a response that streams and never ends: everywhere, or in a worker alone.
root.BeforeFeature(async () => {
  const hang = process.env.PERF_TEST_HANG;
  if (hang === "set-up" || (hang === "worker set-up" && process.env.AUTOMETA_PERF_WORKER !== undefined)) {
    await (await fetch(process.env.PERF_TEST_CAFE + "/ticker")).text();
  }
});

When("I read the menu", async ({ http, ensure }) => {
  ensure((await http.route("menu").get()).status).toBe(200);
});
let tills = 0;
When("I use a flaky till", ({ ensure }) => {
  tills += 1;
  ensure(tills === 1 || tills % 2 === 1).toBe(true);
});
// Worker 2 of a load is slow: a load over two workers has one fast half and one slow half.
When("I read the menu, slowly in worker 2", async ({ http, ensure }) => {
  if (process.env.AUTOMETA_WORKER === "2") await new Promise((resolve) => setTimeout(resolve, 1200));
  ensure((await http.route("menu").get()).status).toBe(200);
});
let served = 0;
// Worker 2 of a load falls over on its third iteration.
When("I read the menu until worker 2 falls over", async ({ http, ensure }) => {
  served += 1;
  if (process.env.AUTOMETA_WORKER === "2" && served === 3) process.exit(3);
  ensure((await http.route("menu").get()).status).toBe(200);
});
let payments = 0;
// The first payment of a process goes to the café, the rest elsewhere: the main process's smoke iteration passes, and a
// worker's second iteration is the one refused.
When("I sometimes pay elsewhere", async ({ http, ensure }) => {
  payments += 1;
  const url = payments === 1 ? process.env.PERF_TEST_CAFE + "/menu" : process.env.PERF_TEST_ELSEWHERE + "/pay";
  ensure((await (payments === 1 ? http.route("menu").get() : fetch(url))).status).toBe(200);
});
When("I pay elsewhere", async ({ ensure }) => {
  ensure((await fetch(process.env.PERF_TEST_ELSEWHERE + "/pay")).status).toBe(200);
});
When("I order where the till has moved", async ({ http, ensure }) => {
  ensure((await http.route("moved").get()).status).toBe(200);
});
When("I fetch where the till has moved", async ({ ensure }) => {
  ensure((await fetch(process.env.PERF_TEST_CAFE + "/moved")).status).toBe(200);
});
When("I read the menu, slowly", async ({ http, ensure }) => {
  await new Promise((resolve) => setTimeout(resolve, 400));
  ensure((await http.route("menu").get()).status).toBe(200);
});
let waits = 0;
// After the untimed run, the till never opens: every timed iteration waits for ever.
let watches = 0;
// The smoke pass reads the menu; every iteration after it watches a response that streams and never ends, through a
// client of the step's own: no scope cancels its calls as it ends, so only the command's end lets it go.
When("I watch a ticker that never ends", async () => {
  watches += 1;
  await HTTP.create({ baseUrl: process.env.PERF_TEST_CAFE as string }).route(watches > 1 ? "ticker" : "menu").get();
});
let fetches = 0;
// As the ticker above, through the global fetch: the load's own client is not what sends it.
When("I fetch a ticker that never ends", async () => {
  fetches += 1;
  const response = await fetch(process.env.PERF_TEST_CAFE + (fetches > 1 ? "/ticker" : "/menu"));
  await response.text();
});
When("I pay with till {word}", () => undefined);
// From the first iteration, the smoke pass's: it reads a ticker that never ends.
When("I read a ticker from the start", async () => {
  await (await fetch(process.env.PERF_TEST_CAFE + "/ticker")).text();
});
When("I wait at a till that never opens", async () => {
  waits += 1;
  if (waits > 1) await new Promise(() => undefined);
});
let jams = 0;
// Each iteration takes 50 ms; worker 2 jams its whole process after 25 of them, so it says nothing more.
When("I use the till, which jams in worker 2", async () => {
  jams += 1;
  await new Promise((resolve) => setTimeout(resolve, 50));
  if (process.env.AUTOMETA_WORKER === "2" && jams > 25) for (;;);
});
Then("the café is closed", ({ ensure }) => {
  ensure("open").toBe("closed");
});
`;

/** `promise`, or a rejection once `ms` have passed: a hang fails the test rather than timing it out. */
const within = async <T,>(ms: number, promise: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`still running after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([promise, bound]);
  } finally {
    clearTimeout(timer);
  }
};

const write = (dir: string, files: Record<string, string>): void => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
};

describe("autometa perf", () => {
  let cafe: Awaited<ReturnType<typeof startServer>>;
  let elsewhere: Awaited<ReturnType<typeof startServer>>;
  let dir = "";
  let counter = 0;
  let lines: string[] = [];
  let liveLines: string[] = [];

  beforeAll(async () => {
    rmSync(workRoot, { recursive: true, force: true });
    cafe = await startServer(() => `${elsewhere.url}/pay`);
    elsewhere = await startServer();
  });
  afterAll(async () => {
    await new Promise((resolve) => cafe.server.close(resolve));
    await new Promise((resolve) => elsewhere.server.close(resolve));
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    lines = [];
    liveLines = [];
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[CAFE_URL_VARIABLE] = cafe.url;
    process.env[ELSEWHERE_URL_VARIABLE] = elsewhere.url;
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[CAFE_URL_VARIABLE];
    delete process.env[ELSEWHERE_URL_VARIABLE];
  });

  const project = (feature: string, perf = `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 5 } }`) =>
    write(dir, {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: ${perf} } },
});
`,
      "src/suite.ts": suite,
      "src/features/cafe.feature": feature,
    });

  const perf = (options: Parameters<typeof runPerf>[0] = {}) =>
    runPerf({
      cwd: dir,
      environment: "load",
      write: (line) => void lines.push(line),
      live: (line) => void liveLines.push(line),
      interrupt: new AbortController().signal,
      ...options,
    });

  const refusalOf = async (run: Promise<unknown>) => run.then(() => undefined, (error: unknown) => error as { code?: string; exitCode?: number; message: string });

  it("says what it will load, runs the @perf scenarios and leaves the rest", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf:weight=3
  Scenario: Read the menu
    When I read the menu

  Scenario: Not in the load
    Then the café is closed
`);
    const before = cafe.hits();
    const { exitCode } = await perf();
    expect(exitCode).toBe(0);
    expect(lines.slice(0, 7)).toEqual([
      `Load: the "load" environment, against ${cafe.url}`,
      "Model: closed: 2 virtual users, 5 iterations each",
      "Limits: 100 virtual users, 200 a second, 15m",
      "Transport: undici (a client given its own transport keeps it)",
      "Workers: 1 · repeat with --seed 1 --workers 1",
      "Mix (seed 1):",
      "  100.0%  The café under load › Read the menu",
    ]);
    expect(lines.some((line) => /^10 iterations in /u.test(line))).toBe(true);
    // One warm-up iteration, then ten.
    expect(cafe.hits() - before).toBe(11);
  });

  it("writes the load-summary record alone with --format json:<path>, valid against its schema", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const { exitCode } = await perf({ formats: ["json:reports/load.json"] });
    expect(exitCode).toBe(0);
    const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
    expect(record).toMatchObject({
      environment: "load",
      targets: [cafe.url],
      groups: [{ name: "default", model: { kind: "closed", vus: 2, iterations: 5 }, startAtMs: 0, warmUpMs: 0, iterations: 10 }],
      iterations: 10,
      stopped: false,
      thresholds: [{ target: "run", metric: "errorRate", bound: "< 1%", measured: 0, passed: true }],
    });
    // A load that counts iterations has no planned length: its windows are those of the default 15m limit.
    expect(record.series?.windowMs).toBe(2000);
    expect(record.scenarios).toEqual([
      expect.objectContaining({ scenario: "The café under load › Read the menu", group: "default", share: 1 }),
    ]);
    expect(lines).toContain("Wrote the load summary to reports/load.json");
  });

  it("writes the Messages stream: the run record, the smoke pass as its test cases, the summary at the end (D-208)", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu

  @perf:weight=2
  Scenario: Use the till
    When I use a flaky till
`);
    const { exitCode } = await perf({ formats: ["messages:reports/load.ndjson"] });
    expect(exitCode).toBe(8);
    const envelopes = readFileSync(join(dir, "reports/load.ndjson"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, { mediaType?: string; body?: string; success?: boolean; testRunStartedId?: string }>);
    const kinds = envelopes.map((envelope) => Object.keys(envelope)[0]);
    // The smoke pass only: each scenario once, though the load ran ten iterations.
    expect(kinds.filter((kind) => kind === "testCase")).toHaveLength(2);
    expect(kinds.filter((kind) => kind === "testCaseFinished")).toHaveLength(2);
    const attachments = envelopes.flatMap((envelope) => (envelope.attachment ? [envelope.attachment] : []));
    expect(attachments.find((attachment) => attachment.mediaType === RUN_MEDIA_TYPE)?.body).toBe('{"version":1,"environment":"load"}');
    const summary = attachments.find((attachment) => attachment.mediaType === LOAD_SUMMARY_MEDIA_TYPE);
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, JSON.parse(summary?.body ?? "{}"))).toEqual([]);
    expect(summary?.testRunStartedId).toBeDefined();
    expect(kinds.at(-2)).toBe("attachment");
    expect(envelopes.at(-1)?.testRunFinished?.success).toBe(false);
  });

  it("writes --format paths relative to the folder it is run from, as a run does", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const cwd = join(dir, "src");
    const configPath = join(dir, "autometa.config.ts");
    expect((await perf({ cwd, configPath, formats: ["json:out/load.json", "messages:out/load.ndjson"] })).exitCode).toBe(0);
    expect(existsSync(join(cwd, "out", "load.json"))).toBe(true);
    expect(existsSync(join(cwd, "out", "load.ndjson"))).toBe(true);
    expect((await perf({ cwd, configPath, formats: ["messages"] })).exitCode).toBe(0);
    expect(existsSync(join(cwd, "reports", "run.ndjson"))).toBe(true);
    expect(existsSync(join(dir, "out"))).toBe(false);
    expect(existsSync(join(dir, "reports"))).toBe(false);
  });

  it("sends with undici for the load and restores fetch after, or keeps fetch with perf.transport (D-213)", { timeout: 60_000 }, async () => {
    const feature = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`;
    project(feature);
    cafe.agents().clear();
    expect((await perf()).exitCode).toBe(0);
    expect([...cafe.agents()]).toEqual(["(none)"]);
    expect(installedTransport()).toBeUndefined();
    project(feature, `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, iterations: 2 }, transport: "fetch" }`);
    lines = [];
    cafe.agents().clear();
    expect((await perf()).exitCode).toBe(0);
    expect(lines).toContain("Transport: fetch (a client given its own transport keeps it)");
    expect([...cafe.agents()]).toContain("node");
  });

  it("restores the default transport when the load is interrupted", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, duration: "20s", pacing: "10ms" } }`
    );
    const interrupt = new AbortController();
    setTimeout(() => interrupt.abort(), 1500);
    const { exitCode } = await perf({ interrupt: interrupt.signal });
    expect(exitCode).toBe(130);
    expect(installedTransport()).toBeUndefined();
  });

  it("refuses a format it does not write, before it sends anything", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const before = cafe.hits();
    const refusal = await refusalOf(perf({ formats: ["junit:reports/load.xml"] }));
    expect(refusal).toBeInstanceOf(UsageError);
    expect(refusal?.message).toContain('messages[:path] (the Messages stream), not "junit:reports/load.xml"');
    expect(cafe.hits()).toBe(before);
  });

  it("fails with exit code 8 when a threshold fails, and names it", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, iterations: 3 }, thresholds: { run: { errorRate: "< 1%", rate: ">= 100000" }, steps: { "I read the menu": { p99: "< 10s" } } } }`
    );
    expect((await perf()).exitCode).toBe(8);
    expect(lines).toContain("  ✓ run errorRate < 1%  (0.0%)");
    expect(lines.some((line) => line.startsWith("  ✗ run rate >= 100000  ("))).toBe(true);
    expect(lines).toContain("1 of 3 thresholds failed.");
  });

  it("stops the load once a bound with stopOnFail has failed for its hold, past its delay, and exits 8", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Use the till
    When I use a flaky till
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, duration: "20s", pacing: "10ms" }, thresholds: { run: { errorRate: { below: "5%", stopOnFail: { delay: "1ms", hold: "1s" } } } } }`
    );
    const started = Date.now();
    expect((await perf()).exitCode).toBe(8);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(lines.some((line) => /^A threshold stopped the load: run errorRate < 5% {2}\(.+\), failing for [\d.]+s\.$/u.test(line))).toBe(true);
    expect(installedTransport()).toBeUndefined();
    // The live line ran once a second while it did.
    expect(liveLines.length).toBeGreaterThan(0);
    expect(liveLines[0]).toMatch(/^VUs 1 · .*errors \d+\.\d% · 0:0\d of 0:20$/u);
    expect(lines).toContain("The load was stopped before it ran its course: these figures cover what ran.");
  });

  it("stops an open load part way once it drops arrivals, over workers, and names the dropped bound", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu, slowly
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "open", rate: 20, duration: "20s", maxVus: 2 }, thresholds: { run: { dropped: { below: "1", stopOnFail: { delay: "1ms", hold: "1s" } } } } }`
    );
    const started = Date.now();
    const { exitCode } = await perf({ workers: 2, formats: ["json:reports/load.json"] });
    expect(exitCode).toBe(8);
    expect(Date.now() - started).toBeLessThan(15_000);
    const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
    expect(record).toMatchObject({ stopped: true, stoppedBy: { target: "run", metric: "dropped", bound: "< 1" } });
    expect(lines.some((line) => /^A threshold stopped the load: run dropped < 1 {2}\(.+\), failing for [\d.]+s\.$/u.test(line))).toBe(true);
  });

  it("refuses a threshold on a step the load has not, before it sends anything (AM3606)", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, iterations: 3 }, thresholds: { steps: { "I read the menus": { p99: "< 1s" } } } }`
    );
    const before = cafe.hits();
    expect(await refusalOf(perf())).toMatchObject({ code: "AM3606", exitCode: 2 });
    expect(cafe.hits()).toBe(before);
  });

  it("sends nothing on a dry run", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const before = cafe.hits();
    expect((await perf({ dryRun: true, vus: 3 })).exitCode).toBe(0);
    expect(lines).toContain("Model: closed: 3 virtual users, 5 iterations each");
    expect(lines.at(-1)).toBe("Dry run: nothing was sent.");
    expect(cafe.hits()).toBe(before);
  });

  it("stops at a request to an origin perf.targets does not list, before sending it", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Pay elsewhere
    When I pay elsewhere
`);
    const before = elsewhere.hits();
    const refusal = await refusalOf(perf());
    expect(refusal).toMatchObject({ code: AM3601, exitCode: 2 });
    expect(refusal?.message).toContain(`A request went to ${elsewhere.url}`);
    expect(elsewhere.hits()).toBe(before);
  });

  it("sets up only the features a load runs: a feature with no @perf scenario runs none of its hooks", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const seen = join(dir, "features-set-up.log");
    write(dir, {
      "src/features/kitchen.feature": `Feature: The kitchen

  Scenario: Wash up
    When I read the menu
`,
      "src/suite.ts": `${suite}
import { appendFileSync } from "node:fs";
root.BeforeFeature(({ feature }) => appendFileSync(${JSON.stringify(seen)}, feature.name + "\\n"));
`,
    });
    const { exitCode } = await perf();
    expect(exitCode).toBe(0);
    expect(readFileSync(seen, "utf8").trim().split("\n")).toEqual(["The café under load"]);
  });

  it("interrupted before it starts, sends nothing, runs no smoke pass and exits 130", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    const interrupt = new AbortController();
    interrupt.abort();
    const before = cafe.hits();
    expect((await perf({ interrupt: interrupt.signal })).exitCode).toBe(130);
    expect(cafe.hits()).toBe(before);
    expect(lines.some((line) => line.startsWith("Mix"))).toBe(false);
  });

  it("interrupted as its support files load, sends nothing, runs no smoke pass and exits 130", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    // Interrupted from inside the registration: a step file stops the command as it is imported.
    write(dir, {
      "src/suite.ts": `${suite}\n(globalThis as { perfTestInterrupt?: AbortController }).perfTestInterrupt?.abort();\n`,
    });
    const interrupt = new AbortController();
    (globalThis as { perfTestInterrupt?: AbortController }).perfTestInterrupt = interrupt;
    try {
      const before = cafe.hits();
      expect((await perf({ interrupt: interrupt.signal })).exitCode).toBe(130);
      expect(interrupt.signal.aborted).toBe(true);
      expect(cafe.hits()).toBe(before);
    } finally {
      delete (globalThis as { perfTestInterrupt?: AbortController }).perfTestInterrupt;
    }
  });

  it("refuses a request a step file sends as it loads in a worker only, to an unlisted origin", { timeout: 120_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 4 } }`
    );
    // Sent as the module is imported, and only in a worker: the main process's guard never sees it.
    write(dir, {
      "src/suite.ts": `${suite}\nif (process.env.AUTOMETA_PERF_WORKER) void fetch(process.env.PERF_TEST_ELSEWHERE + "/pay").catch(() => undefined);\n`,
    });
    const before = elsewhere.hits();
    const refusal = await refusalOf(perf({ workers: 2 }));
    expect(refusal).toMatchObject({ code: AM3601, exitCode: 2 });
    expect(elsewhere.hits()).toBe(before);
  });

  it.each([1, 2])("sends with the load's transport through a client a module creates as it loads, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu early
    When I read the menu through the early client
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 4 } }`
    );
    // Created as the module is imported, with no transport of its own: it takes the default there and then.
    write(dir, {
      "src/suite.ts": `${suite}
const early = HTTP.create({ baseUrl: process.env.PERF_TEST_CAFE as string });
When("I read the menu through the early client", async ({ ensure }) => {
  ensure((await early.route("menu").get()).status).toBe(200);
});
`,
    });
    cafe.agents().clear();
    expect((await perf({ workers })).exitCode).toBe(0);
    expect(lines).toContain("Transport: undici (a client given its own transport keeps it)");
    expect([...cafe.agents()]).toEqual(["(none)"]);
  });

  it.each([true, false])("writes no secret in a scenario's name or its step's text to the terminal (dry run: %s)", { timeout: 60_000 }, async (dryRun) => {
    const code = "till-code-5521-flat-white";
    process.env[TILL_CODE_VARIABLE] = code;
    try {
      write(dir, {
        "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] }, reporting: { redact: ["CAFE_TILL_CODE"] } },
  environments: { load: { perf: { targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, iterations: 2 } } } },
});
`,
        "src/suite.ts": suite,
        "src/features/cafe.feature": `Feature: The café under load

  @perf
  Scenario Outline: Pay with till <code>
    When I pay with till <code>

    Examples:
      | code |
      | ${code} |
`,
      });
      expect((await perf({ dryRun })).exitCode).toBe(0);
      const printed = [...lines, ...liveLines].join("\n");
      expect(printed).toContain("Pay with till");
      expect(printed).not.toContain(code);
    } finally {
      delete process.env[TILL_CODE_VARIABLE];
    }
  });

  it("writes the summary's path with forward slashes, whatever the path was given with", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    expect((await perf({ formats: ["json:reports\\load.json"] })).exitCode).toBe(0);
    expect(lines).toContain("Wrote the load summary to reports/load.json");
  });

  it("refuses a request a step file sends as it loads, to an unlisted origin, before anything reaches it", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    // Sent as the module is imported, before any scenario runs.
    write(dir, { "src/suite.ts": `${suite}\nvoid fetch(process.env.PERF_TEST_ELSEWHERE + "/pay").catch(() => undefined);\n` });
    const before = elsewhere.hits();
    const refusal = await refusalOf(perf());
    expect(refusal).toMatchObject({ code: AM3601, exitCode: 2 });
    expect(refusal?.message).toContain(`A request went to ${elsewhere.url}`);
    expect(elsewhere.hits()).toBe(before);
  });

  it.each([
    ["a client", "I order where the till has moved"],
    ["a direct fetch", "I fetch where the till has moved"],
  ])("refuses a redirect to an unlisted origin, from %s, before anything reaches it", { timeout: 60_000 }, async (_from, step) => {
    project(`Feature: The café under load

  @perf
  Scenario: The till has moved
    When ${step}
`);
    const before = elsewhere.hits();
    const refusal = await refusalOf(perf());
    expect(refusal).toMatchObject({ code: AM3601, exitCode: 2 });
    expect(refusal?.message).toContain(`A request was redirected from ${cafe.url} to ${elsewhere.url}, which`);
    expect(elsewhere.hits()).toBe(before);
  });

  it("shares the load between worker processes and adds up what each measured (PF38)", { timeout: 120_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 3, iterations: 4 } }`
    );
    const before = cafe.hits();
    const { exitCode } = await perf({ workers: 2, formats: ["json:reports/load.json"] });
    expect(exitCode).toBe(0);
    expect(lines).toContain("Workers: 2 · repeat with --seed 1 --workers 2");
    // The smoke iteration here, then 3 users × 4 iterations between the two workers.
    expect(cafe.hits() - before).toBe(13);
    expect(lines.find((line) => line.includes(" iterations in "))).toMatch(/^12 iterations in /);
    const record = JSON.parse(readFileSync(join(dir, "reports", "load.json"), "utf8")) as { scenarios: { latency: { count: number } }[] };
    expect(record.scenarios[0]?.latency.count).toBe(12);
  });

  it("tells two scenarios of one name in two features apart by their file, in two workers (D-217)", { timeout: 120_000 }, async () => {
    const twin = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`;
    project(twin, `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 4 } }`);
    write(dir, { "src/features/terrace/cafe.feature": twin });
    const { exitCode } = await perf({ workers: 2, formats: ["json:reports/load.json"] });
    expect(exitCode).toBe(0);
    const record = JSON.parse(readFileSync(join(dir, "reports", "load.json"), "utf8")) as {
      scenarios: { scenario: string; uri?: string; share?: number; latency: { count: number } }[];
      steps: { scenario: string; uri?: string }[];
    };
    expect(record.scenarios.map((entry) => entry.scenario)).toEqual([
      "The café under load › Read the menu",
      "The café under load › Read the menu",
    ]);
    const uris = record.scenarios.map((entry) => entry.uri ?? "").sort();
    expect(uris[0]).toMatch(/cafe\.feature$/);
    expect(uris[1]).toMatch(/terrace\/cafe\.feature$/);
    expect(record.scenarios.map((entry) => entry.share)).toEqual([0.5, 0.5]);
    expect(record.scenarios.reduce((sum, entry) => sum + entry.latency.count, 0)).toBe(8);
    expect(record.steps.map((step) => step.uri ?? "").sort()).toEqual(uris);
  });

  it("stops every worker on Ctrl-C, and keeps what they measured", { timeout: 120_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, duration: "60s", pacing: "50ms" } }`
    );
    const interrupt = new AbortController();
    // Once both workers have sent a window, the load is running in both.
    const started = Date.now();
    const timer = setInterval(() => {
      if (liveLines.length >= 2 || Date.now() - started > 60_000) interrupt.abort();
    }, 100);
    const { exitCode } = await perf({ workers: 2, interrupt: interrupt.signal });
    clearInterval(timer);
    expect(exitCode).toBe(130);
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(lines.find((line) => line.includes(" iterations in "))).toMatch(/^[1-9]\d* iterations in /);
  });

  it("reads percentiles from the workers' merged histograms, never from their own percentiles (D-214)", { timeout: 120_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu, slowly in worker 2
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 10 }, workers: 2 }`
    );
    expect((await perf({ formats: ["json:reports/load.json"] })).exitCode).toBe(0);
    expect(lines).toContain("Workers: 2 · repeat with --seed 1 --workers 2");
    const record = JSON.parse(readFileSync(join(dir, "reports", "load.json"), "utf8")) as LoadSummaryRecord;
    expect(record.workers).toBe(2);
    const latency = LatencyHistogram.fromCounts(record.scenarios[0]?.latency ?? { count: 0, sum: 0, counts: [] });
    expect(latency.count).toBe(20);
    // Ten fast iterations in worker 1, ten of 1.2 s or more in worker 2. Averaging the workers' p50s would put the p50
    // at 600 ms or more, about half the p95; the merged p50 is a fast one, at most a third of it. Said as a ratio, and
    // with a long delay, so a busy machine's slower fast iterations do not decide it.
    expect(latency.percentile(95)).toBeGreaterThanOrEqual(1188);
    expect(latency.percentile(95) as number).toBeGreaterThanOrEqual(3 * (latency.percentile(50) as number));
    // The step's parts, bar by bar (D-216, D-217), add up to its time to the 0.01 ms the record keeps.
    const step = record.steps[0];
    const bars = step?.parts?.bars ?? [];
    const partsMs = bars.reduce((sum, bar) => sum + bar.reduce((a, b) => a + b, 0), 0);
    // Never less than the step's time; a little more when the client times a call past the step's own clock.
    const rounding = 0.01 * bars.length * 3;
    expect(partsMs).toBeGreaterThanOrEqual((step?.totalMs ?? 0) - rounding);
    expect(partsMs).toBeLessThan((step?.totalMs ?? 0) * 1.01 + rounding);
    // The slow worker's iterations are slow outside requests: the sleep, worked out exactly in the slow band.
    const tail = step?.bands?.find((band) => band.band === "past-p95");
    expect(tail?.outsideMs).toBeGreaterThanOrEqual(1180);
    expect(tail?.meanMs).toBeGreaterThanOrEqual(1188);
    // Half the iterations are fast and half slow, so p40 to p60 straddles both: its mean lies between.
    const typical = step?.bands?.find((band) => band.band === "p40-p60");
    expect(typical?.meanMs).toBeLessThan(tail?.meanMs ?? 0);
  });

  it("stops the load when a worker ends early, names it, and exits 1, or 8 with a failed threshold too", { timeout: 180_000 }, async () => {
    const feature = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu until worker 2 falls over
`;
    project(feature, `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 20, pacing: "20ms" }, workers: 2 }`);
    expect((await perf({ formats: ["json:reports/load.json"] })).exitCode).toBe(1);
    expect(lines.find((line) => line.startsWith("Worker 2 stopped the load: "))).toMatch(/ended before its share was done \(exit code 3\)/);
    const record = JSON.parse(readFileSync(join(dir, "reports", "load.json"), "utf8")) as LoadSummaryRecord;
    expect(record).toMatchObject({ workers: 2, stopped: true, stoppedBy: { worker: 2 } });
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);

    project(
      feature,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 20, pacing: "20ms" }, workers: 2, thresholds: { run: { p95: "< 0.001ms" } } }`
    );
    lines = [];
    expect((await perf()).exitCode).toBe(8);
  });

  it("waits perf.grace for an iteration still running when it is stopped, then abandons it and says so (D-228)", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Wait at the till
    When I wait at a till that never opens
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, duration: "20s" }, grace: "1s" }`
    );
    const interrupt = new AbortController();
    setTimeout(() => interrupt.abort(), 1500);
    const began = Date.now();
    const { exitCode } = await perf({ interrupt: interrupt.signal, formats: ["json:reports/load.json"] });
    expect(exitCode).toBe(130);
    // Stopped at 1.5 s, then the 1 s grace: not the 30 s default.
    expect(Date.now() - began).toBeLessThan(15_000);
    expect(lines).toContain("1 iteration was still running when the 1 s grace ran out, and was abandoned.");
    const record = JSON.parse(readFileSync(join(dir, "reports", "load.json"), "utf8")) as LoadSummaryRecord;
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
    expect(record).toMatchObject({ stopped: true, abandoned: 1, graceMs: 1000, endedWorkers: [] });
  });

  it("returns once the grace is over though an abandoned request still streams", { timeout: 60_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Watch the ticker
    When I watch a ticker that never ends
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, duration: "20s" }, grace: "1s" }`
    );
    const interrupt = new AbortController();
    setTimeout(() => interrupt.abort(), 1500);
    const began = Date.now();
    const { exitCode } = await perf({ interrupt: interrupt.signal });
    expect(exitCode).toBe(130);
    expect(Date.now() - began).toBeLessThan(15_000);
    expect(lines).toContain("1 iteration was still running when the 1 s grace ran out, and was abandoned.");
  });

  it.each([
    ["the global fetch", "When I fetch a ticker that never ends", ""],
    ["a client on the fetch transport", "When I watch a ticker that never ends", `, transport: "fetch"`],
  ])("lets go of a request %s abandoned once the grace is over", { timeout: 60_000 }, async (_, step, transport) => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Watch the ticker
    ${step}
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 1, duration: "20s" }, grace: "1s"${transport} }`
    );
    const interrupt = new AbortController();
    setTimeout(() => interrupt.abort(), 1500);
    const { exitCode } = await perf({ interrupt: interrupt.signal });
    expect(exitCode).toBe(130);
    // Nothing holds the process open: the abandoned response is closed within a moment of the command's end.
    const by = Date.now() + 2000;
    while (cafe.streaming() > 0 && Date.now() < by) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cafe.streaming()).toBe(0);
  });

  describe.each([1, 2])("interrupted before the load, over %i process(es)", (workers) => {
    // What the command says: this process's set-up or smoke iteration abandoned, or, a worker's set-up, a stopped load.
    const abandonedHere = /^The load did not start: it was interrupted, and .* was still running when the .* grace ran out, and was abandoned\.$/u;
    // A worker's share stopped in its set-up sends figures of nothing: the load was stopped, and measured nothing.
    const stoppedShares = /^The load was stopped before it ran its course: these figures cover what ran\.$/u;
    it.each([
      ["set-up", "set-up", "When I read the menu", abandonedHere],
      ["smoke pass", "", "When I read a ticker from the start", abandonedHere],
      ...(workers > 1 ? [["set-up of the workers alone", "worker set-up", "When I read the menu", stoppedShares] as const] : []),
    ])("abandons a %s that never ends once the grace is over, and exits 130", { timeout: 60_000 }, async (_, hang, step, said) => {
      project(
        `Feature: The café under load

  @perf
  Scenario: Read the ticker
    ${step}
`,
        `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, duration: "20s" }, grace: "0s" }`
      );
      process.env[HANG_VARIABLE] = hang;
      try {
        const interrupt = new AbortController();
        const open = cafe.streaming();
        // Interrupted once the ticker is open: the set-up or the smoke pass is waiting on it.
        void (async () => {
          while (cafe.streaming() === open) await new Promise((resolve) => setTimeout(resolve, 20));
          interrupt.abort();
        })();
        let interruptedAt = 0;
        interrupt.signal.addEventListener("abort", () => (interruptedAt = Date.now()), { once: true });
        const { exitCode } = await within(20_000, perf({ interrupt: interrupt.signal, workers }));
        expect(exitCode).toBe(130);
        expect(Date.now() - interruptedAt).toBeLessThan(workers > 1 ? 1500 : 500);
        expect(lines.filter((line) => said.test(line))).toHaveLength(1);
        // What the load abandoned is let go: the ticker's connection closes within a moment of the command's end.
        const by = Date.now() + 2000;
        while (cafe.streaming() > open && Date.now() < by) await new Promise((resolve) => setTimeout(resolve, 20));
        expect(cafe.streaming()).toBe(open);
      } finally {
        delete process.env[HANG_VARIABLE];
      }
    });
  });

  it("ends a worker whose process is jammed once the grace is over, and names it (D-228)", { timeout: 120_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Use the till
    When I use the till, which jams in worker 2
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, duration: "2s" }, workers: 2, grace: "1s" }`
    );
    const began = Date.now();
    const { exitCode } = await perf({ formats: ["json:reports/load.json"] });
    // The schedule's end, the grace and the moment a worker has to report: not the 30 s default.
    expect(Date.now() - began).toBeLessThan(30_000);
    expect(lines).toContain(
      "Worker 2 was ended after the 1 s grace with iterations still running: its figures since its last report are lost, and its teardown did not run."
    );
    expect(lines.find((line) => line.startsWith("At least "))).toMatch(
      /^At least \d+ iterations? (was|were) still running when the 1 s grace ran out, and (was|were) abandoned\.$/u
    );
    const record = JSON.parse(readFileSync(join(dir, "reports", "load.json"), "utf8")) as LoadSummaryRecord;
    expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
    expect(record).toMatchObject({ workers: 2, graceMs: 1000, endedWorkers: [{ worker: 2, during: "load" }] });
    expect(record.abandoned).toBeGreaterThan(0);
    // Its last figures are lost, as a lost worker's are: the load did not run its course.
    expect({ exitCode }).toEqual({ exitCode: 1 });
  });

  it("refuses more workers than the load has virtual users", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`);
    expect(await refusalOf(perf({ workers: 3 }))).toMatchObject({ code: AM3607, exitCode: 2 });
  });

  it("stops every worker when one sends to an origin the load does not list", { timeout: 120_000 }, async () => {
    project(
      `Feature: The café under load

  @perf
  Scenario: Pay
    When I sometimes pay elsewhere
`,
      `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, iterations: 50, pacing: "20ms" } }`
    );
    const before = elsewhere.hits();
    const refusal = await refusalOf(perf({ workers: 2 }));
    expect(refusal).toMatchObject({ code: AM3601, exitCode: 2 });
    expect(elsewhere.hits()).toBe(before);
  });

  it("refuses an environment with no perf block, and a load with no tagged scenario", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  Scenario: Read the menu
    When I read the menu
`);
    expect(await refusalOf(perf({ environment: undefined as unknown as string }))).toMatchObject({ code: AM3603, exitCode: 2 });
    expect(await refusalOf(perf())).toMatchObject({ code: AM3605, exitCode: 2 });
  });

  it("does not start when a scenario fails its warm-up iteration", { timeout: 60_000 }, async () => {
    project(`Feature: The café under load

  @perf
  Scenario: Closed for the day
    Then the café is closed
`);
    expect((await perf()).exitCode).toBe(1);
    expect(lines).toContain("The load did not start: a scenario failed its warm-up iteration, so every iteration would fail.");
  });

  it.each([1, 2])(
    "counts the due slots a paced user never ran as dropped, with %i worker(s)",
    { timeout: 120_000 },
    async (workers) => {
      project(
        `Feature: The café under load

  @perf
  Scenario: A slow menu
    When I read the menu, slowly
`,
        `{ targets: [process.env.PERF_TEST_CAFE as string], model: { kind: "closed", vus: 2, duration: "1s", pacing: "100ms" }, thresholds: { run: { dropped: "= 0" } } }`
      );
      const { exitCode } = await perf({ workers, formats: ["json:reports/load.json"] });
      expect(exitCode).toBe(8);
      const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
      expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
      // Ten slots for each of the two users; what a 400 ms iteration left no time for is dropped.
      const dropped = 20 - record.iterations;
      expect(dropped).toBeGreaterThanOrEqual(12);
      expect(record.arrivals).toEqual({ arrived: 20, dropped });
      expect(record.thresholds).toEqual([expect.objectContaining({ metric: "dropped", measured: dropped, passed: false })]);
      const at = record.series?.groupFields.indexOf("dropped") as number;
      expect(record.series?.points.reduce((sum, point) => sum + (point.groups[0]?.[at] ?? 0), 0)).toBe(dropped);
      expect(lines).toContain(
        `${dropped} of 20 paced iterations dropped: their virtual users were still behind when the duration ended`
      );
      expect(lines.join("\n")).not.toContain("no virtual user was free");
    }
  );

  describe("a load and the quarantine file (PF10)", () => {
    /** Entries for scenarios of the café's feature, by name. */
    const quarantine = (...entries: Array<{ scenario: string; rule?: string; example?: Record<string, string> }>): void =>
      write(dir, {
        "autometa.quarantine.json": JSON.stringify({
          version: 1,
          entries: entries.map((entry) => ({
            feature: "src/features/cafe.feature",
            ...entry,
            reason: "The till is behind",
            owner: "till-team",
            since: "2026-01-02",
          })),
        }),
      });
    const ignored = (): string[] => lines.filter((line) => line.startsWith("quarantine is ignored under load: "));

    it("fails the smoke pass for a held scenario that fails, and says each held one in the header", { timeout: 60_000 }, async () => {
      project(`Feature: The café under load

  @perf
  Scenario: Closed for the day
    Then the café is closed

  @perf
  Scenario: Read the menu
    When I read the menu

  Rule: The counter

    @perf
    Scenario Outline: Order <drink>
      When I read the menu

      Examples: hot
        | drink |
        | latte |
      Examples: cold
        | drink  |
        | frappe |
        | cordial |
`);
      quarantine({ scenario: "Closed for the day" }, { rule: "The counter", scenario: "Order <drink>", example: { drink: "frappe" } });
      const { exitCode } = await perf();
      expect(exitCode).toBe(1);
      expect(lines).toContain("The load did not start: a scenario failed its warm-up iteration, so every iteration would fail.");
      expect(ignored()).toEqual([
        "quarantine is ignored under load: The café under load › Closed for the day",
        "quarantine is ignored under load: The café under load › The counter › Order <drink> › cold › Order frappe [Example 1 · cold · drink=frappe]",
      ]);
      // In the header, before anything is sent.
      expect(lines.indexOf(ignored()[1] as string)).toBeLessThan(lines.indexOf("Mix (seed 1):"));
    });

    it.each([1, 2])("counts every failure of a held scenario, with %i worker(s)", { timeout: 120_000 }, async (workers) => {
      // The till passes the smoke pass and fails every other time after it.
      project(`Feature: The café under load

  @perf
  Scenario: A flaky till
    When I use a flaky till
`);
      quarantine({ scenario: "A flaky till" });
      const { exitCode } = await perf({ workers, formats: ["json:reports/load.json"] });
      expect(exitCode).toBe(8);
      const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
      const [errorRate] = record.thresholds;
      expect(errorRate).toMatchObject({ metric: "errorRate", passed: false });
      expect(errorRate?.measured).toBeGreaterThan(0.3);
    });
  });

  describe("a load with groups (D-220)", () => {
    const cafeInGroups = `Feature: The café under load

  @perf @search
  Scenario: Read the menu
    When I read the menu

  @perf @feed
  Scenario: Read the new prices
    When I read the menu
`;
    const grouped = (groups: string) => `{ targets: [process.env.PERF_TEST_CAFE as string], groups: ${groups} }`;
    const searchAndFeed = grouped(`{
      search: { select: "@search", model: { kind: "closed", vus: 2, iterations: 5 } },
      feed: { select: "@feed", startAt: "1s", warmUp: "300ms", model: { kind: "open", rate: 20, duration: "1s", maxVus: 2 } },
    }`);
    const header = () => [
      `Load: the "load" environment, against ${cafe.url}`,
      "Groups: search · closed, 2 users · starts 0:00 · 5 iterations each · 1 scenario",
      "        feed · open, 20 a second · starts 0:01 · measured from 0:01 · for 1s (up to 2 users) · 1 scenario",
      "Limits: 4 of 100 users at the peak (0:01), 20 of 200 a second, 15m",
      "Transport: undici (a client given its own transport keeps it)",
    ];

    it("says each group before it sends anything, on a dry run", { timeout: 60_000 }, async () => {
      project(cafeInGroups, searchAndFeed);
      const before = cafe.hits();
      expect((await perf({ dryRun: true })).exitCode).toBe(0);
      expect(cafe.hits()).toBe(before);
      expect(lines).toEqual([
        ...header(),
        "Workers: 1 · repeat with --seed 1 --workers 1",
        "Mix (seed 1):",
        "  search",
        "    100.0%  The café under load › Read the menu",
        "  feed",
        "    100.0%  The café under load › Read the new prices",
        "Dry run: nothing was sent.",
      ]);
    });

    it("runs the groups in two workers, one starting late, and records each", { timeout: 120_000 }, async () => {
      project(cafeInGroups, searchAndFeed);
      const before = cafe.hits();
      const { exitCode } = await perf({ workers: 2, formats: ["json:reports/load.json"] });
      expect(exitCode).toBe(0);
      expect(lines.slice(0, 5)).toEqual(header());
      const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
      expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
      const [search, feed] = record.groups ?? [];
      const ids = record.scenarios.map((each) => `${each.uri}#${each.scenario}`);
      expect(search).toMatchObject({ name: "search", model: { kind: "closed", vus: 2, iterations: 5 }, iterations: 10 });
      expect(feed).toMatchObject({ name: "feed", model: { kind: "open", maxVus: 2 } });
      expect([...(search?.scenarios ?? []), ...(feed?.scenarios ?? [])].sort()).toEqual([...ids].sort());
      // Twenty arrivals a second for a second, between the two workers, each measured or dropped for want of a user.
      expect((feed?.iterations ?? 0) + (record.arrivals?.dropped ?? 0)).toBe(20);
      expect(record.arrivals?.arrived).toBe(20);
      // Measured from its start and its warm-up: 1.3 s into the load at the earliest.
      expect(feed?.startMs).toBeGreaterThanOrEqual(1300);
      expect(feed?.endMs).toBeGreaterThan(feed?.startMs ?? 0);
      // Search is due at the load's start and waits for no other group: it gets going before the feed does.
      expect(search?.startAtMs).toBe(0);
      expect(search?.startMs).toBeLessThan(feed?.startMs ?? 0);
      expect(record.scenarios.map((each) => [each.group, each.share]).sort()).toEqual([
        ["feed", 1],
        ["search", 1],
      ]);
      // The smoke pass, then the feed's warm-up (at most three arrivals a worker: a busy one drops them), which is
      // sent and not measured, then what each group measured.
      const warmedUp = cafe.hits() - before - 2 - record.iterations;
      expect(warmedUp).toBeGreaterThan(0);
      expect(warmedUp).toBeLessThanOrEqual(6);
    });

    it("refuses a scenario in two groups or in none, before it sends anything (AM3610)", { timeout: 60_000 }, async () => {
      const before = cafe.hits();
      project(cafeInGroups, grouped(`{ all: { select: "@perf", model: { kind: "closed", vus: 1, iterations: 1 } }, feed: { select: "@feed", model: { kind: "closed", vus: 1, iterations: 1 } } }`));
      const twice = await refusalOf(perf());
      expect(twice).toMatchObject({ code: AM3610, exitCode: 2 });
      expect(twice?.message).toContain('selected by two groups, "all" and "feed"');
      dir = join(workRoot, `project-${++counter}`);
      process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
      project(cafeInGroups, grouped(`{ feed: { select: "@feed", model: { kind: "closed", vus: 1, iterations: 1 } } }`));
      const none = await refusalOf(perf());
      expect(none).toMatchObject({ code: AM3610, exitCode: 2 });
      expect(none?.message).toContain('No group selects "The café under load › Read the menu"');
      expect(cafe.hits()).toBe(before);
    });

    it("counts workers against every group's users together (AM3607)", { timeout: 120_000 }, async () => {
      const small = `{
        search: { select: "@search", model: { kind: "closed", vus: 1, iterations: 2 } },
        feed: { select: "@feed", model: { kind: "closed", vus: 1, iterations: 2 } },
      }`;
      project(cafeInGroups, grouped(small));
      const refusal = await refusalOf(perf({ workers: 3 }));
      expect(refusal).toMatchObject({ code: AM3607, exitCode: 2 });
      expect(refusal?.message).toContain("virtual users (2)");
      // Two workers, two users: each group's one user is on the first worker, and the second carries none.
      expect((await perf({ workers: 2 })).exitCode).toBe(0);
      expect(lines.find((line) => line.includes(" iterations in "))).toMatch(/^4 iterations in /);
    });

    it("writes a record with its group for a single declared group, and refuses the model's flags", { timeout: 60_000 }, async () => {
      project(cafeInGroups, grouped(`{ cafe: { select: "@perf", model: { kind: "closed", vus: 1, iterations: 2 } } }`));
      await expect(perf({ vus: 2 })).rejects.toThrow(UsageError);
      expect((await perf({ formats: ["json:reports/load.json"] })).exitCode).toBe(0);
      const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
      expect(record.groups?.map((group) => [group.name, group.iterations])).toEqual([["cafe", 2]]);
      // A scenario the seed never picked has no figures; each that ran is half of the group's mix.
      expect(record.scenarios.length).toBeGreaterThan(0);
      for (const each of record.scenarios) expect(each).toMatchObject({ group: "cafe", share: 0.5 });
    });
  });

  describe("a load with periods (D-220)", () => {
    const feature = `Feature: The café under load

  @perf @search
  Scenario: Search the menu
    When I read the menu

  @perf @feed
  Scenario: Take the new prices
    When I read the menu
`;
    const periods = (to: string) => `{
      "search alone": { from: "0s", to: "1s", baseline: true },
      "under the feed": { from: "1s", to: "${to}" },
    }`;
    const paced = `{ kind: "closed", vus: 2, duration: "3s", pacing: "100ms" }`;
    // Every slot of a model counted in iterations runs, however late, in the period it was due in: with a duration, a
    // user slowed past it drops the rest, and slow answers leave the second period with no search at all.
    const everySlot = `{ kind: "closed", vus: 2, iterations: 6, pacing: "500ms" }`;
    const perfBlock = (to = "3s", search = paced) => `{
      targets: [process.env.PERF_TEST_CAFE as string],
      groups: {
        search: { select: "@search", model: ${search} },
        feed: { select: "@feed", startAt: "1s", model: { kind: "open", rate: 10, duration: "1s", maxVus: 2 } },
      },
      periods: ${periods(to)},
      thresholds: {
        run: { errorRate: "< 1%" },
        periods: {
          "under the feed": {
            scenarios: { "The café under load › Search the menu": { p95: "< 30s" } },
            operations: { "When I read the menu › GET": { p95: "< 0.001ms" } },
          },
        },
      },
    }`;

    it("says its periods, keeps each one's figures over two workers, and judges a period's thresholds on them", { timeout: 120_000 }, async () => {
      project(feature, perfBlock("3s", everySlot));
      const { exitCode } = await perf({ workers: 2, formats: ["json:reports/load.json"] });
      expect(exitCode).toBe(8);
      expect(lines).toContain("Periods: search alone 0:00-0:01 (baseline) · under the feed 0:01-0:03");
      expect(lines.some((line) => /^ {2}✓ scenario ".*Search the menu" p95 < 30s in under the feed {2}\(.+\)$/u.test(line))).toBe(true);
      expect(lines.some((line) => /^ {2}✗ operation "When I read the menu › GET" p95 < 0\.001ms in under the feed {2}\([\d.]+ (?:µs|ms|s)\)$/u.test(line))).toBe(true);
      // The summary's groups, then its periods, before its scenarios.
      const blocks = lines.slice(lines.indexOf("Groups"), lines.indexOf("Scenarios (latency from when each iteration was due)"));
      const time = "[\\d.]+ (?:µs|ms|s)";
      const change = `p95 ${time} → ${time} \\(×[\\d.]+\\) · search alone → under the feed$`;
      expect(blocks).toEqual([
        "Groups",
        expect.stringMatching(/^ {2}search · closed, 2 users, 500 ms pacing · starts 0:00 · 6 iterations each · \d+ iterations$/u),
        expect.stringMatching(/^ {2}feed · open, 10 a second · starts 0:01 · for 1 s · \d+ iterations$/u),
        "",
        "Periods",
        "  search alone 0:00-0:01 (baseline) · under the feed 0:01-0:03",
        // The failed row first, then the other with a change; the feed's scenario, not due in the baseline, is last.
        expect.stringMatching(new RegExp(`^ {2}✗ When I read the menu › GET ${change}`, "u")),
        expect.stringMatching(new RegExp(`^ {4}The café under load › Search the menu ${change}`, "u")),
        expect.stringMatching(
          new RegExp(`^ {4}The café under load › Take the new prices p95 not measured → ${time} · search alone → under the feed$`, "u")
        ),
        "",
      ]);
      const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
      expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
      expect(record.periods?.map(({ name, fromMs, toMs, baseline }) => [name, fromMs, toMs, baseline])).toEqual([
        ["search alone", 0, 1000, true],
        ["under the feed", 1000, 3000, undefined],
      ]);
      // Six slots for each of the two users, all run.
      expect(record.groups?.[0]).toMatchObject({ name: "search", iterations: 12 });
      const [alone, under] = record.periods ?? [];
      const idOf = (name: string) => {
        const found = record.scenarios.find((each) => each.scenario.endsWith(name));
        return `${found?.uri}#${found?.scenario}`;
      };
      // The feed had not started in the first period.
      expect(alone?.scenarios.map((each) => each.id)).toEqual([idOf("Search the menu")]);
      expect(under?.scenarios.map((each) => each.id).sort()).toEqual([idOf("Search the menu"), idOf("Take the new prices")].sort());
      // The two periods cover the load, so they add to its iterations. A group is measured from when it got going, a
      // few ms into the load: what a user starts in that sliver past the last period's end is in neither.
      const counted = [alone, under].flatMap((period) => period?.scenarios ?? []).reduce((sum, each) => sum + each.latency.count, 0);
      expect(counted).toBeLessThanOrEqual(record.iterations);
      expect(counted).toBeGreaterThanOrEqual(record.iterations - 2);
      for (const period of [alone, under]) {
        expect(period?.operations).toEqual([
          expect.objectContaining({ key: "When I read the menu › GET", errors: 0 }),
        ]);
      }
      expect(record.thresholds.map((each) => [each.period, each.target, each.passed])).toEqual([
        [undefined, "run", true],
        ["under the feed", "scenario", true],
        ["under the feed", "operation", false],
      ]);
    });

    it("records the load second by second over two workers, the late group's zero until it starts", { timeout: 120_000 }, async () => {
      project(feature, perfBlock());
      await perf({ workers: 2, formats: ["json:reports/load.json"] });
      const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
      expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
      const { windowMs, points } = record.series ?? { windowMs: 0, points: [] };
      expect(windowMs).toBe(1000);
      // Three seconds of load, and no window past the one the last group ended in.
      expect(points.length).toBeGreaterThanOrEqual(3);
      const endedMs = Math.max(...(record.groups ?? []).map((group) => group.endMs));
      expect(points.length).toBeLessThanOrEqual(Math.floor(endedMs / 1000) + 1);
      expect(points.map((point) => point.t)).toEqual(points.map((_, at) => at * 1000));
      expect(record.groups?.map((group) => group.name)).toEqual(["search", "feed"]);
      const series = record.series as NonNullable<LoadSummaryRecord["series"]>;
      expect(series.groupFields).toEqual(["arrivals", "completed", "errors", "dropped", "activeUsers"]);
      const counts = (at: number, group: number) =>
        Object.fromEntries(series.groupFields.map((field, index) => [field, points[at]?.groups[group]?.[index]]));
      const total = (group: number, count: "arrivals" | "completed" | "errors" | "dropped") =>
        points.reduce((sum, _, at) => sum + (counts(at, group)[count] ?? Number.NaN), 0);
      expect([total(0, "completed"), total(1, "completed")]).toEqual(record.groups?.map((group) => group.iterations));
      // Every one of search's 60 paced slots is in, run or dropped, and the drops add to the load's.
      expect(total(0, "arrivals")).toBe(60);
      expect(total(0, "completed") + total(0, "dropped")).toBe(60);
      expect(total(0, "dropped") + total(1, "dropped")).toBe(record.arrivals?.dropped);
      expect(total(1, "arrivals")).toBe(10);
      expect([total(0, "errors"), total(1, "errors")]).toEqual([0, 0]);
      // The feed starts at 1s: nothing of it before, in any count.
      expect(points[0]?.groups[1]).toEqual([0, 0, 0, 0, 0]);
      // The feed's arrivals show from the window its group started in (or the next, if it started on the edge of one).
      const startedIn = Math.floor((record.groups?.[1]?.startMs ?? Number.NaN) / 1000);
      expect((counts(startedIn, 1).arrivals ?? 0) + (counts(startedIn + 1, 1).arrivals ?? 0)).toBeGreaterThan(0);
      expect(total(1, "completed")).toBeGreaterThan(0);
      // Search's two users, one in each worker, about twenty slots due a second between them.
      expect(counts(1, 0).activeUsers).toBeGreaterThan(0);
      expect(Math.max(...points.map((_, at) => counts(at, 0).activeUsers ?? 0))).toBeLessThanOrEqual(2);
      expect(counts(1, 0).arrivals).toBeGreaterThan(5);
      // A p95 per scenario; the scenario's threshold points at its own, and the other two have theirs in order (the
      // run's error rate has none).
      const searchAt = record.scenarios.findIndex((each) => each.group === "search");
      expect(series.thresholdScenarios).toEqual([null, searchAt, null]);
      const feedAt = record.scenarios.findIndex((each) => each.group === "feed");
      // Each window holds a p95 for what completed in it, and none for what did not.
      points.forEach((point, at) => {
        const [run, threshold] = point.p95.thresholds ?? [];
        expect(run ?? null).toBeNull();
        expect((threshold ?? null) !== null).toBe((counts(at, 0).completed ?? 0) > 0);
        expect((point.p95.scenarios?.[feedAt] ?? null) !== null).toBe((counts(at, 1).completed ?? 0) > 0);
        if ((counts(at, 1).completed ?? 0) > 0) {
          expect(point.p95.scenarios).toHaveLength(2);
          expect(point.p95.scenarios?.[feedAt]).toBeGreaterThan(0);
        }
      });
    });

    it("says its periods on a dry run, and refuses one past the load's end before sending (AM3611)", { timeout: 60_000 }, async () => {
      project(feature, perfBlock());
      const before = cafe.hits();
      expect((await perf({ dryRun: true })).exitCode).toBe(0);
      expect(lines).toContain("Periods: search alone 0:00-0:01 (baseline) · under the feed 0:01-0:03");
      dir = join(workRoot, `project-${++counter}`);
      process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
      project(feature, perfBlock("4s"));
      const refusal = await refusalOf(perf());
      expect(refusal).toMatchObject({ code: "AM3611", exitCode: 2 });
      expect(refusal?.message).toContain('perf.periods "under the feed" closes at 4s');
      expect(cafe.hits()).toBe(before);
    });
  });

  describe("the duration ceiling on a load that counts iterations (PF36)", () => {
    const feature = `Feature: The café under load

  @perf
  Scenario: Read the menu
    When I read the menu
`;
    const stoppedLine =
      "The load reached its duration limit, 1s (environments.load.perf.limits.duration), so not every iteration ran.";
    const counted = `{ kind: "closed", vus: 2, iterations: 100000, pacing: "20ms" }`;

    for (const [shape, perfBlock, workers] of [
      ["with one model, in one process", `model: ${counted}`, 1],
      ["in a group, over two workers", `groups: { cafe: { select: "@perf", model: ${counted} } }`, 2],
    ] as const) {
      it(`stops it at the limit, ${shape}, and records why`, { timeout: 120_000 }, async () => {
        project(feature, `{ targets: [process.env.PERF_TEST_CAFE as string], limits: { duration: "1s" }, ${perfBlock} }`);
        const { exitCode } = await perf({ workers, formats: ["json:reports/load.json"] });
        // It did not run its course, and no threshold failed: as for a lost worker.
        expect(exitCode).toBe(1);
        expect(lines).toContain(stoppedLine);
        expect(lines).toContain("The load was stopped before it ran its course: these figures cover what ran.");
        const record = JSON.parse(readFileSync(join(dir, "reports/load.json"), "utf8")) as LoadSummaryRecord;
        expect(validateRecord(LOAD_SUMMARY_SCHEMA, record)).toEqual([]);
        expect(record.stoppedBy).toEqual({ limit: "duration", durationMs: 1000 });
        expect(record.stopped).toBe(true);
        expect(record.iterations).toBeGreaterThan(0);
        expect(record.iterations).toBeLessThan(200);
        expect(record.wallMs).toBeLessThan(10_000);
      });
    }
  });
});

describe("autometa perf --help", () => {
  it("names both formats", () => {
    const help = registerPerfCommand(new Command()).helpInformation().replace(/\s+/gu, " ");
    expect(help).toContain("json:<path>");
    expect(help).toContain("messages[:path]");
  });
});
