import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ensure as softEnsure } from "@autometa/assertions";
import { clearSecrets, defineEnv, e, redact } from "@autometa/env";
import { ScenarioPendingError } from "@autometa/executor";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import { endCurrentEpoch, endEpoch, epochOf } from "../fixture-runtime";
import type { EnvContext, HookRegistration, NodeMeta, StepRegistration } from "../registry";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Hook = { type: string; options: { order?: number }; handler: (context: any) => unknown };
interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly environment: Record<string, any>;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);
const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  const registrations = getRegistry().registrations;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as Built;
};
const planHooks = (built: Built): Hook[] => Array.from((built.environment["getPlan"]() as { hooksById: Map<string, Hook> }).hooksById.values());
const hooksOf = (built: Built, type: string): Hook[] => planHooks(built).filter((hook) => hook.type === type);
const lastOf = (built: Built, type: string): Hook => hooksOf(built, type).find((hook) => hook.options.order === Number.MIN_SAFE_INTEGER) as Hook;

const failure = async (run: () => unknown): Promise<any> => {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
};

let dir: string;
const use = (files: Record<string, string>, extra: Partial<EnvContext> = {}): void => {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  getRegistry().envContext = { root: dir, environment: "default", requirements: {}, onMissing: "skip", ...extra };
};

beforeEach(() => {
  resetRegistry();
  clearSecrets();
  dir = mkdtempSync(join(tmpdir(), "tree-env-review-"));
});
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
  rmSync(dir, { recursive: true, force: true });
});

describe("the hooks of a node whose requires are not met", () => {
  const declare = (log: string[]) => {
    const root = defineSuite({ env: defineEnv({ KEY: e.string().secret().optional() }) } as never);
    const gold = (root as any).module?.("gold", {}) ?? (root as any).group("gold", { env: (parent: any) => ({ KEY: parent.KEY.required() }), requires: ["KEY"] });
    (root as any).BeforeAll(() => { log.push("root:before-all"); });
    (root as any).AfterAll(() => { log.push("root:after-all"); });
    gold.BeforeAll(({ env }: any) => { log.push(`gold:before-all ${env.KEY.length}`); });
    gold.AfterAll(() => { log.push("gold:after-all"); });
    gold.Given("a step", () => undefined);
    return gold;
  };
  const runProcessHooks = async (built: Built): Promise<void> => {
    for (const hook of hooksOf(built, "beforeFeature")) {
      await hook.handler({ world: {} });
    }
    for (const hook of hooksOf(built, "afterFeature")) {
      await hook.handler({ world: {} });
    }
    await endCurrentEpoch();
  };

  it("do not run, and neither does their end, while a hook of an ancestor that is not gated still does", async () => {
    use({});
    const log: string[] = [];
    const gold = declare(log);
    await runProcessHooks(build(gold));
    expect(log).toEqual(["root:before-all", "root:after-all"]);
    // The feature's own steps are skipped, not failed.
    const error = await failure(() => build(gold).steps[0]?.handler({}));
    expect(error).toBeInstanceOf(ScenarioPendingError);
  });

  it("run when the key is set", async () => {
    use({ ".env": "KEY=abcdefgh" });
    const log: string[] = [];
    const gold = declare(log);
    await runProcessHooks(build(gold));
    expect(log).toEqual(["root:before-all", "gold:before-all 8", "gold:after-all", "root:after-all"]);
  });
});

describe("env values", () => {
  it("are frozen all the way down, so a step cannot change what the next scenario reads", async () => {
    use({ ".env": 'J={"a":[1]}' });
    const root = defineSuite({ env: defineEnv({ J: e.json<{ a: number[] }>(), LST: e.list(e.string()).default([] as string[]) }) } as never);
    const seen: unknown[] = [];
    root.Given("a mutation", ({ env }: any) => {
      for (const change of [() => env.J.a.push(2), () => env.LST.push("x")]) {
        try {
          change();
          seen.push("changed");
        } catch {
          seen.push("refused");
        }
      }
    });
    await build(root).steps[0]?.handler({});
    expect(seen).toEqual(["refused", "refused"]);
  });

  it("do not list a secret whose default is not text, and mask it", async () => {
    use({});
    const root = defineSuite({ env: defineEnv({ PIN: e.int().secret().default(123456), OPEN: e.int().default(7) }) } as never);
    let keys: string[] = [];
    let text = "";
    root.Given("a look", ({ env }: any) => {
      keys = Object.keys(env);
      text = JSON.stringify(env);
      throw new Error(`pin ${env.PIN}`);
    });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(keys).toEqual(["OPEN"]);
    expect(text).toBe('{"OPEN":7}');
    expect(error.message).toBe("pin ‹PIN›");
  });
});

