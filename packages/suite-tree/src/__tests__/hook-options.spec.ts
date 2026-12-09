import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineStepPack, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import type { EnvironmentRequest, HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { endEpoch, epochOf } from "../fixture-runtime";
import { readPack } from "../packs";

/**
 * What a hook's `name` and `timeout` do (D-100 6.2, 6.3) and what a step's and a hook's timeout may be (6.5): the checks
 * made when they are registered, and how the executor runs a hook that has them. Handlers are called the way a host
 * calls them (see `fixtures-runtime.spec.ts`); a real run is `run.hook-options.test.ts` in the CLI.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

const KINDS = ["Before", "After", "BeforeStep", "AfterStep", "BeforeFeature", "AfterFeature", "BeforeRule", "AfterRule", "BeforeAll", "AfterAll", "BeforeRun", "AfterRun"] as const;
const PROCESS = ["BeforeAll", "AfterAll", "BeforeRun", "AfterRun"] as const;

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly description?: string; readonly source?: { file?: string; line?: number }; readonly handler: (context: { world: unknown; metadata?: unknown }) => unknown }[];
  readonly environment: Record<string, any>;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const build = (node: unknown, request: Partial<EnvironmentRequest> = {}, moved?: (registration: HookRegistration) => HookRegistration): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  const hooks = registrations.filter((entry) => entry.kind === "hook") as HookRegistration[];
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: moved === undefined ? hooks : hooks.map(moved),
    ...request,
  }) as unknown as Built;
};

const failure = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(SuiteTreeError);
    return error as SuiteTreeError;
  }
  throw new Error("expected the call to throw");
};

const rejection = async (run: () => unknown): Promise<Error> => {
  try {
    await run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a rejection");
};

/**
 * `file:line` of the hook the author registered at `position`, as a failure names it: with `/` whatever the platform's
 * call site had, and no column. (A test file inside this package is not the author's, so its call site is not asserted by
 * name, and is compared with its backslashes turned to `/`.)
 */
const shown = (source: { file?: string; line?: number } | undefined): string => `${(source?.file ?? "").replace(/\\/g, "/")}:${source?.line}`;

const placeOf = (position: number): string => {
  const entry = getRegistry().registrations[position];
  const source = entry?.source;
  expect(source?.file).toBeDefined();
  return `${(source?.file ?? "").replace(/\\/g, "/")}:${source?.line}`;
};

const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

// The values a timeout may not be, and what the message says (every one is AM2502).
const BAD_TIMEOUTS: readonly [string, unknown, RegExp][] = [
  ["zero", 0, /above zero/],
  ["a negative number", -5, /above zero/],
  ["NaN", Number.NaN, /above zero/],
  ["Infinity", Number.POSITIVE_INFINITY, /above zero/],
  ["zero as a string", "0s", /must be above zero/],
  ["a unit the grammar does not have", "30sec", /is not a duration/],
  ["text with no number", "soon", /is not a duration/],
  ["an empty string", "", /is not a duration/],
  ["a negative duration", "-5s", /is not a duration/],
  ["the object form", { duration: 5, unit: "s" }, /Write '5s' or 5000/],
  ["any other object", { value: 5 }, /Write '5s' or 5000/],
  ["a boolean", true, /milliseconds \(5000\) or a string/],
  ["null", null, /milliseconds \(5000\) or a string/],
];

describe("registering a hook with a name or a timeout", () => {
  it.each(KINDS)("%s takes a name, a timeout in either form, and the other options", (kind) => {
    const root = defineSuite();
    (root as any)[kind]({ name: "warm cache", timeout: "5s", order: 2, tags: "@slow" }, () => undefined);
    (root as any)[kind]({ timeout: 250 }, () => undefined);
    (root as any)[kind]({}, () => undefined);
    (root as any)[kind](() => undefined);
    const options = getRegistry().registrations.map((entry) => entry.kind === "hook" ? entry.options : undefined);
    expect(options).toEqual([{ name: "warm cache", timeout: "5s", order: 2, tags: "@slow" }, { timeout: 250 }, {}, {}]);
  });

  describe.each(KINDS)("%s refuses (AM2502)", (kind) => {
    it.each([["an empty name", ""], ["a blank name", "   "], ["a name that is not text", 7], ["null", null]])("%s", (_label, name) => {
      const root = defineSuite();
      const error = failure(() => (root as any)[kind]({ name }, () => undefined));
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain(`${kind}(...) on "root": name must be a non-empty string`);
    });

    it.each(BAD_TIMEOUTS)("a timeout that is %s", (_label, timeout, message) => {
      const root = defineSuite();
      const error = failure(() => (root as any)[kind]({ timeout }, () => undefined));
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain(`${kind}(...) on "root"`);
      expect(error.message).toMatch(message);
      expect(getRegistry().registrations).toEqual([]);
    });

    it("a name given first, and says to write it as an option", () => {
      const root = defineSuite();
      const error = failure(() => (root as any)[kind]("warm cache", () => undefined));
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain(`a hook's name is an option, not a first argument. Write ${kind}({ name: "warm cache" }, handler).`);
      expect(failure(() => (root as any)[kind]("warm cache", { timeout: "5s" }, () => undefined)).code).toBe("AM2502");
    });
  });

  it("names the node the hook is on, for a group", () => {
    const shop = defineSuite().group("shop");
    expect(failure(() => shop.Before({ timeout: 0 }, () => undefined)).message).toContain('Before(...) on "shop"');
  });
});

describe("registering a step with a timeout", () => {
  it.each([["a number", 250], ["milliseconds as a string", "250ms"], ["seconds", "30s"], ["minutes", "2m"], ["hours", "1h"], ["a fraction", "1.5h"]])("accepts %s", (_label, timeout) => {
    const root = defineSuite();
    root.Given("a slow step", { timeout: timeout as never }, () => undefined);
    const [step] = getRegistry().registrations;
    expect(step?.kind === "step" && step.options).toEqual({ timeout });
  });

  it.each(BAD_TIMEOUTS)("refuses a timeout that is %s (AM2502)", (_label, timeout, message) => {
    const root = defineSuite();
    const error = failure(() => root.Given("a slow step", { timeout: timeout as never }, () => undefined));
    expect(error.code).toBe("AM2502");
    expect(error.message).toContain('Given("a slow step") on "root"');
    expect(error.message).toMatch(message);
    expect(getRegistry().registrations).toEqual([]);
  });

  it("refuses the object form on a group, with the way to write it", () => {
    const shop = defineSuite().group("shop");
    const error = failure(() => shop.When("a slow step", { timeout: { duration: 5, unit: "s" } as never }, () => undefined));
    expect(error.message).toContain('When("a slow step") on "shop": timeout takes milliseconds or a string, not an object like { duration, unit }. Write \'5s\' or 5000.');
  });

  it("still refuses tags, with its own message", () => {
    const root = defineSuite();
    expect(failure(() => root.Given("a step", { tags: "@slow" } as never, () => undefined)).message).toContain("Steps don't take tags");
  });

  it("refuses the same in a step pack, naming the pack", () => {
    for (const [, timeout, message] of BAD_TIMEOUTS) {
      const error = failure(() => defineStepPack("cafe", {}, ({ Given }) => Given("a slow step", { timeout: timeout as never }, () => undefined)));
      expect(error.code).toBe("AM2502");
      expect(error.message).toContain('Given("a slow step") in the step pack "cafe"');
      expect(error.message).toMatch(message);
    }
  });

  it("accepts a duration string in a step pack, and keeps it", () => {
    const pack = defineStepPack("cafe", {}, ({ Given }) => Given("a slow step", { timeout: "30s" }, () => undefined));
    expect(readPack(pack)?.steps[0]?.options).toEqual({ timeout: "30s" });
  });
});

describe("a hook's name, kind and place in the executor", () => {
  it("is the description of the hook the runner holds, with the author's line as its source", () => {
    const root = defineSuite();
    root.Before({ name: "warm cache" }, () => undefined);
    root.Before(() => undefined);
    const [named, unnamed] = build(root).hooks;
    expect(named?.description).toBe("warm cache");
    expect(shown(named?.source)).toBe(placeOf(0));
    expect(named?.source?.line).toBeGreaterThan(0);
    expect(unnamed?.description).toBeUndefined();
    expect(shown(unnamed?.source)).toBe(placeOf(1));
  });

  it.each(PROCESS)("is the same for %s", (kind) => {
    const root = defineSuite();
    (root as any)[kind]({ name: "boot" }, () => undefined);
    const [hook] = build(root).hooks;
    expect(hook?.description).toBe("boot");
    expect(shown(hook?.source)).toBe(placeOf(0));
  });
});

describe("a hook that overruns its timeout", () => {
  const WORLD = () => ({});

  it("fails as a hook that threw, with the tree's kind, the name and the author's line", async () => {
    const root = defineSuite();
    root.Before({ name: "warm cache", timeout: 20 }, () => sleep(300));
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: WORLD() }));
    expect(error.name).toBe("ExecutionTimeoutError");
    expect(error.message).toBe(`Before hook "warm cache" (${placeOf(0)}) timed out after 20ms`);
  });

  it("says the kind and the line when the hook has no name", async () => {
    const root = defineSuite();
    root.Before({ timeout: "20ms" }, () => sleep(300));
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: WORLD() }));
    expect(error.message).toBe(`Before hook (${placeOf(0)}) timed out after 20ms`);
  });

  it.each(["Before", "After", "BeforeStep", "AfterStep", "BeforeFeature", "AfterFeature", "BeforeRule", "AfterRule"] as const)("uses the tree's own word for %s, not the executor's", async (kind) => {
    const root = defineSuite();
    (root as any)[kind]({ name: "slow", timeout: 20 }, () => sleep(300));
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: WORLD() }));
    expect(error.message).toMatch(new RegExp(`^${kind} hook "slow" \\(`));
    expect(error.message).not.toMatch(/Hook (before|after)/);
  });

  it("aborts the hook's signal, and the hook's own code runs on without it", async () => {
    const root = defineSuite();
    const seen: boolean[] = [];
    let release!: () => void;
    const later = new Promise<void>((resolve) => { release = resolve; });
    root.Before({ timeout: 20 }, async ({ signal }: any) => {
      seen.push(signal.aborted);
      await later;
      seen.push(signal.aborted);
    });
    await rejection(() => build(root).hooks[0]?.handler({ world: WORLD() }));
    expect(seen).toEqual([false]);
    release();
    await sleep(10);
    expect(seen).toEqual([false, true]);
  });

  it("does not fail a hook that finishes in time, nor leave its timer running", async () => {
    const root = defineSuite();
    const seen: string[] = [];
    root.Before({ name: "quick", timeout: "1s" }, async () => { await sleep(5); seen.push("done"); });
    await build(root).hooks[0]?.handler({ world: WORLD() });
    expect(seen).toEqual(["done"]);
  });

  it("is not limited when it has no timeout of its own", async () => {
    const root = defineSuite();
    let done = false;
    root.Before(async () => { await sleep(60); done = true; });
    await build(root).hooks[0]?.handler({ world: WORLD() });
    expect(done).toBe(true);
  });

  it("fails with what the hook threw, as it was, when it fails before its time is up", async () => {
    const root = defineSuite();
    const thrown = new Error("the cache is cold");
    root.Before({ name: "warm cache", timeout: "1s" }, () => { throw thrown; });
    expect(await rejection(() => build(root).hooks[0]?.handler({ world: WORLD() }))).toBe(thrown);
  });
});

