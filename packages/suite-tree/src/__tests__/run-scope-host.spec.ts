/* eslint-disable @typescript-eslint/no-explicit-any */
import { sharedState } from "@autometa/errors";
import { beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import type { FeatureHost, HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";

/**
 * A run is everything one command runs (D-109). A host whose process is not the whole run (Vitest, Jest, Playwright)
 * refuses the declarations of the run (a `run`-scoped fixture, `BeforeRun`, `AfterRun`) that reach a feature, with
 * AM2534, when the feature is loaded. The standalone runtime, and a caller that says nothing, run them.
 */

const VITEST: FeatureHost = { name: "Vitest", wholeRun: false };
const STANDALONE: FeatureHost = { name: "the standalone runtime", wholeRun: true };

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

/** The request of a feature on `node`: the steps and hooks its chain sees, or every one registered when `everything`. */
const request = (node: unknown, host: FeatureHost | undefined, everything = false) => {
  const meta = readNode(node) as NodeMeta;
  const chain = chainOf(meta);
  const registrations = getRegistry().registrations;
  return {
    feature: { name: "Feature", tags: ["@smoke"], uri: "src/features/one.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step" && (everything || chain.includes(entry.owner))) as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook" && chain.includes(entry.owner)) as HookRegistration[],
    // A hook's file is where it was written, which here is the test runner's frame: the project shows it relative to its root.
    fileOf: () => "src/suite.ts",
    ...(host ? { host } : {}),
  };
};

const refusal = (run: () => unknown): SuiteTreeError => {
  try {
    run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a refusal");
};

const hostEndHandlers = (): number => sharedState<Set<unknown>>("@autometa/executor/host-end", 1, "@autometa/suite-tree").read()?.size ?? 0;

beforeEach(() => resetRegistry());

describe("a host where one process is the whole run", () => {
  const declared = () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ licence: fixture(() => "licence", { scope: "run" }) }) } as never);
    root.BeforeRun(() => undefined);
    root.AfterRun(() => undefined);
    root.Given("a step", () => undefined);
    return root;
  };

  it("loads a feature that declares the run, when the caller says nothing", () => {
    const root = declared();
    expect(() => createTreeEnvironment(request(root, undefined))).not.toThrow();
  });

  it("loads it on the standalone runtime", () => {
    const root = declared();
    expect(() => createTreeEnvironment(request(root, STANDALONE))).not.toThrow();
  });
});

