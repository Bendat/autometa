import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadProject, resolveLoadedProject } from "../load";
import { planProject } from "../pure";
import {
  conformanceProjects,
  materializeProject,
  summarizeModel,
  summarizePlan,
  treeConformanceProjects,
  treeMirrors,
  type ConformanceProject,
} from "../testing";

import { linkWorkspacePackages } from "./workspace-links";

/**
 * A kit project written as a suite tree must say what the builder project it mirrors says: the same nodes, the
 * same placements, the same ids, the same visible steps, the same plan and the same bindings. Only where the
 * definitions sit (their files and lines) may differ.
 */
const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch, ["runner", "suite-tree"]);
  base = mkdtempSync(join(scratch, "tree-differential-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const envOf = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.AUTOMETA_ENVIRONMENT;
  return env;
};

const load = async (project: ConformanceProject) => {
  const dir = materializeProject(project, join(base, ...project.name.split("/")));
  const loaded = await loadProject({ cwd: dir, env: envOf(), definitions: true });
  const model = resolveLoadedProject(loaded);
  return { loaded, model, plan: planProject(model, { live: loaded.live }) };
};

describe.each(treeConformanceProjects.map((project) => [project.name, project] as const))("%s", (name, tree) => {
  const mirrorName = treeMirrors[name];
  const mirror = conformanceProjects.find((candidate) => candidate.name === mirrorName);

  it("mirrors a builder project of the kit", () => {
    expect(mirror?.name).toBe(mirrorName);
  });

  it("states the same expectations as the project it mirrors", () => {
    expect(tree.expect).toEqual(mirror?.expect);
  });

  it("resolves to the same model, step ids and bindings as the project it mirrors", async () => {
    if (!mirror) {
      throw new Error(`no kit project ${String(mirrorName)}`);
    }
    const [fromTree, fromBuilder] = [await load(tree), await load(mirror)];

    expect(fromTree.model.nodes.map((node) => [node.id, node.parent, node.visible.steps])).toEqual(
      fromBuilder.model.nodes.map((node) => [node.id, node.parent, node.visible.steps])
    );
    // The files load in glob order, so the two projects register in different orders; the ids do not depend on it.
    expect(Object.keys(fromTree.model.steps).sort()).toEqual(Object.keys(fromBuilder.model.steps).sort());
    expect(summarizeModel(fromTree.model)).toEqual(summarizeModel(fromBuilder.model));
    expect(fromTree.model.features).toEqual(fromBuilder.model.features);
    expect(summarizePlan(fromTree.model, fromTree.plan)).toEqual(summarizePlan(fromBuilder.model, fromBuilder.plan));
    expect(fromTree.plan.bindings).toEqual(fromBuilder.plan.bindings);
    expect(fromTree.plan.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(
      fromBuilder.plan.diagnostics.map((diagnostic) => diagnostic.code)
    );
  });

  it("puts every step on the node it was registered on, in the file that registers it", async () => {
    const { model } = await load(tree);
    const placed = Object.values(model.steps)
      .map((step) => `${step.node} ${step.expression.source} ${step.source.file}`)
      .sort();
    expect(placed).toEqual([
      "api a user is signed in groups/api/api.steps.ts",
      "api an api admin signs in groups/api/api.steps.ts",
      "api/billing an invoice is due groups/api/billing/billing.steps.ts",
      "root a user is signed in suite.ts",
      "root the service is up suite.ts",
      "shop a shopper arrives groups/shop/shop.steps.ts",
      "shop a user is signed in groups/shop/shop.steps.ts",
      "shop/cart the cart has an item groups/shop/cart/cart.steps.ts",
    ]);
  });
});
