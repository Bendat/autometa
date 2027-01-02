// A load's worker process, in this process: the channel to the main process is faked, and `process.exit` caught.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isConsoleCaptured } from "@autometa/executor/internal";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { runLoadWorker } from "./load-worker";
import { PERF_PROTOCOL_VERSION, type LoadMainMessage, type LoadWorkerMessage } from "./pool-protocol";

const LOG_VARIABLE = "PERF_TEST_BAKERY_LOG";
const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = join(packageDir, ".conformance", "perf-load-worker");
const log = join(dir, "hooks");

const files = {
  "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
  environments: { load: { perf: { targets: ["http://127.0.0.1:9"], model: { kind: "closed", vus: 1, iterations: 1 } } } },
});
`,
  "src/suite.ts": `import { appendFileSync } from "node:fs";
import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
const note = (hook: string) => appendFileSync(process.env.PERF_TEST_BAKERY_LOG as string, hook);
// Set-up that takes a while, as signing in does.
root.BeforeAll(async () => {
  await new Promise((resolve) => setTimeout(resolve, 300));
  note("BeforeAll");
});
root.AfterAll(() => note("AfterAll"));
root.When("Maya buys a loaf", () => note("When"));
`,
  "src/features/bakery.feature": `Feature: The bakery under load

  @perf
  Scenario: Buy a loaf
    When Maya buys a loaf
`,
};

/** The bakery's share: one user, one iteration. */
const bakery = () => ({
  number: 1,
  cwd: dir,
  configPath: join(dir, "autometa.config.ts"),
  environment: "load",
  featureFiles: [join(dir, "src", "features", "bakery.feature")],
  mix: [{ scenario: "src/features/bakery.feature#The bakery under load › Buy a loaf", weight: 1 }],
  model: { kind: "closed" as const, vus: 1, iterations: 1 },
  seed: 1,
  warmUpMs: 0,
  beforeRun: [],
});

describe("a load's worker", () => {
  beforeAll(() => {
    rmSync(dir, { recursive: true, force: true });
    for (const [path, content] of Object.entries(files)) {
      const target = join(dir, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    process.env.AUTOMETA_CACHE_DIR = join(dir, ".cache");
    process.env[LOG_VARIABLE] = log;
  });
  afterAll(() => {
    delete process.env.AUTOMETA_CACHE_DIR;
    delete process.env[LOG_VARIABLE];
    rmSync(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(log, { force: true });
  });

  it("told to stop once it is ready, runs no iteration, tears down what it set up and gives the console back", { timeout: 120_000 }, async () => {
    const exited = new Promise<unknown>((resolve) => {
      vi.spyOn(process, "exit").mockImplementation(((code: unknown) => resolve(code)) as never);
    });
    const sent: LoadWorkerMessage[] = [];
    let receive: (message: LoadMainMessage) => void = () => undefined;
    runLoadWorker({
      send: (message, done) => {
        sent.push(message);
        if (message.type === "ready") receive({ type: "stop" });
        done?.();
      },
      onMessage: (handler) => void (receive = handler),
      onClose: () => undefined,
    });
    receive({ type: "load", version: PERF_PROTOCOL_VERSION, init: bakery() });
    expect([await exited, sent.filter((message) => message.type === "failed")]).toEqual([0, []]);
    expect(sent.map((message) => message.type)).toEqual(["ready", "done", "torn-down"]);
    expect(existsSync(log) ? readFileSync(log, "utf8") : "").toBe("BeforeAllAfterAll");
    expect(isConsoleCaptured()).toBe(false);
  });

  it("says it is ready only once its set-up has run, and starts its load's clock at the start", { timeout: 120_000 }, async () => {
    const exited = new Promise<unknown>((resolve) => {
      vi.spyOn(process, "exit").mockImplementation(((code: unknown) => resolve(code)) as never);
    });
    const sent: LoadWorkerMessage[] = [];
    let receive: (message: LoadMainMessage) => void = () => undefined;
    let atReady = "";
    let atStart = "";
    runLoadWorker({
      send: (message, done) => {
        sent.push(message);
        if (message.type === "ready") {
          atReady = existsSync(log) ? readFileSync(log, "utf8") : "";
          // The pool starts every worker once all are ready: here, a while after this one is.
          setTimeout(() => {
            atStart = readFileSync(log, "utf8");
            receive({ type: "start" });
          }, 200);
        }
        done?.();
      },
      onMessage: (handler) => void (receive = handler),
      onClose: () => undefined,
    });
    receive({ type: "load", version: PERF_PROTOCOL_VERSION, init: bakery() });
    expect([await exited, sent.filter((message) => message.type === "failed")]).toEqual([0, []]);
    expect(atReady).toBe("BeforeAll");
    // No iteration ran before the start: its schedule is counted from there, not from when its set-up ended.
    expect(atStart).toBe("BeforeAll");
    expect(readFileSync(log, "utf8")).toBe("BeforeAllWhenAfterAll");
  });

  it("refuses a main process of the protocol before this one, whose windows it would not fill", async () => {
    const exited = new Promise<unknown>((resolve) => {
      vi.spyOn(process, "exit").mockImplementation(((code: unknown) => resolve(code)) as never);
    });
    const sent: LoadWorkerMessage[] = [];
    let receive: (message: LoadMainMessage) => void = () => undefined;
    runLoadWorker({
      send: (message, done) => {
        sent.push(message);
        done?.();
      },
      onMessage: (handler) => void (receive = handler),
      onClose: () => undefined,
    });
    receive({ type: "load", version: PERF_PROTOCOL_VERSION - 1, init: {} as never });
    expect(await exited).toBe(1);
    expect(sent).toMatchObject([
      { type: "failed", error: { message: expect.stringContaining(`speaks protocol ${PERF_PROTOCOL_VERSION}`) } },
    ]);
  });
});