describe("a host whose process is not the whole run (AM2534)", () => {
  it("refuses a run fixture on the root, and names it", () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ seed: fixture(() => 1, { scope: "run" }) }) } as never);
    root.Given("a step", () => undefined);
    const error = refusal(() => createTreeEnvironment(request(root, VITEST)));
    expect(error).toBeInstanceOf(SuiteTreeError);
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('The feature "src/features/one.feature" runs on Vitest, where no process is the whole run');
    expect(error.message).toContain("reached by a declaration of the run:");
    expect(error.message).toContain('  - the run-scoped fixture "seed" of "root"');
    expect(error.message).toContain('Use the worker ({ scope: "worker" }, BeforeAll, AfterAll)');
    expect(error.message).toContain("use Vitest's own global setup");
  });

  it("says what a worker is on a host that says, and one test file when it does not", () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ seed: fixture(() => 1, { scope: "run" }) }) } as never);
    const silent = refusal(() => createTreeEnvironment(request(root, VITEST)));
    expect(silent.message).toContain("on Vitest no one process is sure to run all of it, so nothing here would happen once per run");
    expect(silent.message).toContain("it is what Vitest keeps, for one test file.");
    const said = refusal(() => createTreeEnvironment(request(root, { ...VITEST, worker: "one test file" })));
    expect(said.message).toContain("it is what Vitest keeps, for one test file.");
    const playwright = refusal(() => createTreeEnvironment(request(root, { name: "Playwright", wholeRun: false, worker: "one worker process" })));
    expect(playwright.message).toContain("it is what Playwright keeps, for one worker process.");
    expect(playwright.message).not.toContain("one test file");
  });

  it("names the host it was given", () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ seed: fixture(() => 1, { scope: "run" }) }) } as never);
    const error = refusal(() => createTreeEnvironment(request(root, { name: "Playwright", wholeRun: false })));
    expect(error.message).toContain("runs on Playwright, where no process is the whole run");
    expect(error.message).toContain("on Playwright no one process is sure to run all of it");
    expect(error.message).toContain("use Playwright's own global setup");
  });

  it("refuses a run fixture on a group for the group's feature, and not for a feature of the root", () => {
    const root = defineSuite({});
    root.Given("a root step", () => undefined);
    const shop = root.group("shop", { fixtures: ({ fixture }: any) => ({ till: fixture(() => 1, { scope: "run" }) }) } as never);
    shop.Given("a shop step", () => undefined);
    const error = refusal(() => createTreeEnvironment(request(shop, VITEST)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('the run-scoped fixture "till" of "shop"');
    // The root's feature does not see the group's steps (they are not in its chain), so nothing of the group reaches it.
    expect(() => createTreeEnvironment(request(root, VITEST))).not.toThrow();
  });

  it("refuses an override that widens a fixture to the run", () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ db: fixture(() => 1) }) } as never);
    const shop = root.group("shop", { fixtures: ({ override }: any) => ({ db: override(() => 2, { scope: "run" }) }) } as never);
    shop.Given("a step", () => undefined);
    const error = refusal(() => createTreeEnvironment(request(shop, VITEST)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('the run-scoped fixture "db" of "shop"');
    expect(() => createTreeEnvironment(request(root, VITEST))).not.toThrow();
  });

  it("refuses a package fixture of scope run", () => {
    const root = defineSuite({ fixtures: ({ packageFixture }: any) => ({ http: packageFixture(() => "http", { scope: "run" }) }) } as never);
    const error = refusal(() => createTreeEnvironment(request(root, VITEST)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('the run-scoped fixture "http" of "root"');
  });

  it("refuses a BeforeRun and an AfterRun, with their names and lines", () => {
    const root = defineSuite({});
    root.BeforeRun({ name: "licence" }, () => undefined);
    root.AfterRun(() => undefined);
    const error = refusal(() => createTreeEnvironment(request(root, VITEST)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain("reached by 2 declarations of the run:");
    expect(error.message).toMatch(/ {2}- BeforeRun "licence" of "root" \(src\/suite\.ts:\d+\)/);
    expect(error.message).toMatch(/ {2}- AfterRun of "root" \(src\/suite\.ts:\d+\)/);
  });

  it("refuses a BeforeRun whose tags the feature does not have: it is refused when declared, not when it would run", () => {
    const root = defineSuite({});
    root.BeforeRun({ tags: "@never" }, () => undefined);
    const error = refusal(() => createTreeEnvironment(request(root, VITEST)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('BeforeRun of "root"');
  });

  it("refuses a run fixture of a node that only owns a step the feature sees", () => {
    const root = defineSuite({});
    root.Given("a root step", () => undefined);
    const other = root.group("other", { fixtures: ({ fixture }: any) => ({ clock: fixture(() => 1, { scope: "run" }) }) } as never);
    other.Given("a step of the other group", () => undefined);
    // The feature is on the root, and sees the other group's step (global scoping): its node's fixtures reach the feature.
    const error = refusal(() => createTreeEnvironment(request(root, VITEST, true)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('the run-scoped fixture "clock" of "other"');
  });

  it("refuses a BeforeRun of a node outside the chain when its hook is among the feature's hooks", () => {
    const root = defineSuite({});
    root.Given("a step", () => undefined);
    const other = root.group("other", { fixtures: ({ fixture }: any) => ({ clock: fixture(() => 1, { scope: "run" }) }) } as never);
    other.Before(() => undefined);
    const built = request(root, VITEST);
    const hooks = getRegistry().registrations.filter((entry) => entry.kind === "hook") as HookRegistration[];
    const error = refusal(() => createTreeEnvironment({ ...built, hooks }));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain('the run-scoped fixture "clock" of "other"');
  });

  it("is one error that lists every declaration", () => {
    const root = defineSuite({
      fixtures: ({ fixture, packageFixture }: any) => ({
        seed: fixture(() => 1, { scope: "run" }),
        http: packageFixture(() => 2, { scope: "run" }),
        db: fixture(() => 3, { scope: "worker" }),
      }),
    } as never);
    root.BeforeRun(() => undefined);
    root.AfterRun(() => undefined);
    const error = refusal(() => createTreeEnvironment(request(root, VITEST)));
    expect(error.code).toBe("AM2534");
    expect(error.message).toContain("reached by 4 declarations of the run:");
    expect(error.message.match(/^ {2}- /gm)).toHaveLength(4);
    expect(error.message).toContain('"seed"');
    expect(error.message).toContain('"http"');
    expect(error.message).not.toContain('"db"');
  });

  it("does not refuse the worker: worker fixtures, BeforeAll and AfterAll load", () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ db: fixture(() => 1, { scope: "worker" }), menu: fixture(() => 2, { scope: "feature" }), till: () => 3 }) } as never);
    root.BeforeAll(() => undefined);
    root.AfterAll(() => undefined);
    root.Given("a step", () => undefined);
    expect(() => createTreeEnvironment(request(root, VITEST))).not.toThrow();
  });

  it("refuses before anything is registered for the host's end", () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ seed: fixture(() => 1, { scope: "run" }) }) } as never);
    const before = hostEndHandlers();
    expect(refusal(() => createTreeEnvironment(request(root, VITEST))).code).toBe("AM2534");
    expect(hostEndHandlers()).toBe(before);
  });
});

describe("a host that reaches the run elsewhere (FeatureHost.run): a standalone worker", () => {
  const declared = () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ licence: fixture(() => "licence", { scope: "run" }) }) } as never);
    root.BeforeRun(() => undefined);
    root.AfterRun(() => undefined);
    root.Given("a step", () => undefined);
    return root;
  };

  const worker = (asked: string[], passed: boolean): FeatureHost => ({
    name: "the standalone runtime with workers",
    wholeRun: false,
    worker: "one worker process",
    run: {
      read: () => Promise.reject(new Error("nothing is read while a feature loads")),
      beforeRun: (hook) => {
        asked.push(hook);
        return passed ? { hook } : { hook, error: new Error("the drawer is jammed") };
      },
    },
  });

  it("loads what declares the run, and asks only for what became of BeforeRun", () => {
    const root = declared();
    const asked: string[] = [];
    const built = createTreeEnvironment(request(root, worker(asked, true)));
    expect(asked).toHaveLength(1);
    // One object for each registration, as the request's order: a hook that runs elsewhere has a placeholder.
    expect(built.hooks).toHaveLength(2);
  });

  it("gives hooks registered in one place each a key of its own, the same however often it is asked", () => {
    const root = defineSuite({});
    for (const name of [1, 2]) {
      root.BeforeRun(() => void name);
    }
    const first: string[] = [];
    createTreeEnvironment(request(root, worker(first, false)));
    const again: string[] = [];
    createTreeEnvironment(request(root, worker(again, false)));
    expect(new Set(first).size).toBe(2);
    expect(again).toEqual(first);
  });
});
