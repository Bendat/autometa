import { describe, expect, it } from "vitest";

import { createScopeIndex } from "../pure";
import {
  STEPS_ENVIRONMENT_META,
  classifyEnvironment,
  collectDefinitions,
  collectStepsEnvironments,
  indexEnvironments,
  isStepsEnvironment,
  scopeIndexFor,
  selectEnvironment,
  toProjectPath,
  type RcEnvironment,
  type RcHook,
  type RcStep,
} from "../rc";

const ROOT = "/repo";
const index = createScopeIndex({
  root: ROOT,
  roots: { features: ["features"] },
  modules: {
    stepScoping: "scoped",
    groups: { api: { root: "groups/api", modules: ["billing"] }, shop: { root: "groups/shop" } },
  },
});

const step = (id: string, expression: string | RegExp, file?: string, keyword = "Given", line = 1): RcStep => ({
  id,
  keyword,
  expression,
  ...(file ? { source: { file: `${ROOT}/${file}`, line, column: 1 } } : {}),
});

const hook = (id: string, type: string, file?: string, extra: Partial<RcHook> = {}): RcHook => ({
  id,
  type,
  ...(file ? { source: { file: `${ROOT}/${file}`, line: 3 } } : {}),
  ...extra,
});

const environment = (
  steps: readonly RcStep[],
  options: { meta?: unknown; hooks?: readonly RcHook[] } = {}
): RcEnvironment => {
  const plan = {
    root: { id: "root", kind: "root", name: "root", mode: "default", tags: [], steps: [], hooks: [], children: [], pending: false },
    stepsById: new Map(steps.map((entry) => [entry.id, entry])),
    hooksById: new Map((options.hooks ?? []).map((entry) => [entry.id, entry])),
    scopesById: new Map(),
  };
  const env = {
    getPlan: () => plan,
    coordinateFeature: () => undefined,
    Given: () => undefined,
    When: () => undefined,
    Then: () => undefined,
  } as unknown as RcEnvironment;
  if (options.meta !== undefined) {
    (env as unknown as Record<symbol, unknown>)[STEPS_ENVIRONMENT_META] = options.meta;
  }
  return env;
};

describe("collectStepsEnvironments", () => {
  it("finds an environment exported by the module, as stepsEnvironment and as default, once each", () => {
    const direct = environment([]);
    const named = environment([]);
    const fallback = environment([]);
    expect(isStepsEnvironment(direct)).toBe(true);
    expect(isStepsEnvironment({ getPlan: () => undefined })).toBe(false);
    expect(isStepsEnvironment(null)).toBe(false);

    const found = collectStepsEnvironments([
      Object.assign({}, direct, { getPlan: direct.getPlan }),
      { stepsEnvironment: named, default: fallback },
      { stepsEnvironment: named },
      undefined,
      42,
    ]);
    expect(found).toContain(named);
    expect(found).toContain(fallback);
    expect(found.filter((env) => env === named)).toHaveLength(1);
  });

  it("reads the modules array and the default export when it is an array or an object", () => {
    const a = environment([]);
    const b = environment([]);
    const c = environment([]);
    const found = collectStepsEnvironments([
      { modules: [{ stepsEnvironment: a }, null, "text"] },
      { default: [{ stepsEnvironment: b }, 5] },
      { default: { stepsEnvironment: c } },
    ]);
    expect(found).toEqual([a, b, c]);
  });
});

describe("classifyEnvironment", () => {
  it("trusts the environment's metadata", () => {
    expect(classifyEnvironment(environment([], { meta: { kind: "group", group: "api" } }), ROOT, index)).toEqual({
      kind: "group",
      group: "api",
    });
    expect(classifyEnvironment(environment([], { meta: { kind: "root" } }), ROOT, index)).toEqual({ kind: "root" });
  });

  it("infers the group from where its steps are defined when there is no metadata", () => {
    const apiEnv = environment([step("1", "x", "groups/api/a.steps.ts"), step("2", "y", "groups/api/billing/b.steps.ts"), step("3", "z")]);
    expect(classifyEnvironment(apiEnv, ROOT, index)).toEqual({ kind: "group", group: "api" });
    expect(classifyEnvironment(environment([step("1", "x", "steps/root.steps.ts")]), ROOT, index)).toEqual({ kind: "root" });
  });

  it("calls an environment whose steps span two groups ambiguous, and leaves it out of the index", () => {
    const mixed = environment([step("1", "x", "groups/api/a.ts"), step("2", "y", "groups/shop/b.ts")]);
    expect(classifyEnvironment(mixed, ROOT, index)).toEqual({ kind: "ambiguous" });
    expect(indexEnvironments([mixed, environment([], { meta: { kind: "root" } })], ROOT, index)).toHaveLength(1);
  });
});

