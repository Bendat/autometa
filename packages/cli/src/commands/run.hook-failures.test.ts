import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { Command } from "commander";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { registerRunCommand, runFeatures, type RunCommandResult } from "./run";

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workRoot = join(packageDir, ".conformance", "run-hook-failures");

const HELD = "__autometa_hook_failures__";
const BOOM = "the hook broke";

// Computed, because the turbo lint rule rejects a literal name that turbo.json does not declare. The key is declared
// secret in the project, so its value is registered with the redactor the first time a node reads its env.
const TOKEN_KEY = "CAFE_TILL_TOKEN";
const SECRET = "till-secret-9f3a7c21";
const MASK = `‹${TOKEN_KEY}›`;

const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_STANDALONE_LEGACY",
  TOKEN_KEY,
];

interface Held {
  steps: string[];
  afters: string[];
}

interface Envelope {
  readonly testCaseStarted?: { readonly id: string; readonly testCaseId: string };
  readonly testCaseFinished?: { readonly testCaseStartedId: string; readonly willBeRetried: boolean };
  readonly testStepFinished?: {
    readonly testCaseStartedId: string;
    readonly testStepId: string;
    readonly testStepResult: { readonly status: string; readonly message?: string };
  };
  readonly testRunHookFinished?: { readonly testRunHookStartedId: string; readonly result: { readonly status: string; readonly message?: string } };
  readonly testRunFinished?: { readonly success: boolean };
}

type HookKind = "BeforeRun" | "BeforeAll" | "BeforeFeature" | "AfterFeature" | "AfterAll" | "AfterRun";

const BEFORE_KINDS: readonly HookKind[] = ["BeforeRun", "BeforeAll", "BeforeFeature"];
const AFTER_KINDS: readonly HookKind[] = ["AfterFeature", "AfterAll", "AfterRun"];

/**
 * A feature or process hook that throws, in a standalone run of a suite-tree project with two features and three
 * scenarios. A failed Before hook fails the scenarios that need it, with the hook's error; a failed After hook leaves
 * the scenarios as they were and fails the run. Either way the run exits 1.
 */
