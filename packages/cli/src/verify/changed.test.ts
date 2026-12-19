import { resolve } from "node:path";

import type { LoadedProject } from "@autometa/project";
import type { HookDef, ProjectModel, ProjectPlan } from "@autometa/project/pure";
import { describe, expect, it } from "vitest";

import type { ImportGraph } from "../compiler/import-graph";

import { affectedFeatures, consumersByFile } from "./changed";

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

describe("a helper that a hook entry imports", () => {
  const HELPER = "src/helpers/tags.ts";
  const ENTRY = "src/steps/hooks.steps.ts";
  const root = resolve("/project");
  const loaded = { root, configPath: resolve(root, "autometa.config.ts") } as unknown as LoadedProject;
  const graph: ImportGraph = {
    has: () => true,
    importersOf: (file) => (file === HELPER ? [ENTRY] : []),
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
  const graph: ImportGraph = { has: () => true, importersOf: (file) => importers[file] ?? [] };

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
    const orphans: ImportGraph = { has: () => true, importersOf: (file) => (file === TAGS ? [HOOKS] : []) };

    const affected = affectedFeatures({ since: "HEAD", changed: [TAGS], deleted: [] }, model, plan, loaded, { graph: orphans });

    expect(affected.features).toEqual(["ab.feature", "b.feature"]);
  });

  it("leaves a changed helper that no hook source or entry reaches out, as before", () => {
    const { model, plan } = now();
    const other: ImportGraph = { has: () => true, importersOf: () => [] };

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
  const graph: ImportGraph = { has: () => true, importersOf: (file) => importers[file] ?? [] };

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
    const affected = reach(UNUSED, { graph: { has: () => true, importersOf: (file) => (file === UNUSED ? [HOOKS] : []) }, previous: { [HOOKS]: ["tabs.feature"] } });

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
    const orphan: ImportGraph = { has: () => true, importersOf: () => [] };
    const affected = reach(UNUSED, { graph: orphan });

    expect(affected.features).toEqual([]);
    expect(affected.notes.join("\n")).toContain("Reaches no feature");
    expect(affected.notes.join("\n")).toContain(UNUSED);
  });

  it("does not say it when the changed file reaches a feature only through what an importer affected before", () => {
    const affected = reach(UNUSED, { graph: { has: () => true, importersOf: () => [DEFINITIONS] }, hooks: false, previous: { [DEFINITIONS]: ["tabs.feature"] } });

    expect(affected.features).toEqual(["orders.feature", "tabs.feature"]);
    expect(affected.notes.join("\n")).not.toContain("Reaches no feature");
  });
});