describe("collectDefinitions", () => {
  it("lists a step an environment inherits once, and derives ids from node, keyword and expression", () => {
    const shared = step("s1", "the service is up", "steps/root.steps.ts");
    const own = step("a1", "an api admin signs in", "groups/api/a.steps.ts");
    const root = environment([shared], { meta: { kind: "root" } });
    const api = environment([own, shared], { meta: { kind: "group", group: "api" } });

    const live = collectDefinitions([{ stepsEnvironment: api }, { stepsEnvironment: root }], { root: ROOT, index });
    expect(live.steps.map((entry) => entry.expression.source)).toEqual(["an api admin signs in", "the service is up"]);
    expect(live.steps.map((entry) => entry.source?.file)).toEqual(["groups/api/a.steps.ts", "steps/root.steps.ts"]);
    expect(live.definitions).toEqual([own, shared]);
    expect(live.idOf.get(shared)).toBeDefined();
    expect(live.nodeOf.get(live.idOf.get(own) as string)).toBe("api");
    expect(live.nodeOf.get(live.idOf.get(shared) as string)).toBe("root");
  });

  it("collapses definitions made by one call site, such as an installer run on a parent and a group", () => {
    const first = step("p1", "a shared step", "steps/shared.ts", "Given", 4);
    const second = step("g1", "a shared step", "steps/shared.ts", "Given", 4);
    const live = collectDefinitions(
      [{ a: environment([first], { meta: { kind: "root" } }) }, { b: environment([second], { meta: { kind: "group", group: "api" } }) }].map(
        (entry) => ({ stepsEnvironment: Object.values(entry)[0] })
      ),
      { root: ROOT, index }
    );
    expect(live.definitions).toEqual([first]);
    expect(live.idOf.get(second)).toBe(live.idOf.get(first));
  });

  it("numbers repeats on one node, and keeps definitions with no source", () => {
    const one = step("1", "twice", "steps/a.ts", "Given", 1);
    const two = step("2", "twice", "steps/a.ts", "Given", 2);
    const loose = step("3", "no file");
    const live = collectDefinitions([{ stepsEnvironment: environment([one, two, loose], { meta: { kind: "root" } }) }], {
      root: ROOT,
      index,
    });
    const ids = [one, two, loose].map((entry) => live.idOf.get(entry) as string);
    expect(ids[1]).toBe(`${ids[0]}-2`);
    expect(live.nodeOf.get(ids[2] as string)).toBe("root");
    expect(live.steps[2]?.source).toEqual({});
  });

  it("maps keywords and expressions to the model's, with And and But as Step", () => {
    const steps = [
      step("1", "given", "steps/a.ts", "Given"),
      step("2", /^a (\d+) pattern$/iu, "steps/a.ts", "When"),
      step("3", "then", "steps/a.ts", "Then"),
      step("4", "and", "steps/a.ts", "And"),
      step("5", "but", "steps/a.ts", "But"),
    ];
    const live = collectDefinitions([{ stepsEnvironment: environment(steps, { meta: { kind: "root" } }) }], { root: ROOT, index });
    expect(live.steps.map((entry) => entry.keyword)).toEqual(["Given", "When", "Then", "Step", "Step"]);
    expect(live.steps[1]?.expression).toEqual({ kind: "regexp", source: "^a (\\d+) pattern$", flags: "iu" });
  });

  it("reads hooks by their D-27 names, once, with tags and order", () => {
    const before = hook("h1", "beforeScenario", "groups/api/a.steps.ts", { description: "set up", options: { tags: ["@a"], order: 5 } });
    const after = hook("h2", "afterFeature", "steps/root.steps.ts");
    const odd = hook("h3", "somethingNew");
    const root = environment([], { hooks: [after, before, odd], meta: { kind: "root" } });
    const api = environment([], { hooks: [before, hook("h4", "afterScenario", "groups/api/a.steps.ts"), hook("h5", "beforeFeature")], meta: { kind: "group", group: "api" } });
    const live = collectDefinitions([{ stepsEnvironment: root }, { stepsEnvironment: api }], { root: ROOT, index });
    expect(live.hooks.map((entry) => entry.kind)).toEqual([
      "AfterFeature",
      "Before",
      "somethingNew",
      "After",
      "BeforeFeature",
    ]);
    expect(live.hooks[1]).toMatchObject({ declaredAs: "BeforeScenario", description: "set up", tags: ["@a"], order: 5 });
    expect(live.hooks[2]?.source).toEqual({});
  });
});