describe("a failing feature or process hook, in a standalone run", () => {
  const saved: Record<string, string | undefined> = {};
  let dir = "";
  let counter = 0;
  let printed: string[] = [];
  const savedExitCode = process.exitCode;

  beforeAll(() => {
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
    process.env["AUTOMETA_CACHE_DIR"] = join(dir, ".cache");
    printed = [];
    process.exitCode = undefined;
    (globalThis as Record<string, unknown>)[HELD] = { steps: [], afters: [] } satisfies Held;
    for (const method of ["log", "warn", "error"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        printed.push(stripVTControlCharacters(args.map(String).join(" ")));
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as Record<string, unknown>)[HELD];
    process.exitCode = savedExitCode;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const held = (): Held => (globalThis as Record<string, unknown>)[HELD] as Held;

  /** The suite's hook sits on line 7 of the file, which the summary line must name. */
  const suiteWith = (hook: string): string => `import { defineSuite } from "@autometa/core";

const held = () => (globalThis as any)["${HELD}"];

export const root = defineSuite({});
root.Given("the till is open", () => { held().steps.push("step"); });
${hook}
root.After(() => { held().afters.push("after"); });
`;

  const HOOK_LINE = 7;

  const throwing = (kind: HookKind, options = ""): string =>
    `root.${kind}(${options}() => { throw new Error("${BOOM}"); });`;

  const scaffold = (suite: string, features?: Record<string, string>): void => {
    const files: Record<string, string> = {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
  },
});
`,
      "src/suite.ts": suite,
      "src/features/a.feature": `Feature: A
  Scenario: first
    Given the till is open

  Scenario: second
    Given the till is open
`,
      "src/features/b.feature": `Feature: B
  Scenario: third
    Given the till is open
`,
      ...features,
    };
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, ...rel.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
  };

  const messagesFile = (): string => join(dir, "reports", "run.ndjson");

  const run = async (): Promise<{ readonly summary: RunCommandResult; readonly console: string; readonly messages: Envelope[] }> => {
    const summary = await runFeatures({ cwd: dir, mode: "standalone", formats: [`messages:${messagesFile()}`] });
    return {
      summary,
      console: printed.join("\n"),
      messages: readFileSync(messagesFile(), "utf8")
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Envelope),
    };
  };

  /** What the standalone command sets as the process exit code, through the command itself. */
  const exitCodeOfCommand = async (): Promise<number | string | undefined> => {
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    const program = new Command().exitOverride();
    registerRunCommand(program);
    await program.parseAsync(["node", "autometa", "run", "--standalone"]);
    return process.exitCode;
  };

  /** The status of each test case, in the order they finished, with the failure messages of its steps. */
  const cases = (messages: readonly Envelope[]): { readonly status: string; readonly messages: string[] }[] => {
    const finished = messages.flatMap((message) => (message.testStepFinished ? [message.testStepFinished] : []));
    return messages
      .flatMap((message) => (message.testCaseFinished ? [message.testCaseFinished] : []))
      .map(({ testCaseStartedId }) => {
        const steps = finished.filter((step) => step.testCaseStartedId === testCaseStartedId);
        const failed = steps.filter((step) => step.testStepResult.status === "FAILED");
        return {
          status: failed.length > 0 ? "FAILED" : "OTHER",
          messages: failed.map((step) => step.testStepResult.message ?? ""),
        };
      });
  };

  describe.each(BEFORE_KINDS)("a %s hook that throws", (kind) => {
    it("fails every scenario that needs it, with the hook's error, and runs none of their steps", async () => {
      scaffold(suiteWith(throwing(kind)));

      const { summary, console: output, messages } = await run();

      expect(summary).toMatchObject({ total: 3, passed: 0, failed: 3, success: false });
      expect(summary.scenarios.map((scenario) => [scenario.name, scenario.status, scenario.error?.message])).toEqual([
        ["first", "failed", BOOM],
        ["second", "failed", BOOM],
        ["third", "failed", BOOM],
      ]);
      expect(held().steps).toEqual([]);
      expect(output).toMatch(/Total: 3 \| Failed: 3 \|/u);
      expect(output).not.toContain("Passed:");

      // The Messages stream shows each scenario as a failed test case carrying the hook's error.
      const results = cases(messages);
      expect(results).toHaveLength(3);
      for (const result of results) {
        expect(result.status).toBe("FAILED");
        expect(result.messages.join("\n")).toContain(BOOM);
      }
      expect(messages.find((message) => message.testRunFinished)?.testRunFinished?.success).toBe(false);
    }, 60_000);

    it("exits 1", async () => {
      scaffold(suiteWith(throwing(kind)));
      expect(await exitCodeOfCommand()).toBe(1);
    }, 60_000);

    it("still runs each scenario's After hooks, as it does when a scenario's own Before hook fails", async () => {
      scaffold(suiteWith(throwing(kind)));
      await run();
      expect(held().afters).toEqual(["after", "after", "after"]);
    }, 60_000);
  });

  describe.each(AFTER_KINDS)("an %s hook that throws", (kind) => {
    it("leaves the scenarios as they were, fails the run, and names the hook in the summary", async () => {
      scaffold(suiteWith(throwing(kind)));

      const { summary, console: output, messages } = await run();

      expect(summary).toMatchObject({ total: 3, passed: 3, failed: 0, success: false });
      expect(held().steps).toEqual(["step", "step", "step"]);
      expect(output).toMatch(/Total: 3 \| Passed: 3 \|/u);
      expect(output).not.toContain("Failed:");

      // One line names the hook (its kind, its call site) and its error.
      const line = printed.find((entry) => entry.includes(BOOM) && entry.includes(kind));
      expect(line).toBeDefined();
      expect(line).toContain(`src/suite.ts:${HOOK_LINE}`);

      expect(cases(messages).map((result) => result.status)).toEqual(["OTHER", "OTHER", "OTHER"]);
      expect(messages.find((message) => message.testRunFinished)?.testRunFinished?.success).toBe(false);
    }, 60_000);

    it("exits 1", async () => {
      scaffold(suiteWith(throwing(kind)));
      expect(await exitCodeOfCommand()).toBe(1);
    }, 60_000);
  });

  it("fails only the scenarios of the feature a BeforeFeature hook belongs to", async () => {
    scaffold(suiteWith(throwing("BeforeFeature", `{ tags: "@broken" }, `)), {
      "src/features/a.feature": `@broken
Feature: A
  Scenario: first
    Given the till is open

  Scenario: second
    Given the till is open
`,
    });

    const { summary } = await run();

    expect(summary).toMatchObject({ total: 3, passed: 1, failed: 2, success: false });
    expect(summary.scenarios.map((scenario) => [scenario.name, scenario.status])).toEqual([
      ["first", "failed"],
      ["second", "failed"],
      ["third", "passed"],
    ]);
    expect(held().steps).toEqual(["step"]);
  }, 60_000);

  it("fails a feature's scenarios whether they sit in a rule, an outline or the feature itself", async () => {
    scaffold(suiteWith(throwing("BeforeFeature")), {
      "src/features/a.feature": `Feature: A
  Scenario: plain
    Given the till is open

  Rule: tidy
    Scenario: in a rule
      Given the till is open

  Scenario Outline: rows
    Given the till is open

    Examples:
      | n |
      | 1 |
      | 2 |
`,
      "src/features/b.feature": `Feature: B
  Scenario: other
    Given the till is open
`,
    });

    const { summary } = await run();

    expect(summary).toMatchObject({ total: 5, passed: 0, failed: 5, success: false });
    expect(held().steps).toEqual([]);
  }, 60_000);

  it("passes, exits 0 and prints an unchanged summary when no hook fails", async () => {
    scaffold(suiteWith("root.BeforeRun(() => undefined);\nroot.AfterRun(() => undefined);"));

    const { summary, console: output, messages } = await run();

    expect(summary).toMatchObject({ total: 3, passed: 3, failed: 0, success: true });
    expect(held().steps).toEqual(["step", "step", "step"]);
    expect(output).toMatch(/Environment: default \| Total: 3 \| Passed: 3 \| Duration: [^|]+$/mu);
    expect(output).not.toContain("hook failed");
    expect(messages.find((message) => message.testRunFinished)?.testRunFinished?.success).toBe(true);

    expect(await exitCodeOfCommand()).toBeUndefined();
  }, 60_000);

  it.each([["AfterFeature"], ["AfterAll"], ["AfterRun"]] as const)(
    "masks a secret in what an %s hook threw, in the summary and in the Messages stream",
    async (kind) => {
      process.env[TOKEN_KEY] = SECRET;
      scaffold(`import { defineEnv, defineSuite, e } from "@autometa/core";

export const root = defineSuite({
  env: defineEnv({ ${TOKEN_KEY}: e.string().secret() }),
});
root.Given("the till is open", ({ env }: any) => {
  void env.${TOKEN_KEY};
});
root.${kind}(({ env }: any) => {
  throw new Error(\`the till refused \${env.${TOKEN_KEY}}\`);
});
`);

      const { console: output, messages, summary } = await run();

      expect(summary.success).toBe(false);
      expect(output).toContain(MASK);
      expect(output).not.toContain(SECRET);
      const text = JSON.stringify(messages);
      expect(text).toContain(MASK);
      expect(text).not.toContain(SECRET);
    },
    60_000
  );

  describe("a worker fixture whose teardown throws", () => {
    /** One worker fixture, read by the step, whose teardown throws; `after` adds a hook of its own to it. */
    const suiteWithFixture = (teardown: string, after = ""): string => `import { defineSuite } from "@autometa/core";

export const root = defineSuite({
  fixtures: ({ fixture }: any) => ({
    till: fixture(({ cleanup }: any) => {
      cleanup.add("till", () => { ${teardown} });
      return "till";
    }, { scope: "worker" }),
  }),
} as never);
root.Given("the till is open", ({ app }: any) => { void app.till; });
${after}
`;
    const lines = (output: string): string[] => output.split("\n").filter((line) => line.startsWith("✗"));

    it("is listed beside an AfterAll hook that also threw, and both reach the end of the Messages stream", async () => {
      scaffold(suiteWithFixture(`throw new Error("the till would not close");`, throwing("AfterAll")));

      const { summary, console: output, messages } = await run();

      expect(summary).toMatchObject({ total: 3, passed: 3, failed: 0, success: false });
      const shown = lines(output);
      expect(shown).toHaveLength(2);
      expect(shown.filter((line) => line.includes("AfterAll") && line.includes(BOOM))).toHaveLength(1);
      expect(shown.filter((line) => line.includes("the till would not close") && !line.includes("AfterAll"))).toHaveLength(1);
      const message = messages.find((entry) => entry.testRunFinished)?.testRunFinished?.message ?? "";
      expect(message).toContain(BOOM);
      expect(message).toContain("the till would not close");
      expect(await exitCodeOfCommand()).toBe(1);
    }, 60_000);

    it("fails the run on its own, with one line", async () => {
      scaffold(suiteWithFixture(`throw new Error("the till would not close");`));

      const { summary, console: output, messages } = await run();

      expect(summary).toMatchObject({ total: 3, passed: 3, failed: 0, success: false });
      const shown = lines(output);
      expect(shown).toHaveLength(1);
      expect(shown[0]).toContain('cleanup "till" failed: the till would not close');
      expect(messages.find((entry) => entry.testRunFinished)?.testRunFinished).toMatchObject({ success: false });
      expect(messages.find((entry) => entry.testRunFinished)?.testRunFinished?.message).toContain("the till would not close");
      expect(await exitCodeOfCommand()).toBe(1);
    }, 60_000);

    it("masks a secret in the error, in the summary and in the Messages stream", async () => {
      process.env[TOKEN_KEY] = SECRET;
      scaffold(`import { defineEnv, defineSuite, e } from "@autometa/core";

export const root = defineSuite({
  env: defineEnv({ ${TOKEN_KEY}: e.string().secret() }),
  fixtures: ({ fixture }: any) => ({
    till: fixture(({ cleanup, env }: any) => {
      cleanup.add("till", () => { throw new Error(\`the till refused \${env.${TOKEN_KEY}}\`); });
      return "till";
    }, { scope: "worker" }),
  }),
} as never);
root.Given("the till is open", ({ app }: any) => { void app.till; });
`);

      const { summary, console: output, messages } = await run();

      expect(summary.success).toBe(false);
      expect(output).toContain(MASK);
      expect(output).not.toContain(SECRET);
      const text = JSON.stringify(messages);
      expect(text).toContain(MASK);
      expect(text).not.toContain(SECRET);
    }, 60_000);
  });

  describe("a builder project", () => {
    const BUILDER_STEPS = (hook: string): string => `import { CucumberRunner } from "@autometa/runner";

const held = () => (globalThis as any)["${HELD}"];

export const stepsEnvironment = CucumberRunner.builder().withWorld({}).steps();
const { Given, AfterScenario, ${hook} } = stepsEnvironment;
Given("the till is open", () => { held().steps.push("step"); });
AfterScenario(() => { held().afters.push("after"); });
${hook}(() => { throw new Error("${BOOM}"); });
`;

    it("fails the scenarios when a BeforeFeature hook throws", async () => {
      scaffold(BUILDER_STEPS("BeforeFeature"));
      const { summary } = await run();
      expect(summary).toMatchObject({ total: 3, passed: 0, failed: 3, success: false });
      expect(summary.scenarios.map((scenario) => scenario.error?.message)).toEqual([BOOM, BOOM, BOOM]);
      expect(held().steps).toEqual([]);
    }, 60_000);

    it("fails the run when an AfterFeature hook throws", async () => {
      scaffold(BUILDER_STEPS("AfterFeature"));
      const { summary, console: output } = await run();
      expect(summary).toMatchObject({ total: 3, passed: 3, failed: 0, success: false });
      expect(output).toContain(BOOM);
    }, 60_000);
  });
});
