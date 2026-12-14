import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { registerTestListener, type EventEnvelope, type HookEvent } from "@autometa/events";
import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerRunCommand, runFeatures } from "./run";

/* eslint-disable @typescript-eslint/no-explicit-any */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-rule-hooks");

const HELD = "__autometaRuleHooksHeld";

interface Held {
  seen: string[];
  /** What a hook saw after its run was over: its `signal`, a second or so late. */
  late: string[];
  [key: string]: unknown;
}

/**
 * `BeforeRule` and `AfterRule` on a real run of the standalone runtime (D-100 6.1): they run once for each `Rule:`, around
 * its scenarios and inside the feature's own hooks, never for a scenario outside a rule, and a failing one fails the run
 * while every `AfterRule` still runs. Each project is written to a scratch folder and run in this process, as
 * `run.hook-options.test.ts` does.
 */
describe("BeforeRule and AfterRule on a suite-tree project", () => {
  let dir = "";
  let counter = 0;
  let printed: string[] = [];
  let hookEvents: { type: string; kind: string; name: string | undefined; source: string | undefined; failed: boolean }[] = [];
  let stopListening: (() => void) | undefined;
  const savedCache = process.env["AUTOMETA_CACHE_DIR"];
  const savedExitCode = process.exitCode;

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
    process.exitCode = undefined;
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
    process.exitCode = savedExitCode;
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

  /** What the standalone command sets as the process exit code, through the command itself. */
  const exitCodeOfCommand = async (): Promise<number | string | undefined> => {
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const program = new Command().exitOverride();
    registerRunCommand(program);
    await program.parseAsync(["node", "autometa", "run", "--standalone"]);
    return process.exitCode;
  };

  const hooksOf = (messages: Record<string, any>[]): Record<string, any>[] => messages.filter((m) => m["hook"] !== undefined).map((m) => m["hook"]);

  // ------------------------------------------------------------------------------------------------ the features
  /** Two rules, and a scenario outside any rule, in one feature. */
  const CAFE = `@shop
Feature: Cafe
  Scenario: loose
    Given a step

  @morning
  Rule: opening
    Scenario: sweep
      Given a step
    Scenario: brew
      Given a step

  Rule: closing
    Scenario: count
      Given a step
`;
  /** A second feature, with one rule: the hooks of a rule belong to its feature file. */
  const BAKERY = `Feature: Bakery
  Rule: ovens
    Scenario: bake
      Given a step
`;

  const suite = (hooks: string): string => `import { defineSuite } from "@autometa/autometa";

const held = () => (globalThis as any)["${HELD}"];
export const root = defineSuite({});
root.Given("a step", () => { held().seen.push("step"); });
${hooks}`;

  describe("when every hook passes", () => {
    it("run once for each rule, in the order of their `order`, inside the feature's hooks, and not for the loose scenario", async () => {
      scaffold(
        suite(`root.BeforeFeature(() => { held().seen.push("before feature"); });
root.AfterFeature(() => { held().seen.push("after feature"); });
root.BeforeRule({ name: "root before" }, ({ rule }: any) => { held().seen.push("root before " + rule.name); });
root.BeforeRule({ name: "root first", order: 1 }, ({ rule }: any) => { held().seen.push("root first " + rule.name); });
root.AfterRule({ name: "root after" }, ({ rule }: any) => { held().seen.push("root after " + rule.name); });
root.AfterRule({ name: "root last", order: 1 }, ({ rule }: any) => { held().seen.push("root last " + rule.name); });
`),
        { cafe: CAFE }
      );
      const { summary } = await run();
      expect(summary.failed).toBe(0);
      expect(summary.total).toBe(4);
      expect(held().seen).toEqual([
        "before feature",
        // the loose scenario: no rule hook
        "step",
        "root first opening", "root before opening", "step", "step", "root after opening", "root last opening",
        "root first closing", "root before closing", "step", "root after closing", "root last closing",
        "after feature",
      ]);
    }, 60_000);

    it("are told the rule's name and its own and its feature's tags, and match a hook's `tags` against them", async () => {
      scaffold(
        suite(`root.BeforeRule(({ rule, feature }: any) => { held().seen.push(rule.name + " " + JSON.stringify(rule.tags) + " in " + feature.name); });
root.BeforeRule({ tags: "@morning" }, ({ rule }: any) => { held().seen.push("morning " + rule.name); });
root.BeforeRule({ tags: "@shop and not @morning" }, ({ rule }: any) => { held().seen.push("not morning " + rule.name); });
root.AfterRule({ tags: "@nowhere" }, () => { held().seen.push("never"); });
`),
        { cafe: CAFE }
      );
      await run();
      expect(held().seen.filter((entry) => entry !== "step")).toEqual([
        'opening ["@shop","@morning"] in Cafe',
        "morning opening",
        'closing ["@shop"] in Cafe',
        "not morning closing",
      ]);
    }, 60_000);

    it("run again for each feature file that has rules, and send hook events of their own kind with the hook's name and place", async () => {
      scaffold(
        suite(`root.BeforeRule({ name: "open the till" }, () => { held().seen.push("open"); });
root.AfterRule({ name: "close the till" }, () => { held().seen.push("close"); });
`),
        { cafe: CAFE, bakery: BAKERY }
      );
      const { messages } = await run();
      expect(held().seen.filter((entry) => entry !== "step")).toEqual(["open", "close", "open", "close", "open", "close"]);
      const kinds = hookEvents.filter((event) => event.name === "open the till" || event.name === "close the till");
      expect(kinds.map((event) => `${event.type} ${event.kind} ${event.name}`)).toEqual(
        Array.from({ length: 3 }, () => [
          "started beforeRule open the till",
          "completed beforeRule open the till",
          "started afterRule close the till",
          "completed afterRule close the till",
        ]).flat()
      );
      expect(kinds.every((event) => /src\/suite\.ts:\d+:\d+$/.test(event.source ?? ""))).toBe(true);
      expect(hooksOf(messages).map((hook) => hook["name"]).filter((name) => name === "open the till" || name === "close the till").sort()).toEqual(["close the till", "open the till"]);
    }, 60_000);

    it("run a cleanup a rule hook added when the rule ends, after the rule's AfterRule hooks", async () => {
      scaffold(
        suite(`root.BeforeRule(({ cleanup, rule }: any) => { cleanup.add("close the till", () => { held().seen.push("till closed " + rule.name); }); });
root.AfterRule(({ rule }: any) => { held().seen.push("after rule " + rule.name); });
root.BeforeFeature(({ cleanup }: any) => { cleanup.add("lock up", () => { held().seen.push("locked up"); }); });
`),
        { cafe: CAFE }
      );
      const { messages } = await run();
      expect(held().seen.filter((entry) => entry !== "step")).toEqual([
        "after rule opening", "till closed opening",
        "after rule closing", "till closed closing",
        "locked up",
      ]);
      // The executor's own hook is in the catalogue by name, as the feature's is.
      expect(hooksOf(messages).map((hook) => hook["name"])).toContain("Autometa: rule cleanups");
    }, 60_000);
  });

  describe("when a BeforeRule hook fails", () => {
    const failing = suite(`root.BeforeRule({ name: "open the till" }, ({ rule }: any) => {
  held().seen.push("before " + rule.name);
  if (rule.name === "opening") {
    throw new Error("till stuck");
  }
});
root.BeforeRule({ name: "never" }, ({ rule }: any) => { held().seen.push("second before " + rule.name); });
root.AfterRule({ name: "count the till", order: 2 }, ({ rule }: any) => { held().seen.push("after " + rule.name); });
root.AfterRule({ name: "lock the door", order: 1 }, ({ rule }: any) => { held().seen.push("second after " + rule.name); });
root.AfterFeature(() => { held().seen.push("after feature"); });
`);

    // The run's own handling of a failed scope hook is the runtime's and the executor's, as it is for a feature's hook: a
    // rule hook fails the way a BeforeFeature hook does, and these cases pin what belongs to the rule hooks themselves.
    it("stops the Before hooks after it, still runs every AfterRule hook and AfterFeature, and leaves the next rule alone", async () => {
      scaffold(failing, { cafe: CAFE });
      const { console: output } = await run();
      expect(held().seen.filter((entry) => entry !== "step")).toEqual([
        // opening: the first BeforeRule threw, the second never ran, both AfterRule hooks did
        "before opening", "after opening", "second after opening",
        // closing is a rule of its own, and its hooks ran
        "before closing", "second before closing", "after closing", "second after closing",
        "after feature",
      ]);
      // The loose scenario is not a rule's: no rule hook ran before it, and its step ran.
      expect(held().seen[0]).toBe("step");
      expect(output).toContain("till stuck");
    }, 60_000);

    it("reports the failing hook by its name and kind, once, in the hook events and the Messages stream", async () => {
      scaffold(failing, { cafe: CAFE });
      const { messages } = await run();
      expect(hooksOf(messages).find((entry) => entry["name"] === "open the till")).toBeDefined();
      const failed = hookEvents.filter((event) => event.name === "open the till" && event.type === "completed" && event.failed);
      expect(failed.map((event) => event.kind)).toEqual(["beforeRule"]);
      // The second BeforeRule of the failing rule never started; it started once, for the rule after it.
      expect(hookEvents.filter((event) => event.name === "never" && event.type === "started")).toHaveLength(1);
    }, 60_000);

    it("fails the run: the rule's scenarios fail with the hook's error and run none of their steps, and the other scenarios pass", async () => {
      scaffold(failing, { cafe: CAFE });
      const { summary, messages } = await run();
      expect(summary).toMatchObject({ total: 4, passed: 2, failed: 2, success: false });
      expect(summary.scenarios.map((scenario) => [scenario.name, scenario.status, scenario.error?.message])).toEqual([
        ["loose", "passed", undefined],
        ["sweep", "failed", "till stuck"],
        ["brew", "failed", "till stuck"],
        ["count", "passed", undefined],
      ]);
      // The loose scenario's step and the closing rule's step ran; the opening rule's two did not.
      expect(held().seen.filter((entry) => entry === "step")).toHaveLength(2);
      expect(messages.find((message) => message["testRunFinished"])?.["testRunFinished"].success).toBe(false);
    }, 60_000);

    it("exits 1", async () => {
      scaffold(failing, { cafe: CAFE });
      expect(await exitCodeOfCommand()).toBe(1);
    }, 60_000);
  });

  describe("when an AfterRule hook fails", () => {
    const afterFails = suite(`root.AfterRule({ name: "count the till" }, ({ rule }: any) => {
  held().seen.push("after " + rule.name);
  throw new Error("count wrong");
});
root.AfterFeature(() => { held().seen.push("after feature"); });
`);

    it("leaves the scenarios as they were, fails the run, and names the hook in a line under the summary", async () => {
      scaffold(afterFails, { cafe: CAFE });
      const { summary } = await run();
      expect(summary).toMatchObject({ total: 4, passed: 4, failed: 0, success: false });
      // Both rules ended, and the feature's own hooks ran after them.
      expect(held().seen.filter((entry) => entry !== "step")).toEqual(["after opening", "after closing", "after feature"]);
      const line = printed.find((entry) => entry.includes("count wrong") && entry.includes("AfterRule"));
      expect(line).toBeDefined();
      expect(line).toMatch(/src\/suite\.ts:\d+/u);
    }, 60_000);

    it("exits 1", async () => {
      scaffold(afterFails, { cafe: CAFE });
      expect(await exitCodeOfCommand()).toBe(1);
    }, 60_000);
  });

  describe("when an AfterRule hook fails and a BeforeRule hook overruns", () => {
    it("runs the other AfterRule hooks and the rule's cleanups, and names the hook as the tree does", async () => {
      scaffold(
        suite(`const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
root.BeforeRule({ name: "open the till", timeout: "500ms" }, async ({ rule }: any) => { if (rule.name === "closing") { await sleep(1500); } });
root.BeforeRule(({ cleanup, rule }: any) => { cleanup.add("close the till", () => { held().seen.push("till closed " + rule.name); }); });
root.AfterRule({ name: "count the till", order: 2 }, () => { throw new Error("count wrong"); });
root.AfterRule({ name: "lock the door", order: 1 }, ({ rule }: any) => { held().seen.push("locked " + rule.name); });
`),
        { cafe: CAFE }
      );
      const { console: output } = await run();
      expect(held().seen.filter((entry) => entry !== "step")).toEqual([
        "locked opening", "till closed opening",
        // closing: the first BeforeRule overran, so the second never registered its cleanup; the AfterRule hooks still ran
        "locked closing",
      ]);
      expect(output).toContain("count wrong");
      expect(output).toMatch(/BeforeRule hook "open the till" \(src\/suite\.ts:7\) timed out after 500ms/);
    }, 60_000);
  });
});