describe("selectEnvironment", () => {
  const rootEnv = environment([step("r", "root", "steps/r.ts")], { meta: { kind: "root" } });
  const apiEnv = environment([step("a", "api", "groups/api/a.ts")], { meta: { kind: "group", group: "api" } });
  const shopEnv = environment([step("s", "shop", "groups/shop/s.ts")], { meta: { kind: "group", group: "shop" } });
  const live = (...environments: RcEnvironment[]) =>
    collectDefinitions(environments.map((env) => ({ stepsEnvironment: env })), { root: ROOT, index });

  it("returns nothing when there is no environment", () => {
    expect(selectEnvironment(live(), { kind: "root" })).toBeUndefined();
  });

  it("lets the node decide when only one environment was exported (scoped loading)", () => {
    expect(selectEnvironment(live(rootEnv), { kind: "root" })).toBe(rootEnv);
    expect(selectEnvironment(live(apiEnv), { kind: "root" })).toBe(apiEnv);
    expect(selectEnvironment(live(apiEnv), { kind: "group", group: "api" })).toBe(apiEnv);
    expect(selectEnvironment(live(apiEnv), { kind: "module", group: "api", modulePath: ["billing"] })).toBe(apiEnv);
    expect(selectEnvironment(live(rootEnv), { kind: "group", group: "api" })).toBeUndefined();
    expect(selectEnvironment(live(apiEnv), { kind: "group", group: "shop" })).toBeUndefined();
  });

  it("uses the only environment for every node when loading is not scoped", () => {
    const unscoped = createScopeIndex({ root: ROOT, roots: { features: ["features"] }, modules: { groups: { api: { root: "groups/api" } } } });
    const only = collectDefinitions([{ stepsEnvironment: rootEnv }], { root: ROOT, index: unscoped });
    expect(unscoped.scoped).toBe(false);
    expect(selectEnvironment(only, { kind: "group", group: "api" })).toBe(rootEnv);
  });

  it("picks the root environment for a root feature, falling back to the first", () => {
    expect(selectEnvironment(live(apiEnv, rootEnv), { kind: "root" })).toBe(rootEnv);
    expect(selectEnvironment(live(apiEnv, shopEnv), { kind: "root" })).toBe(apiEnv);
  });

  it("picks the feature's group's environment, and none when the group has none", () => {
    expect(selectEnvironment(live(rootEnv, apiEnv, shopEnv), { kind: "group", group: "shop" })).toBe(shopEnv);
    expect(selectEnvironment(live(rootEnv, apiEnv, shopEnv), { kind: "module", group: "api", modulePath: ["billing"] })).toBe(apiEnv);
    expect(selectEnvironment(live(rootEnv, apiEnv), { kind: "group", group: "shop" })).toBeUndefined();
  });

  it("uses an ambiguous environment only when it is the one the modules exported", () => {
    const mixed = environment([step("m1", "x", "groups/api/a.ts"), step("m2", "y", "groups/shop/b.ts")]);
    expect(selectEnvironment(live(mixed), { kind: "root" })).toBe(mixed);
    expect(selectEnvironment(live(mixed, rootEnv), { kind: "root" })).toBe(rootEnv);
  });
});

describe("toProjectPath", () => {
  it("makes a file relative to the project root with forward slashes", () => {
    expect(toProjectPath("/repo", "/repo/steps/a.ts")).toBe("steps/a.ts");
    expect(toProjectPath("/repo/", "/repo/steps/a.ts")).toBe("steps/a.ts");
    expect(toProjectPath("/repo", "file:///repo/steps/a.ts?v=1")).toBe("steps/a.ts");
    expect(toProjectPath("C:\\repo", "C:\\repo\\steps\\a.ts")).toBe("steps/a.ts");
    expect(toProjectPath("C:\\repo", "C:\\repo\\src\\x.steps.ts")).toBe("src/x.steps.ts");
  });

  it("leaves a file outside the root as it is, and never matches a sibling folder that shares a prefix", () => {
    expect(toProjectPath("/repo", "/other/a.ts")).toBe("/other/a.ts");
    expect(toProjectPath("/repo", "/repository/a.ts")).toBe("/repository/a.ts");
    expect(toProjectPath("/repo", "node:internal/steps")).toBe("node:internal/steps");
  });
});

describe("scopeIndexFor", () => {
  it("builds the scope rules' view from the config data, and copes with no data", () => {
    const built = scopeIndexFor(ROOT, { roots: { features: ["features"] }, modules: { stepScoping: "scoped", groups: { api: { root: "groups/api" } } } });
    expect(built.scoped).toBe(true);
    expect(scopeIndexFor(ROOT, undefined).scoped).toBe(false);
    expect(scopeIndexFor(ROOT, { runner: "vitest" }).groups).toEqual([]);
  });
});