describe("cleanups", () => {
  it("mask a secret in the error of a failed cleanup and of a failed fixture teardown", async () => {
    use({ ".env": "TOKEN=hunter2hunter2" });
    const root = defineSuite({
      env: defineEnv({ TOKEN: e.string().secret() }),
      fixtures: () => ({
        till: ({ env, cleanup }: any) => {
          cleanup.add("close the till", () => { throw new Error(`could not close with ${env.TOKEN}`); });
          return "till";
        },
      }),
    } as never);
    root.Given("a look", ({ app, env, cleanup }: any) => {
      void app.till;
      cleanup.add("log out", () => { throw new Error(`log out failed for ${env.TOKEN}`); });
    });
    const built = build(root);
    const raw = {};
    await built.steps[0]?.handler(raw);
    const error = await failure(() => lastOf(built, "afterScenario").handler({ world: raw }));
    expect(error.message).not.toContain("hunter2hunter2");
    expect(error.message).toContain("‹TOKEN›");
  });
});

describe("a named requirement set", () => {
  it("is met by a key the node does not declare when the files or the process set it", async () => {
    use({ ".env": "OTHER_X=yes\nTOK=abc" }, { requirements: { set1: { allOf: ["TOK", "OTHER_X"] } } });
    const root = defineSuite({ env: defineEnv({ TOK: e.string().optional() }) } as never);
    const group = (root as any).group("g", { requires: "set1" });
    let ran = false;
    group.Given("a step", () => { ran = true; });
    await build(group).steps[0]?.handler({});
    expect(ran).toBe(true);
  });
});

describe("a secret that is a list or a JSON document", () => {
  it("is masked when a step prints one item or one field of it, not only the whole", async () => {
    use({ ".env": 'TOKENS=tokenone-abc,tokentwo-def\nCFG={"apiKey":"sk_live_abcdef123","region":"eu","nested":{"pin":" 99887766 "}}' });
    const root = defineSuite({ env: defineEnv({ TOKENS: e.list(e.string()).secret(), CFG: e.json().secret() }) } as never);
    root.Given("an item", ({ env }: any) => { throw new Error(`bad ${env.TOKENS[1]}`); });
    root.Given("a field", ({ env }: any) => { throw new Error(`bad key ${env.CFG.apiKey}, region ${env.CFG.region}, pin ${env.CFG.nested.pin}`); });
    const built = build(root);
    expect((await failure(() => built.steps[0]?.handler({}))).message).toBe("bad ‹TOKENS›");
    // "eu" is shorter than six characters and stays readable; the padded pin is masked trimmed
    expect((await failure(() => built.steps[1]?.handler({}))).message).toBe("bad key ‹CFG›, region eu, pin ‹CFG›");
  });

  it("is masked in log text, which goes through the same redactor", async () => {
    use({ ".env": "TOKENS=tokenone-abc,tokentwo-def" });
    const root = defineSuite({ env: defineEnv({ TOKENS: e.list(e.string()).secret() }) } as never);
    root.Given("a look", ({ env }: any) => { void env.TOKENS; });
    await build(root).steps[0]?.handler({});
    expect(redact("logged tokenone-abc")).toBe("logged ‹TOKENS›");
  });
});

describe("a soft assertion aggregate", () => {
  it("is masked all the way into the failures it keeps, whose original errors hold the value", async () => {
    use({ ".env": "TOKEN=hunter2hunter2" });
    const root = defineSuite({ env: defineEnv({ TOKEN: e.string().secret() }) } as never);
    // The world's `ensure` has no `soft` or `all`: a step imports the real one for a collected block.
    root.Given("a check", async ({ env }: any) => {
      await softEnsure.all(() => {
        softEnsure.soft(env.TOKEN).toBe("something else");
        softEnsure.soft(env.TOKEN).toEqual("another thing");
      });
    });
    const error = await failure(() => build(root).steps[0]?.handler({}));
    expect(error.failures).toHaveLength(2);
    const seen: string[] = [];
    const collect = (value: unknown, depth = 0): void => {
      if (typeof value === "string") seen.push(value);
      else if (Array.isArray(value)) value.forEach((entry) => collect(entry, depth + 1));
      else if (depth < 6 && typeof value === "object" && value !== null) for (const key of ["message", "stack", "actual", "expected", "error", "failures", "cause"]) collect((value as any)[key], depth + 1);
    };
    collect(error);
    expect(seen.length).toBeGreaterThan(6);
    expect(seen.filter((text) => text.includes("hunter2hunter2"))).toEqual([]);
    expect(error.failures[0].error.actual).toBe("‹TOKEN›");
  });
});