describe("where a hook's failure says it was written", () => {
  // What the project hands the executor: a function that makes a call site relative to the project root, with `/`
  // (`toProjectPath(root, file)` of `@autometa/project`). A call site on Windows is `C:\\repo\\src\\x.steps.ts`.
  const fileOf = (file: string): string => file.replace(/\\/g, "/").replace(/^C:\/repo\//, "");
  const onWindows = (registration: HookRegistration): HookRegistration => ({ ...registration, source: { file: "C:\\repo\\src\\x.steps.ts", line: 36, column: 6 } });

  it("is relative to the project with `/` and the line, when the project says how", async () => {
    const root = defineSuite();
    root.Before({ name: "warm cache", timeout: 20 }, () => sleep(300));
    const built = build(root, { fileOf }, onWindows);
    const error = await rejection(() => built.hooks[0]?.handler({ world: {} }));
    expect(error.message).toBe('Before hook "warm cache" (src/x.steps.ts:36) timed out after 20ms');
    // The hook's events carry the call site whole (file, line and column) with `/`, whatever the platform's separators.
    expect(built.hooks[0]?.source).toEqual({ file: "C:/repo/src/x.steps.ts", line: 36, column: 6 });
  });

  it("hands the runner the call site with `/`, for every kind of hook, and keeps its line and column", () => {
    const root = defineSuite();
    root.Before({ name: "a" }, () => undefined);
    root.AfterStep(() => undefined);
    root.BeforeFeature(() => undefined);
    root.BeforeAll({ name: "boot" }, () => undefined);
    root.AfterRun(() => undefined);
    const built = build(root, { fileOf }, onWindows);
    expect(built.hooks.map((hook) => hook.source)).toEqual(Array(5).fill({ file: "C:/repo/src/x.steps.ts", line: 36, column: 6 }));
  });

  it("is the same for a hook that has no name, and for a process hook", async () => {
    const root = defineSuite();
    root.After({ timeout: 20 }, () => sleep(300));
    root.BeforeAll({ name: "boot", timeout: 20 }, () => sleep(300));
    const built = build(root, { fileOf }, onWindows);
    expect((await rejection(() => built.hooks[0]?.handler({ world: {} }))).message).toBe("After hook (src/x.steps.ts:36) timed out after 20ms");
    expect((await rejection(() => built.hooks[1]?.handler({ world: {} }))).message).toBe('BeforeAll hook "boot" (src/x.steps.ts:36) timed out after 20ms');
  });

  it("has `/` and no column even when the project does not say how: the call site is shown as it was, with its backslashes turned to `/`", async () => {
    const root = defineSuite();
    root.Before({ name: "warm cache", timeout: 20 }, () => sleep(300));
    const error = await rejection(() => build(root, {}, onWindows).hooks[0]?.handler({ world: {} }));
    expect(error.message).toBe('Before hook "warm cache" (C:/repo/src/x.steps.ts:36) timed out after 20ms');
  });

  it("names the file alone when the call site has no line", async () => {
    const root = defineSuite();
    root.Before({ timeout: 20 }, () => sleep(300));
    const error = await rejection(() => build(root, { fileOf }, (registration) => ({ ...registration, source: { file: "C:\\repo\\src\\x.steps.ts" } })).hooks[0]?.handler({ world: {} }));
    expect(error.message).toBe("Before hook (src/x.steps.ts) timed out after 20ms");
  });
});

describe("a hook's timeout counts the work it does before its first await", () => {
  /** Busy-waits, far past the limit, so a slow machine only makes it later. */
  const spin = (milliseconds: number): void => {
    const until = Date.now() + milliseconds;
    while (Date.now() < until) {
      // Waiting, synchronously.
    }
  };

  it("fails as timed out when the synchronous part alone is over the limit", async () => {
    const root = defineSuite();
    root.Before({ name: "slow start", timeout: 20 }, async () => {
      spin(150);
      await sleep(10);
    });
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.message).toMatch(/^Before hook "slow start" \(.*\) timed out after 20ms$/);
  });

  it("does the same for a process hook", async () => {
    const root = defineSuite();
    root.BeforeAll({ name: "boot", timeout: 20 }, async () => {
      spin(150);
      await sleep(10);
    });
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.message).toMatch(/^BeforeAll hook "boot" \(.*\) timed out after 20ms$/);
  });

  it("fails a hook that never awaits and finishes over its limit", async () => {
    const root = defineSuite();
    root.Before({ name: "all at once", timeout: 20 }, () => {
      spin(150);
    });
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.message).toMatch(/^Before hook "all at once" \(.*\) timed out after 20ms$/);
  });

  it("does not fail a hook that is under its limit", async () => {
    const root = defineSuite();
    root.Before({ timeout: 2000 }, async () => {
      spin(30);
      await sleep(10);
    });
    await expect(Promise.resolve(build(root).hooks[0]?.handler({ world: {} }))).resolves.toBeUndefined();
  });
});

