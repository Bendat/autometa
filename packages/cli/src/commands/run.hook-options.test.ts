import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { registerTestListener, type EventEnvelope, type HookEvent } from "@autometa/events";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

/* eslint-disable @typescript-eslint/no-explicit-any */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-hook-options");

const HELD = "__autometaHookOptionsHeld";

const KINDS = ["Before", "After", "BeforeStep", "AfterStep", "BeforeFeature", "AfterFeature", "BeforeAll", "AfterAll", "BeforeRun", "AfterRun"] as const;
type Kind = (typeof KINDS)[number];

interface Held {
  seen: string[];
  /** What a hook saw after its run was over: its `signal`, a second or so late. */
  late: string[];
  [key: string]: unknown;
}

/**
 * A hook's `name` and `timeout` on a real run (D-100 6.2, 6.3, 6.5): a hook that overruns fails exactly as a hook that
 * threw, its `signal` aborts, and the failure names the hook in the tree's own words. Each project is written to a scratch
 * folder and run in this process, as `run.world-metadata.test.ts` does.
 */
describe("a hook's name and timeout, and a step's duration string, on a suite-tree project", () => {
  let dir = "";
  let counter = 0;
  let printed: string[] = [];
  let hookEvents: { type: string; kind: string; name: string | undefined; source: string | undefined; failed: boolean }[] = [];
  let stopListening: (() => void) | undefined;
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];

  beforeAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });
  });
  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    dir = join(workRoot, `project-${++counter}`);
    mkdirSync(dir, { recursive: true });
    process.env["AUTOMETA_CACHE_DIR"] = join(dir, ".cache");
    printed = [];
    hookEvents = [];
    (globalThis as Record<string, unknown>)[HELD] = { seen: [], late: [] } satisfies Held;
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        printed.push(stripVTControlCharacters(args.map(String).join(" ")));
      });
    }
    const record = (type: string) => (envelope: EventEnvelope<HookEvent>) => {
      const { hook, metadata } = envelope.event;
      hookEvents.push({ type, kind: hook.kind, name: hook.name, source: hook.source, failed: (metadata as { status?: string } | undefined)?.status === "failed" });
    };
    stopListening = registerTestListener({ onHookStarted: record("started"), onHookCompleted: record("completed") });
  });
  afterEach(() => {
    stopListening?.();
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>)[HELD];
    if (savedCache === undefined) {
      delete process.env["AUTOMETA_CACHE_DIR"];
    } else {
      process.env["AUTOMETA_CACHE_DIR"] = savedCache;
    }
  });

  const held = (): Held => (globalThis as Record<string, any>)[HELD] as Held;

  const scaffold = (suite: string, features: Record<string, string>): void => {
    const all: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["src/features"], steps: ["src/suite.ts"] } },
});
`,
      "src/suite.ts": suite,
      ...Object.fromEntries(Object.entries(features).map(([name, text]) => [`src/features/${name}.feature`, text])),
    };
    for (const [rel, content] of Object.entries(all)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const run = async () => {
    const messagesFile = join(dir, "reports", "run.ndjson");
    const summary = await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${messagesFile}`] });
    const messages = readFileSync(messagesFile, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as Record<string, any>);
    return { summary, messages, console: printed.join("\n") };
  };

  const hooksOf = (messages: Record<string, any>[]): Record<string, any>[] => messages.filter((m) => m["hook"] !== undefined).map((m) => m["hook"]);
  const failuresOf = (messages: Record<string, any>[]): string[] =>
    messages.filter((m) => m["testStepFinished"]?.testStepResult?.status === "FAILED").map((m) => m["testStepFinished"].testStepResult.message as string);

  /** The call at `line` of the project's `src/suite.ts`, as a failure names it: relative to the project, `/`, the line, no column. */
  const place = (line: number): RegExp => new RegExp(`\\(src/suite\\.ts:${line}\\)`);

  it("leaves no handler on the process once a run is over, however many runs it made", async () => {
    scaffold(
      `import { defineSuite } from "@autometa/autometa";
export const root = defineSuite({});
root.Given("a step", () => undefined);
`,
      { a: "Feature: A\n  Scenario: one\n    Given a step\n" }
    );
    const listeners = () => (["unhandledRejection", "uncaughtException", "exit"] as const).map((event) => process.listenerCount(event));
    // The first run of a process may install what stays for all of them.
    await run();
    const before = listeners();

    await run();
    await run();

    expect(listeners()).toEqual(before);
  });

  // ------------------------------------------------------------------------------------------------ every kind
  /**
   * A project whose hooks of `kind` are three, `a`, `bad` and `c`, run in the order c, bad, a for Before kinds and a, bad, c
   * for the others (the hook's `order`). `bad` throws or overruns, as `mode` says. Two features, three scenarios, the first
   * with two steps. Every hook writes what it ran into a list; an After hook with the highest order says how the scenario stood.
   */
  const kindProject = (kind: Kind, mode: "throw" | "overrun"): void => {
    scaffold(
      `import { defineSuite } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
const K = "${kind}" as const;
(root as any)[K]({ name: "a", order: 3 }, () => { held().seen.push(K + ":a"); });
(root as any)[K]({ name: "bad", order: 2${mode === "overrun" ? ", timeout: 50" : ""} }, async ({ signal }: any) => {
  held().seen.push(K + ":bad");
  ${mode === "throw" ? 'throw new Error("hook broke");' : 'await sleep(300);\n  held().late.push("signal aborted: " + signal.aborted);'}
});
(root as any)[K]({ name: "c", order: 1 }, () => { held().seen.push(K + ":c"); });
root.Given("a step", () => { held().seen.push("step"); });
root.After({ name: "witness", order: 100 }, ({ scenario }: any) => { held().seen.push("witness " + scenario.status + " " + (scenario.error !== undefined)); });
`,
      {
        a: `Feature: A
  Scenario: one
    Given a step
    And a step

  Scenario: two
    Given a step
`,
        b: `Feature: B
  Scenario: three
    Given a step
`,
      }
    );
  };

  /** What each kind's three hooks did, in order, over the whole run: the same whether `bad` threw or overran. */
  const HOOKS_RUN: Record<Kind, string[]> = {
    // A Before hook that fails stops the Before hooks after it: c ran, bad failed, a never ran. Once per scenario.
    Before: ["c", "bad", "c", "bad", "c", "bad"],
    // Every After hook runs, whichever failed, once per scenario.
    After: ["a", "bad", "c", "a", "bad", "c", "a", "bad", "c"],
    BeforeStep: ["c", "bad", "c", "bad", "c", "bad"],
    // The first step of "one" fails its scenario, so its second step never starts: three scenarios, three steps.
    AfterStep: ["a", "bad", "c", "a", "bad", "c", "a", "bad", "c"],
    // Once per feature file.
    BeforeFeature: ["c", "bad", "c", "bad"],
    AfterFeature: ["a", "bad", "c", "a", "bad", "c"],
    // Once per process.
    BeforeAll: ["c", "bad"],
    BeforeRun: ["c", "bad"],
    AfterAll: ["a", "bad", "c"],
    AfterRun: ["a", "bad", "c"],
  };

  describe.each(KINDS)("a %s hook that overruns its timeout", (kind) => {
    it("fails exactly as one that threw: the same hooks run, the same scenarios fail", async () => {
      kindProject(kind, "throw");
      const thrown = await run();
      const thrownHeld = held();
      (globalThis as Record<string, unknown>)[HELD] = { seen: [], late: [] } satisfies Held;
      printed = [];
      kindProject(kind, "overrun");
      const overran = await run();
      const overranHeld = held();

      expect(overranHeld.seen).toEqual(thrownHeld.seen);
      expect(overran.summary.scenarios.map((scenario) => scenario.status)).toEqual(thrown.summary.scenarios.map((scenario) => scenario.status));
      expect(overran.summary.failed).toBe(thrown.summary.failed);
      expect(overran.messages.filter((m) => m["testStepFinished"]).map((m) => m["testStepFinished"].testStepResult.status)).toEqual(
        thrown.messages.filter((m) => m["testStepFinished"]).map((m) => m["testStepFinished"].testStepResult.status)
      );

      // The three hooks of the kind ran as the kind's rule says.
      const ran = overranHeld.seen.filter((entry) => entry.startsWith(`${kind}:`)).map((entry) => entry.slice(kind.length + 1));
      expect(ran).toEqual(HOOKS_RUN[kind]);

      // What one says about itself, and the other: the thrown error, and the overrun named.
      expect(thrown.console).toContain("hook broke");
      expect(overran.console).toMatch(new RegExp(`${kind} hook "bad" ${place(8).source} timed out after 50ms`));
      expect(overran.console).not.toMatch(/Hook (before|after)/);
    }, 60_000);

    it("aborts the signal of the hook that overran", async () => {
      kindProject(kind, "overrun");
      await run();
      // The hook's own code goes on after its failure was reported: it finds its `signal` aborted.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(held().late.length).toBeGreaterThan(0);
      expect(new Set(held().late)).toEqual(new Set(["signal aborted: true"]));
    }, 60_000);
  });

  // ------------------------------------------------------------------------------------------------ Before and After
  describe("a Before hook that overruns", () => {
    const suite = `import { defineSuite } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
root.Before({ name: "warm cache", timeout: "100ms" }, async () => {
  held().seen.push("warm cache");
  await sleep(400);
});
root.Before({ name: "never" }, () => { held().seen.push("never"); });
root.Before(() => { held().seen.push("never, unnamed"); });
root.After({ name: "first after", order: 2 }, ({ scenario }: any) => {
  held().seen.push("first after: " + scenario.status + ": " + scenario.error?.message);
});
root.After({ name: "second after", order: 1 }, ({ scenario }: any) => {
  held().seen.push("second after: " + scenario.status);
});
root.Given("a step", () => { held().seen.push("step"); });
`;
    const feature = `Feature: Warm
  Scenario: the cache warms
    Given a step
`;

    it("fails the scenario, skips the later Before hooks and the steps, and every After hook sees `failed` and the timeout", async () => {
      scaffold(suite, { warm: feature });
      const { summary } = await run();
      expect(summary.failed).toBe(1);
      const seen = held().seen;
      expect(seen.slice(0, 2)).toEqual(["warm cache", expect.stringMatching(/^first after: failed: Before hook "warm cache" \(src\/suite\.ts:6\) timed out after 100ms$/)]);
      expect(seen[2]).toBe("second after: failed");
      expect(seen).toHaveLength(3);
    }, 60_000);
  });

  describe("an After hook that overruns", () => {
    it("fails the scenario and does not stop the other After hooks", async () => {
      scaffold(
        `import { defineSuite } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
root.After({ name: "flush metrics", timeout: "50ms", order: 3 }, async () => { held().seen.push("flush metrics"); await sleep(300); });
root.After({ name: "close the till", order: 2 }, () => { held().seen.push("close the till"); });
root.After({ order: 1 }, () => { held().seen.push("unnamed after"); });
root.Given("a step", () => { held().seen.push("step"); });
`,
        { flush: "Feature: Flush\n  Scenario: metrics flush\n    Given a step\n" }
      );
      const { summary, messages } = await run();
      expect(summary.failed).toBe(1);
      expect(held().seen).toEqual(["step", "flush metrics", "close the till", "unnamed after"]);
      expect(failuresOf(messages)).toEqual([expect.stringMatching(/^ExecutionTimeoutError: After hook "flush metrics" \(src\/suite\.ts:6\) timed out after 50ms/)]);
    }, 60_000);
  });

  describe("an AfterStep hook that overruns", () => {
    it("fails the step's scenario and does not stop the other AfterStep hooks", async () => {
      scaffold(
        `import { defineSuite } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
root.AfterStep({ name: "screenshot", timeout: 50, order: 3 }, async ({ step }: any) => { held().seen.push("screenshot " + step.status); await sleep(300); });
root.AfterStep({ name: "log the step", order: 2 }, ({ step }: any) => { held().seen.push("log the step " + step.status); });
root.AfterStep({ order: 1 }, ({ step }: any) => { held().seen.push("unnamed " + step.status); });
root.Given("a step", () => { held().seen.push("step"); });
root.After(({ scenario }: any) => { held().seen.push("after: " + scenario.status); });
`,
        { shot: "Feature: Shot\n  Scenario: a screenshot\n    Given a step\n    And a step\n" }
      );
      const { summary, messages } = await run();
      expect(summary.failed).toBe(1);
      // The first step passed, the first AfterStep hook overran, and the other two still ran; the scenario stopped there.
      expect(held().seen).toEqual(["step", "screenshot passed", "log the step passed", "unnamed passed", "after: failed"]);
      expect(failuresOf(messages)).toEqual([expect.stringMatching(/^ExecutionTimeoutError: AfterStep hook "screenshot" \(src\/suite\.ts:6\) timed out after 50ms/)]);
    }, 60_000);
  });

  // ------------------------------------------------------------------------------------------------ the words
  describe("the failure text", () => {
    const suite = `import { defineSuite } from "@autometa/autometa";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
root.Before({ name: "warm cache", timeout: 50 }, async () => { await sleep(300); });
root.Given("a step", () => undefined);
`;
    const unnamed = `import { defineSuite } from "@autometa/autometa";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
root.Before({ timeout: 50 }, async () => { await sleep(300); });
root.Given("a step", () => undefined);
`;
    const feature = "Feature: Words\n  Scenario: a hook overruns\n    Given a step\n";

    it("names a named hook in the tree's words, in the error, the console, the hook events and the Messages stream", async () => {
      scaffold(suite, { words: feature });
      const { messages, console: output } = await run();
      const text = /^Before hook "warm cache" \(src\/suite\.ts:5\) timed out after 50ms$/;
      // The error the Messages stream carries
      const [failure] = failuresOf(messages);
      expect(failure).toMatch(/^ExecutionTimeoutError: Before hook "warm cache" \(src\/suite\.ts:5\) timed out after 50ms/);
      // The console
      expect(output).toMatch(/ExecutionTimeoutError: Before hook "warm cache" \(src\/suite\.ts:5\) timed out after 50ms/);
      expect(output).not.toMatch(/beforeScenario/);
      // The catalogue: the hook is `warm cache`, at the author's line
      const catalogued = hooksOf(messages).find((hook) => hook["name"] === "warm cache");
      expect(catalogued).toMatchObject({ name: "warm cache", type: "BEFORE_TEST_CASE", sourceReference: { uri: "src/suite.ts", location: { line: 5 } } });
      // The hook events: the name and the author's call site (as the executor words a hook's source), and the failed one is marked
      const warm = hookEvents.filter((event) => event.name === "warm cache");
      expect(warm.map((event) => event.type)).toEqual(["started", "completed"]);
      expect(warm.every((event) => /src\/suite\.ts:5:\d+$/.test(event.source ?? ""))).toBe(true);
      expect(warm[1]?.failed).toBe(true);
      expect(failure?.replace(/^ExecutionTimeoutError: /, "").split("\n")[0]).toMatch(text);
    }, 60_000);

    it("says the kind and the line for a hook with no name, and gives the Messages stream no name for it", async () => {
      scaffold(unnamed, { words: feature });
      const { messages, console: output } = await run();
      expect(failuresOf(messages)[0]).toMatch(/^ExecutionTimeoutError: Before hook \(src\/suite\.ts:5\) timed out after 50ms/);
      expect(output).toMatch(/ExecutionTimeoutError: Before hook \(src\/suite\.ts:5\) timed out after 50ms/);
      const catalogued = hooksOf(messages).filter((hook) => hook["sourceReference"]?.uri === "src/suite.ts");
      expect(catalogued).toHaveLength(1);
      expect(catalogued[0]).not.toHaveProperty("name");
      expect(catalogued[0]).toMatchObject({ type: "BEFORE_TEST_CASE", sourceReference: { uri: "src/suite.ts", location: { line: 5 } } });
      const events = hookEvents.filter((event) => /src\/suite\.ts:5:\d+$/.test(event.source ?? ""));
      expect(events.map((event) => [event.type, event.name])).toEqual([["started", undefined], ["completed", undefined]]);
    }, 60_000);

    it("names a hook that threw in the catalogue and the events as well, and leaves its error as it was thrown", async () => {
      scaffold(
        `import { defineSuite } from "@autometa/autometa";

export const root = defineSuite({});
root.Before({ name: "warm cache" }, () => { throw new Error("the cache is cold"); });
root.Given("a step", () => undefined);
`,
        { words: feature }
      );
      const { messages } = await run();
      expect(hooksOf(messages).find((hook) => hook["name"] === "warm cache")).toMatchObject({ sourceReference: { uri: "src/suite.ts", location: { line: 4 } } });
      expect(failuresOf(messages)[0]).toMatch(/^Error: the cache is cold/);
      expect(hookEvents.filter((event) => event.name === "warm cache").map((event) => event.type)).toEqual(["started", "completed"]);
    }, 60_000);

    it("names a process hook by its own kind and name, in the catalogue and in the failure", async () => {
      scaffold(
        `import { defineSuite } from "@autometa/autometa";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const root = defineSuite({});
root.BeforeAll({ name: "boot", timeout: 50 }, async () => { await sleep(300); });
root.BeforeRun(() => undefined);
root.Given("a step", () => undefined);
`,
        { words: feature }
      );
      const { messages, console: output } = await run();
      expect(output).toMatch(/ExecutionTimeoutError: BeforeAll hook "boot" \(src\/suite\.ts:5\) timed out after 50ms/);
      const catalogued = hooksOf(messages).filter((hook) => hook["sourceReference"]?.uri === "src/suite.ts");
      expect(catalogued.map((hook) => [hook["name"], hook["type"], hook["sourceReference"].location.line])).toEqual([
        ["boot", "BEFORE_TEST_RUN", 5],
        [undefined, "BEFORE_TEST_RUN", 6],
      ]);
    }, 60_000);
  });

  // ------------------------------------------------------------------------------------------------ steps
  describe("a step's timeout as a duration string", () => {
    const suite = `import { defineSuite, defineStepPack } from "@autometa/autometa";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const spin = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) {} };
const pack = defineStepPack("slow things", {}, ({ Given }) => {
  Given("a slow pack step", { timeout: "50ms" }, async () => { await sleep(300); });
  Given("a pack step in time", { timeout: "5s" }, async () => { await sleep(10); });
});
export const root = defineSuite({ use: [pack] });
root.Given("a slow step", { timeout: "50ms" }, async () => { await sleep(300); });
root.Given("a step in time", { timeout: "5s" }, async () => { await sleep(10); });
root.Given("a step in milliseconds", { timeout: 50 }, async () => { await sleep(300); });
root.Given("a synchronous step", { timeout: 50 }, () => { spin(150); });
root.Given("a synchronous step in time", { timeout: "5s" }, () => { spin(5); });
`;

    it.each([
      ["a slow step", "a slow step"],
      ["a slow pack step", "a slow pack step"],
      ["a step in milliseconds", "a step in milliseconds"],
      ["a synchronous step", "a synchronous step"],
    ])("fails %s that overruns, naming the step and its limit in milliseconds", async (step, text) => {
      scaffold(suite, { slow: `Feature: Slow\n  Scenario: overruns\n    Given ${step}\n` });
      const { summary, messages } = await run();
      expect(summary.failed).toBe(1);
      expect(failuresOf(messages)[0]).toMatch(new RegExp(`^ExecutionTimeoutError: Step "Given ${text}" timed out after 50ms`));
    }, 60_000);

    it("lets a step finish inside its limit", async () => {
      scaffold(suite, { quick: "Feature: Quick\n  Scenario: in time\n    Given a step in time\n    And a pack step in time\n    And a synchronous step in time\n" });
      const { summary } = await run();
      expect(summary).toMatchObject({ passed: 1, failed: 0 });
    }, 60_000);
  });
});
