import { resolve } from "node:path";

import type { LoadedProject } from "@autometa/project";
import type { HookDef, ProjectModel, ProjectPlan } from "@autometa/project/pure";
import { describe, expect, it } from "vitest";

import type { ImportGraph } from "../compiler/import-graph";

import { affectedFeatures, consumersByFile } from "./changed";

/** A graph that knows nothing of what files import: the forward half of an {@link ImportGraph} for tests that only follow importers. */
const NO_IMPORTS = { importsOf: () => [], edges: () => ({}) } satisfies Pick<ImportGraph, "importsOf" | "edges">;

/** Features by their tags, each with one scenario, in a project with one global scope. */
const FEATURES: Record<string, readonly string[]> = {
  "a.feature": ["@a"],
  "b.feature": ["@b"],
  "ab.feature": ["@a", "@b"],
  "none.feature": ["@c"],
};

const hook = (kind: string, tags: readonly string[]): HookDef => ({
  id: "h1",
  kind,
  node: "root",
  tags,
  source: { file: "src/steps/hooks.steps.ts", line: 1 },
});

const modelWith = (hooks: readonly HookDef[]): { model: ProjectModel; plan: ProjectPlan } => {
  const model = {
    scoping: "global",
    steps: {},
    hooks: Object.fromEntries(hooks.map((entry) => [entry.id, entry])),
    features: Object.entries(FEATURES).map(([uri, tags]) => ({
      uri,
      node: "root",
      tags: [],
      scenarios: [{ tags }],
    })),
  } as unknown as ProjectModel;
  const plan = {
    scenarios: Object.keys(FEATURES).map((uri) => ({ uri, steps: [] })),
  } as unknown as ProjectPlan;
  return { model, plan };
};

const reached = (hooks: readonly HookDef[]): readonly string[] => {
  const { model, plan } = modelWith(hooks);
  return consumersByFile(model, plan)["src/steps/hooks.steps.ts"] ?? [];
};

describe("the features a hook's tag entries reach", () => {
  it("reaches every feature for a hook with no tags", () => {
    expect(reached([hook("Before", [])])).toEqual(["a.feature", "ab.feature", "b.feature", "none.feature"]);
  });

  it("reads one entry as an expression", () => {
    expect(reached([hook("Before", ["@a and not @b"])])).toEqual(["a.feature"]);
  });

  it("joins several entries with or, as the run does: a feature tagged for only one entry is reached", () => {
    expect(reached([hook("Before", ["@a", "@b"])])).toEqual(["a.feature", "ab.feature", "b.feature"]);
  });

  it("reads each entry on its own: `and` inside an entry does not leak into the next", () => {
    expect(reached([hook("Before", ["@a and @b", "@c"])])).toEqual(["ab.feature", "none.feature"]);
  });

  it("ignores a blank entry, and a hook with only blank entries applies everywhere", () => {
    expect(reached([hook("Before", ["", "@b"])])).toEqual(["ab.feature", "b.feature"]);
    expect(reached([hook("Before", [" ", ""])])).toEqual(["a.feature", "ab.feature", "b.feature", "none.feature"]);
  });

  it("reruns every feature when an entry cannot be read, even beside one that can", () => {
    expect(reached([hook("Before", ["@a", "@b and ("])])).toEqual(["a.feature", "ab.feature", "b.feature", "none.feature"]);
  });
});