describe("a process hook's timeout", () => {
  it("is honoured by BeforeAll: the set-up fails with the hook named, and a later feature waiting for it sees the same failure", async () => {
    const root = defineSuite();
    let starts = 0;
    root.BeforeAll({ name: "boot", timeout: 20 }, async () => { starts += 1; await sleep(300); });
    const first = await rejection(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(first.message).toBe(`BeforeAll hook "boot" (${placeOf(0)}) timed out after 20ms`);
    // A second feature of the process waits for the same outcome: the hook does not start again, and its clock does not restart.
    await sleep(30);
    const second = await rejection(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(second).toBe(first);
    expect(starts).toBe(1);
  });

  it("is honoured by BeforeRun, and the hook's signal aborts", async () => {
    const root = defineSuite();
    let aborted: boolean | undefined;
    let release!: () => void;
    const later = new Promise<void>((resolve) => { release = resolve; });
    root.BeforeRun({ name: "licence", timeout: "20ms" }, async ({ signal }: any) => {
      await later;
      aborted = signal.aborted;
    });
    const error = await rejection(() => build(root).hooks[0]?.handler({ world: {} }));
    expect(error.message).toMatch(/^BeforeRun hook "licence" \(.*\) timed out after 20ms$/);
    release();
    await sleep(10);
    expect(aborted).toBe(true);
  });

  it.each(["AfterAll", "AfterRun"] as const)("is honoured by %s: the end of the process fails with the hook named, and the other hooks still end", async (kind) => {
    const root = defineSuite();
    const log: string[] = [];
    (root as any)[kind]({ name: "slow stop", timeout: 20, order: 2 }, async () => { log.push("slow stop"); await sleep(300); });
    (root as any)[kind]({ name: "quick stop", order: 1 }, () => { log.push("quick stop"); });
    const built = build(root);
    for (const hook of built.hooks) {
      await hook.handler({ world: {} });
    }
    const error = await rejection(() => endEpoch(epochOf()));
    expect(error.message).toMatch(new RegExp(`^${kind} hook "slow stop" \\(.*\\) timed out after 20ms$`));
    expect(log).toEqual(["slow stop", "quick stop"]);
  });

  it("is not limited when it has none", async () => {
    const root = defineSuite();
    let done = false;
    root.BeforeAll(async () => { await sleep(50); done = true; });
    await build(root).hooks[0]?.handler({ world: {} });
    expect(done).toBe(true);
  });
});
