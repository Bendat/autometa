import { describe, expect, it } from "vitest";

import { createScopeIndex, deriveStepIds, resolveProject, type ProjectInput } from "../pure";

const base: ProjectInput = {
  root: "/repo",
  config: {
    roots: { features: ["features"] },
    modules: { stepScoping: "scoped", groups: { api: { root: "groups/api", modules: ["billing"] } } },
  },
  features: [],
  steps: [
    { keyword: "Given", expression: { kind: "cucumber", source: "one" }, source: { file: "steps/a.ts", line: 1 } },
    { keyword: "Given", expression: { kind: "cucumber", source: "two" }, source: { file: "groups/api/b.ts", line: 1 } },
  ],
};

describe("resolveProject with what a load adds", () => {
  it("assigns step files to the node whose folder holds them, plus files that registered steps", () => {
    const model = resolveProject({
      ...base,
      files: {
        events: ["events/e.ts"],
        support: ["support/s.ts"],
        steps: ["groups/api/a.ts", "groups/api/b.ts", "groups/api/billing/c.ts", "steps/a.ts"],
      },
    });
    const files = (id: string) => model.nodes.find((node) => node.id === id)?.files.steps;
    expect(files("root")).toEqual(["steps/a.ts"]);
    expect(files("api")).toEqual(["groups/api/a.ts", "groups/api/b.ts"]);
    expect(files("api/billing")).toEqual(["groups/api/billing/c.ts"]);
    expect(model.files?.events).toEqual(["events/e.ts"]);
  });

  it("gives a group or module its display title, and keeps its id and name", () => {
    const model = resolveProject({
      ...base,
      config: {
        roots: { features: ["features"] },
        modules: {
          stepScoping: "scoped",
          groups: { api: { root: "groups/api", modules: ["billing"] } },
          titles: { api: "Public API", "api/billing": "Billing" },
        },
      },
    });
    expect(model.nodes.find((node) => node.id === "api")).toMatchObject({ name: "api", title: "Public API" });
    expect(model.nodes.find((node) => node.id === "api/billing")).toMatchObject({ name: "billing", title: "Billing" });
    expect(model.nodes.find((node) => node.id === "root")).not.toHaveProperty("title");
  });

  it("gives no title to a group named like an Object property when the config gives none", () => {
    const model = resolveProject({
      ...base,
      config: {
        roots: { features: ["features"] },
        modules: {
          stepScoping: "scoped",
          groups: { constructor: { root: "groups/constructor" }, toString: { root: "groups/to-string" } },
        },
      },
    });
    expect(model.nodes.find((node) => node.id === "constructor")).not.toHaveProperty("title");
    expect(model.nodes.find((node) => node.id === "toString")).not.toHaveProperty("title");
  });

  it("passes the config data, the profile, the definitions flag and the load's findings through", () => {
    const model = resolveProject({
      ...base,
      configData: { runner: "vitest" },
      profile: { name: "alt", source: "flag", available: ["default", "alt"] },
      definitions: true,
      diagnostics: [{ code: "AM1004", severity: "warning", message: "unknown key" }],
    });
    expect(model.config.data).toEqual({ runner: "vitest" });
    expect(model.profile?.name).toBe("alt");
    expect(model.definitions).toBe(true);
    expect(model.diagnostics[0]?.code).toBe("AM1004");
  });

  it("records hooks by node with derived ids, numbering repeats, and lists them on the node", () => {
    const model = resolveProject({
      ...base,
      hooks: [
        { kind: "Before", declaredAs: "BeforeScenario", description: "set up", tags: ["@a"], order: 2, source: { file: "groups/api/b.ts" } },
        { kind: "Before", declaredAs: "BeforeScenario", description: "set up", tags: ["@a"], source: { file: "groups/api/b.ts" } },
        { kind: "AfterFeature" },
      ],
    });
    const hooks = Object.values(model.hooks ?? {});
    expect(hooks.map((hook) => [hook.kind, hook.node, hook.declaredAs])).toEqual([
      ["Before", "api", "BeforeScenario"],
      ["Before", "api", "BeforeScenario"],
      ["AfterFeature", "root", undefined],
    ]);
    expect(hooks[1]?.id).toBe(`${hooks[0]?.id}-2`);
    expect(hooks[0]).toMatchObject({ description: "set up", order: 2, tags: ["@a"] });
    expect(model.nodes.find((node) => node.id === "api")?.own.hooks).toEqual([hooks[0]?.id, hooks[1]?.id]);
    expect(model.nodes.find((node) => node.id === "root")?.own.hooks).toEqual([hooks[2]?.id]);
  });

  it("leaves hooks out when none were collected", () => {
    const model = resolveProject(base);
    expect(model.hooks).toBeUndefined();
    expect(model.nodes[0]?.own.hooks).toBeUndefined();
  });

  it("changes rev when a step file's hash or a hook changes, and not otherwise", () => {
    const first = resolveProject({ ...base, fileHashes: { "steps/a.ts": "1" } });
    const same = resolveProject({ ...base, fileHashes: { "steps/a.ts": "1" } });
    const edited = resolveProject({ ...base, fileHashes: { "steps/a.ts": "2" } });
    const withHook = resolveProject({ ...base, fileHashes: { "steps/a.ts": "1" }, hooks: [{ kind: "After" }] });
    expect(first.rev).toBe(same.rev);
    expect(edited.rev).not.toBe(first.rev);
    expect(withHook.rev).not.toBe(first.rev);
  });
});

describe("rev and profiles", () => {
  it("differs between two profiles over the same files when their resolved config differs", () => {
    const withConfig = (timeout: number, name: string) =>
      resolveProject({
        ...base,
        configData: { test: { timeout } },
        profile: { name, source: "flag", available: ["default", "ci"] },
      });
    expect(withConfig(1000, "default").rev).not.toBe(withConfig(5000, "ci").rev);
    expect(withConfig(1000, "default").rev).not.toBe(withConfig(1000, "ci").rev);
    expect(withConfig(1000, "default").rev).toBe(withConfig(1000, "default").rev);
  });

  it("is unchanged by a config that carries no data, as before", () => {
    expect(resolveProject(base).rev).toBe(resolveProject({ ...base }).rev);
  });
});

describe("deriveStepIds", () => {
  it("gives the ids and nodes resolveProject gives, and numbers repeats on one node", () => {
    const steps = [
      ...base.steps,
      { keyword: "Given" as const, expression: { kind: "cucumber" as const, source: "one" }, source: { file: "steps/a.ts", line: 9 } },
    ];
    const index = createScopeIndex({ root: base.root, ...base.config });
    const derived = deriveStepIds(index, steps);
    const model = resolveProject({ ...base, steps });
    expect(derived.map((entry) => entry.id)).toEqual(Object.keys(model.steps));
    expect(derived.map((entry) => entry.node)).toEqual(["root", "api", "root"]);
    expect(derived[2]?.id).toBe(`${derived[0]?.id}-2`);
  });
});