describe("an outline whose Examples blocks carry tags", () => {
  /** One outline with no tags of its own: its first Examples block is tagged @slow, its second @fast. */
  const outlineModel = (): { model: ProjectModel; plan: ProjectPlan } => {
    const model = {
      scoping: "global",
      steps: {},
      hooks: {},
      features: [
        { uri: "outline.feature", node: "root", tags: [], scenarios: [{ tags: [], exampleTags: [["@slow"], ["@fast"]] }] },
        { uri: "plain.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
      ],
    } as unknown as ProjectModel;
    const plan = { scenarios: [{ uri: "outline.feature", steps: [] }, { uri: "plain.feature", steps: [] }] } as unknown as ProjectPlan;
    return { model, plan };
  };
  const reachedBy = (tags: readonly string[]): readonly string[] => {
    const { model, plan } = outlineModel();
    const withHook = { ...model, hooks: { h1: hook("Before", tags) } } as unknown as ProjectModel;
    return consumersByFile(withHook, plan)["src/steps/hooks.steps.ts"] ?? [];
  };

  it("reaches it through a tag on one of its Examples blocks, as the run's rows carry it", () => {
    expect(reachedBy(["@slow"])).toEqual(["outline.feature"]);
    expect(reachedBy(["@fast and not @slow"])).toEqual(["outline.feature"]);
  });

  it("does not reach it when no block's rows match", () => {
    expect(reachedBy(["@slow and @fast"])).toEqual([]);
  });
});

describe("a helper that a hook entry imports", () => {
  const HELPER = "src/helpers/tags.ts";
  const ENTRY = "src/steps/hooks.steps.ts";
  const root = resolve("/project");
  const loaded = { root, configPath: resolve(root, "autometa.config.ts") } as unknown as LoadedProject;
  const graph: ImportGraph = {
    has: () => true,
    importersOf: (file) => (file === HELPER ? [ENTRY] : []),
    ...NO_IMPORTS,
  };

  /** The model as it is now: the entry's hook takes its tag expression from the helper, which says `@b` after the change. */
  const now = () => {
    const { model, plan } = modelWith([hook("Before", ["@b"])]);
    return { model: { ...model, files: { steps: [ENTRY] } } as ProjectModel, plan };
  };

  it("reruns the features the entry's hook used to apply to, as well as the ones it applies to now", () => {
    const { model, plan } = now();

    const affected = affectedFeatures({ since: "HEAD", changed: [HELPER], deleted: [] }, model, plan, loaded, {
      graph,
      previous: { [ENTRY]: ["a.feature", "ab.feature"] },
    });

    expect(affected.features).toEqual(["a.feature", "ab.feature", "b.feature"]);
  });

  it("reruns what the entry's hook applies to now when nothing is known of before", () => {
    const { model, plan } = now();

    const affected = affectedFeatures({ since: "HEAD", changed: [HELPER], deleted: [] }, model, plan, loaded, { graph });

    expect(affected.features).toEqual(["ab.feature", "b.feature"]);
  });
});

describe("a helper that registers hooks, reached through the imports of a step entry", () => {
  const ENTRY = "src/steps/bills.steps.ts";
  const HOOKS = "src/helpers/hooks.ts";
  const TAGS = "src/helpers/tags.ts";
  const root = resolve("/project");
  const loaded = { root, configPath: resolve(root, "autometa.config.ts") } as unknown as LoadedProject;
  /** `bills.steps.ts` imports `helpers/hooks.ts`, which registers the hook and imports `helpers/tags.ts` for its expression. */
  const importers: Record<string, readonly string[]> = { [TAGS]: [ENTRY, HOOKS], [HOOKS]: [ENTRY] };
  const graph: ImportGraph = { has: () => true, ...NO_IMPORTS, importersOf: (file) => importers[file] ?? [] };

  /** The hook is registered by the helper, as the registration source records it, and selects `@b` now. */
  const now = () => {
    const { model, plan } = modelWith([{ ...hook("Before", ["@b"]), source: { file: HOOKS, line: 3 } }]);
    return { model: { ...model, files: { steps: [ENTRY] } } as ProjectModel, plan };
  };

  it("reruns every feature the hook selects when the helper's own dependency changes, not only the entry's own", () => {
    const { model, plan } = now();

    const affected = affectedFeatures({ since: "HEAD", changed: [TAGS], deleted: [] }, model, plan, loaded, { graph });

    expect(affected.features).toEqual(["ab.feature", "b.feature"]);
    expect(affected.notes.join("\n")).not.toContain("Reaches no feature");
  });

  it("also reruns what the hook selected before the change", () => {
    const { model, plan } = now();

    const affected = affectedFeatures({ since: "HEAD", changed: [TAGS], deleted: [] }, model, plan, loaded, {
      graph,
      previous: { [HOOKS]: ["a.feature"] },
    });

    expect(affected.features).toEqual(["a.feature", "ab.feature", "b.feature"]);
  });

  it("treats the helper itself as a hook source when it is the file that changed", () => {
    const { model, plan } = now();

    const affected = affectedFeatures({ since: "HEAD", changed: [HOOKS], deleted: [] }, model, plan, loaded, {
      graph,
      previous: { [HOOKS]: ["a.feature"] },
    });

    expect(affected.features).toEqual(["a.feature", "ab.feature", "b.feature"]);
  });

  it("reruns the hook's features even when no step entry imports the hook helper", () => {
    const { model, plan } = now();
    const orphans: ImportGraph = { has: () => true, ...NO_IMPORTS, importersOf: (file) => (file === TAGS ? [HOOKS] : []) };

    const affected = affectedFeatures({ since: "HEAD", changed: [TAGS], deleted: [] }, model, plan, loaded, { graph: orphans });

    expect(affected.features).toEqual(["ab.feature", "b.feature"]);
  });

  it("leaves a changed helper that no hook source or entry reaches out, as before", () => {
    const { model, plan } = now();
    const other: ImportGraph = { has: () => true, ...NO_IMPORTS, importersOf: () => [] };

    const affected = affectedFeatures({ since: "HEAD", changed: ["src/helpers/unused.ts"], deleted: [] }, model, plan, loaded, { graph: other });

    expect(affected.features).toEqual([]);
    expect(affected.notes.join("\n")).toContain("Reaches no feature");
  });
});

/**
 * One rule places every file that is reached through the import graph: a save reruns every feature that used anything defined
 * in the saved file or in any file that imports it, as of now or as of the last run. These are the chains the rule covers.
 */
describe("every module in the reverse-import closure of a changed file contributes", () => {
  const ENTRY = "src/steps/bills.steps.ts";
  const DEFINITIONS = "src/helpers/definitions.ts";
  const HOOKS = "src/helpers/hooks.ts";
  const VALUES = "src/helpers/values.ts";
  const ENABLED = "src/helpers/enabled.ts";
  const UNUSED = "src/helpers/unused.ts";
  const root = resolve("/project");
  const loaded = { root, configPath: resolve(root, "autometa.config.ts") } as unknown as LoadedProject;

  /** The entry imports both helpers; each helper imports the value module that decides what it registers. */
  const importers: Record<string, readonly string[]> = {
    [VALUES]: [DEFINITIONS, ENTRY],
    [ENABLED]: [HOOKS, ENTRY],
    [DEFINITIONS]: [ENTRY],
    [HOOKS]: [ENTRY],
  };
  const graph: ImportGraph = { has: () => true, ...NO_IMPORTS, importersOf: (file) => importers[file] ?? [] };

  /**
   * Two features. `orders` has a scenario that uses `Given the bill is added up`, which the helper `definitions.ts` registers
   * (not the entry); `tabs` has none. The hook helper registers a `Before` for `@slow` only when it is enabled.
   */
  const project = (options: { hooks: boolean }): { model: ProjectModel; plan: ProjectPlan } => {
    const model = {
      scoping: "global",
      files: { steps: [ENTRY] },
      steps: { given: { id: "given", node: "root", keyword: "Given", source: { file: DEFINITIONS, line: 3 } } },
      hooks: options.hooks
        ? { before: { id: "before", kind: "Before", node: "root", tags: ["@slow"], source: { file: HOOKS, line: 4 } } }
        : {},
      features: [
        { uri: "orders.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
        { uri: "slow.feature", node: "root", tags: [], scenarios: [{ tags: ["@slow"] }] },
        { uri: "tabs.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
      ],
    } as unknown as ProjectModel;
    const plan = {
      scenarios: [
        { uri: "orders.feature", node: "root", steps: [{ step: "given", status: "bound" }] },
        { uri: "slow.feature", node: "root", steps: [] },
        { uri: "tabs.feature", node: "root", steps: [] },
      ],
    } as unknown as ProjectPlan;
    return { model, plan };
  };

  const reach = (changed: string, options: { hooks?: boolean; graph?: ImportGraph; previous?: Record<string, readonly string[]> } = {}) => {
    const { model, plan } = project({ hooks: options.hooks ?? true });
    return affectedFeatures({ since: "HEAD", changed: [changed], deleted: [] }, model, plan, loaded, {
      graph: options.graph ?? graph,
      ...(options.previous ? { previous: options.previous } : {}),
    });
  };

  it("reruns the scenarios that use a step a helper registers when a file the helper imports changes", () => {
    const affected = reach(VALUES, { hooks: false });

    expect(affected.features).toEqual(["orders.feature"]);
    expect(affected.notes.join("\n")).not.toContain("Reaches no feature");
  });

  it("reruns them when the helper that registers the step is the file that changed", () => {
    expect(reach(DEFINITIONS, { hooks: false }).features).toEqual(["orders.feature"]);
  });

  it("reruns the features a hook helper's hook applies to when a file the helper imports changes", () => {
    expect(reach(ENABLED).features).toEqual(["slow.feature"]);
  });

  it("reruns what a hook helper's hook applied to before, when the change removed the hook and the model no longer has it", () => {
    const affected = reach(ENABLED, { hooks: false, previous: { [HOOKS]: ["slow.feature", "tabs.feature"] } });

    expect(affected.features).toEqual(["slow.feature", "tabs.feature"]);
    expect(affected.notes.join("\n")).not.toContain("Reaches no feature");
  });

  it("reruns what a step helper's definition was used by before, when the definition is gone from the model", () => {
    const affected = reach(VALUES, { hooks: false, previous: { [DEFINITIONS]: ["tabs.feature"] } });

    expect(affected.features).toEqual(["orders.feature", "tabs.feature"]);
  });

  it("takes what any module in the closure affected before, whatever kind of module it is", () => {
    // The helper imports nothing and nothing but the entry imports it; the record holds the helper's own consumers.
    const affected = reach(UNUSED, { graph: { has: () => true, ...NO_IMPORTS, importersOf: (file) => (file === UNUSED ? [HOOKS] : []) }, previous: { [HOOKS]: ["tabs.feature"] } });

    expect(affected.features).toEqual(["slow.feature", "tabs.feature"]);
  });

  it("joins the consumers of every module in the closure", () => {
    expect(reach(VALUES).features).toEqual(["orders.feature"]);
    expect(reach(ENABLED, { previous: { [DEFINITIONS]: ["tabs.feature"] } }).features).toEqual(["slow.feature"]);
    expect(reach(VALUES, { previous: { [DEFINITIONS]: ["tabs.feature"], [HOOKS]: ["slow.feature"] } }).features).toEqual([
      "orders.feature",
      "tabs.feature",
    ]);
  });

  it("says a file reaches no feature only when the closure contributes nothing", () => {
    const orphan: ImportGraph = { has: () => true, ...NO_IMPORTS, importersOf: () => [] };
    const affected = reach(UNUSED, { graph: orphan });

    expect(affected.features).toEqual([]);
    expect(affected.notes.join("\n")).toContain("Reaches no feature");
    expect(affected.notes.join("\n")).toContain(UNUSED);
  });

  it("does not say it when the changed file reaches a feature only through what an importer affected before", () => {
    const affected = reach(UNUSED, { graph: { has: () => true, ...NO_IMPORTS, importersOf: () => [DEFINITIONS] }, hooks: false, previous: { [DEFINITIONS]: ["tabs.feature"] } });

    expect(affected.features).toEqual(["orders.feature", "tabs.feature"]);
    expect(affected.notes.join("\n")).not.toContain("Reaches no feature");
  });
});

describe("a file that stopped importing a helper since the last run", () => {
  const BILLS = "src/steps/bills.steps.ts";
  const ORDERS = "src/steps/orders.steps.ts";
  const HOOKS = "src/helpers/hooks.ts";
  const VALUES = "src/helpers/values.ts";
  const root = resolve("/project");
  const loaded = { root, configPath: resolve(root, "autometa.config.ts") } as unknown as LoadedProject;

  /** The edges of the run before: `bills.steps.ts` imported `helpers/hooks.ts`, which imported `helpers/values.ts`. */
  const before: Record<string, readonly string[]> = { [BILLS]: [HOOKS], [HOOKS]: [VALUES], [ORDERS]: [HOOKS] };
  const closureOf = (edges: Record<string, readonly string[]>, file: string): readonly string[] => {
    const found = new Set<string>();
    const pending = [file];
    while (pending.length > 0) {
      for (const next of edges[pending.pop() as string] ?? []) {
        if (!found.has(next) && next !== file) {
          found.add(next);
          pending.push(next);
        }
      }
    }
    return Array.from(found).sort();
  };
  const previousImports = { importsOf: (file: string) => closureOf(before, file) };

  /** Now `bills.steps.ts` imports nothing; `orders.steps.ts` still imports the helper that registers a global `Before`. */
  const after: Record<string, readonly string[]> = { [HOOKS]: [VALUES], [ORDERS]: [HOOKS] };
  const reverse = (file: string): readonly string[] =>
    Object.keys(after).filter((module) => closureOf(after, module).includes(file)).sort();
  const graph: ImportGraph = { has: () => true, importersOf: reverse, importsOf: (file) => closureOf(after, file), edges: () => ({}) };

  const project = (): { model: ProjectModel; plan: ProjectPlan } => {
    const model = {
      scoping: "global",
      files: { steps: [BILLS, ORDERS] },
      steps: {
        bill: { id: "bill", node: "root", keyword: "Given", source: { file: BILLS, line: 3 } },
        order: { id: "order", node: "root", keyword: "Given", source: { file: ORDERS, line: 3 } },
      },
      hooks: { before: { id: "before", kind: "Before", node: "root", tags: [], source: { file: HOOKS, line: 3 } } },
      features: [
        { uri: "bills.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
        { uri: "orders.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
      ],
    } as unknown as ProjectModel;
    const plan = {
      scenarios: [
        { uri: "bills.feature", node: "root", steps: [{ step: "bill", status: "bound" }] },
        { uri: "orders.feature", node: "root", steps: [{ step: "order", status: "bound" }] },
      ],
    } as unknown as ProjectPlan;
    return { model, plan };
  };

  const consumers = { [BILLS]: ["bills.feature"], [ORDERS]: ["orders.feature"], [HOOKS]: ["bills.feature", "orders.feature"] };

  const reach = (options: { previous?: typeof consumers; previousImports?: typeof previousImports } = {}) => {
    const { model, plan } = project();
    return affectedFeatures({ since: "watch", changed: [BILLS], deleted: [] }, model, plan, loaded, {
      graph,
      ...(options.previous ? { previous: options.previous } : {}),
      ...(options.previousImports ? { previousImports: options.previousImports } : {}),
    });
  };

  it("reruns what the helper affected at the last run, because the file's closure no longer reaches it", () => {
    const affected = reach({ previous: consumers, previousImports });

    expect(affected.features).toEqual(["bills.feature", "orders.feature"]);
    expect(affected.notes.join("\n")).toContain(`${BILLS} no longer imports ${HOOKS}`);
  });

  it("takes what the helpers below the dropped one affected too, since they were reached through it", () => {
    const affected = reach({ previous: { ...consumers, [HOOKS]: [], [VALUES]: ["orders.feature"] }, previousImports });

    expect(affected.features).toEqual(["bills.feature", "orders.feature"]);
  });

  it("does not count a helper the file still reaches through another import", () => {
    // Orders imports the hooks helper as before; a file that still reaches it loses nothing.
    const stillReaches = { importsOf: (file: string) => (file === BILLS ? [HOOKS, VALUES] : []) };
    const stays: ImportGraph = { ...graph, importsOf: stillReaches.importsOf };
    const { model, plan } = project();

    const affected = affectedFeatures({ since: "watch", changed: [BILLS], deleted: [] }, model, plan, loaded, {
      graph: stays,
      previous: { ...consumers, [HOOKS]: ["orders.feature"] },
      previousImports,
    });

    // The hook helper's own consumers are reached through the closure of the import, not as a loss.
    expect(affected.features).toEqual(["bills.feature"]);
  });

  it("reruns only what the file reaches now when the run before left no imports", () => {
    expect(reach({ previous: consumers }).features).toEqual(["bills.feature"]);
  });

  it("reruns only what the file reaches now when the run before left no consumers of the helper", () => {
    expect(reach({ previous: { [BILLS]: ["bills.feature"] }, previousImports }).features).toEqual(["bills.feature"]);
  });
});

describe("a file that started importing a helper since the last run", () => {
  const BILLS = "src/steps/bills.steps.ts";
  const ORDERS = "src/steps/orders.steps.ts";
  const HOOKS = "src/helpers/hooks.ts";
  const root = resolve("/project");
  const loaded = { root, configPath: resolve(root, "autometa.config.ts") } as unknown as LoadedProject;

  /** The helper registers a global `Before`; at the last run nothing imported it, so it was not loaded. Now `bills.steps.ts` does. */
  const previousImports = { importsOf: (): readonly string[] => [] };
  const graph: ImportGraph = {
    has: () => true,
    importersOf: (file) => (file === HOOKS ? [BILLS] : []),
    importsOf: (file) => (file === BILLS ? [HOOKS] : []),
    edges: () => ({}),
  };

  const project = (): { model: ProjectModel; plan: ProjectPlan } => {
    const model = {
      scoping: "global",
      files: { steps: [BILLS, ORDERS] },
      steps: {
        bill: { id: "bill", node: "root", keyword: "Given", source: { file: BILLS, line: 3 } },
        order: { id: "order", node: "root", keyword: "Given", source: { file: ORDERS, line: 3 } },
      },
      hooks: { before: { id: "before", kind: "Before", node: "root", tags: [], source: { file: HOOKS, line: 3 } } },
      features: [
        { uri: "bills.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
        { uri: "orders.feature", node: "root", tags: [], scenarios: [{ tags: [] }] },
      ],
    } as unknown as ProjectModel;
    const plan = {
      scenarios: [
        { uri: "bills.feature", node: "root", steps: [{ step: "bill", status: "bound" }] },
        { uri: "orders.feature", node: "root", steps: [{ step: "order", status: "bound" }] },
      ],
    } as unknown as ProjectPlan;
    return { model, plan };
  };

  it("reruns what the newly reached helper's registrations reach now, since they run from this load on", () => {
    const { model, plan } = project();
    const affected = affectedFeatures({ since: "watch", changed: [BILLS], deleted: [] }, model, plan, loaded, {
      graph,
      previous: { [BILLS]: ["bills.feature"], [ORDERS]: ["orders.feature"] },
      previousImports,
    });

    expect(affected.features).toEqual(["bills.feature", "orders.feature"]);
    expect(affected.notes.join("\n")).toContain(`${BILLS} now imports ${HOOKS}`);
  });

  it("adds nothing for a helper the file already reached at the last run", () => {
    const { model, plan } = project();
    const affected = affectedFeatures({ since: "watch", changed: [BILLS], deleted: [] }, model, plan, loaded, {
      graph,
      previous: { [BILLS]: ["bills.feature"], [ORDERS]: ["orders.feature"], [HOOKS]: ["orders.feature"] },
      previousImports: { importsOf: (file: string) => (file === BILLS ? [HOOKS] : []) },
    });

    expect(affected.features).toEqual(["bills.feature"]);
  });
});

describe("a rule hook filtered by tags", () => {
  /** A feature with one rule tagged `@rule`, whose scenarios are all tagged `@scenario`; and a feature with no rule. */
  const ruleModel = (tags: readonly string[], kind = "BeforeRule"): readonly string[] => {
    const model = {
      scoping: "global",
      steps: {},
      hooks: { h1: hook(kind, tags) },
      features: [
        {
          uri: "ruled.feature",
          node: "root",
          tags: ["@feature"],
          scenarios: [
            { tags: ["@feature", "@rule", "@scenario"], rule: "Refunds", ruleTags: ["@rule"] },
            { tags: ["@feature", "@rule", "@scenario"], rule: "Refunds", ruleTags: ["@rule"] },
          ],
        },
        { uri: "plain.feature", node: "root", tags: ["@feature"], scenarios: [{ tags: ["@feature", "@scenario"] }] },
      ],
    } as unknown as ProjectModel;
    const plan = { scenarios: [{ uri: "ruled.feature", steps: [] }, { uri: "plain.feature", steps: [] }] } as unknown as ProjectPlan;
    return consumersByFile(model, plan)["src/steps/hooks.steps.ts"] ?? [];
  };

  it("matches the feature's and the rule's tags, as the run does, not its scenarios'", () => {
    expect(ruleModel(["@rule and not @scenario"])).toEqual(["ruled.feature"]);
    expect(ruleModel(["@scenario"])).toEqual([]);
  });

  it("reaches no feature without a rule, where a rule hook never runs", () => {
    expect(ruleModel([])).toEqual(["ruled.feature"]);
  });

  it("reaches a rule whose tags the model does not hold, rather than guess", () => {
    const model = {
      scoping: "global",
      steps: {},
      hooks: { h1: hook("BeforeRule", ["@rule"]) },
      features: [{ uri: "ruled.feature", node: "root", tags: [], scenarios: [{ tags: ["@scenario"], rule: "Refunds" }] }],
    } as unknown as ProjectModel;
    const plan = { scenarios: [{ uri: "ruled.feature", steps: [] }] } as unknown as ProjectPlan;
    expect(consumersByFile(model, plan)["src/steps/hooks.steps.ts"]).toEqual(["ruled.feature"]);
  });
});

describe("a deleted file that imported a helper at the last run", () => {
  const BILLS = "bills/bills.steps.ts";
  const HOOKS = "shared/hooks.ts";
  const root = resolve("/project");
  const base = root.split("\\").join("/");
  const index = {
    base,
    titles: {},
    caseInsensitive: false,
    groups: [
      { group: "bills", root: "bills", rootAbs: `${base}/bills`, modulePaths: [], declaredModulePaths: [] },
      { group: "orders", root: "orders", rootAbs: `${base}/orders`, modulePaths: [], declaredModulePaths: [] },
    ],
    featureRoots: [],
    stepScoping: "scoped",
    scoped: true,
  };
  const loaded = { root, configPath: resolve(root, "autometa.config.ts"), live: { index } } as unknown as LoadedProject;

  /** The run before: the bills step file imported the shared helper whose global hook reached both groups. */
  const previousImports = { importsOf: (file: string) => (file === BILLS ? [HOOKS] : []) };
  /** Now the bills step file is gone, and nothing imports the helper. */
  const graph: ImportGraph = { has: () => true, importersOf: () => [], importsOf: () => [], edges: () => ({}) };

  const model = {
    scoping: "scoped",
    files: { steps: [] },
    steps: {},
    hooks: {},
    features: [
      { uri: "bills/bills.feature", node: "bills", tags: [], scenarios: [{ tags: [] }] },
      { uri: "orders/orders.feature", node: "orders", tags: [], scenarios: [{ tags: [] }] },
    ],
  } as unknown as ProjectModel;
  const plan = {
    scenarios: [
      { uri: "bills/bills.feature", node: "bills", steps: [] },
      { uri: "orders/orders.feature", node: "orders", steps: [] },
    ],
  } as unknown as ProjectPlan;

  it("reruns what the helpers it imported affected at the last run, beyond its own folder", () => {
    const affected = affectedFeatures({ since: "watch", changed: [BILLS], deleted: [BILLS] }, model, plan, loaded, {
      graph,
      previous: { [BILLS]: ["bills/bills.feature"], [HOOKS]: ["bills/bills.feature", "orders/orders.feature"] },
      previousImports,
    });

    expect(affected.features).toEqual(["bills/bills.feature", "orders/orders.feature"]);
    expect(affected.notes.join("\n")).toContain(`${BILLS} no longer imports ${HOOKS}`);
  });
});
