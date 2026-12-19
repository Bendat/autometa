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
