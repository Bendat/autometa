import { parseGherkin } from "@autometa/gherkin";
import type { ExecutorRuntime } from "@autometa/executor";

import { getRegistry, readNode } from "../index";
import type { HookRegistration, NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";

/*
 * Runs a feature against a suite tree the way a host does: the executor builds the feature's environment, the runner's coordinator
 * registers its suites and tests, and a fake runtime runs them. Shared by the specs that run a feature (rule hooks, RegExp steps).
 */
export const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

interface Suite {
  readonly title: string;
  readonly before: (() => unknown)[];
  readonly after: (() => unknown)[];
  readonly each: { before: (() => unknown)[]; after: (() => unknown)[] };
  readonly children: (Suite | { readonly title: string; readonly run: () => unknown })[];
}

/** A runtime that collects the suites and tests a feature registers and runs them in order, the way a host does. */
const fakeRuntime = (thrown: unknown[] = []): { runtime: ExecutorRuntime; run: () => Promise<string[]> } => {
  const top: Suite = { title: "", before: [], after: [], each: { before: [], after: [] }, children: [] };
  const stack: Suite[] = [top];
  const current = (): Suite => stack[stack.length - 1] as Suite;
  const suite = ((title: string, handler: () => void): void => {
    const next: Suite = { title, before: [], after: [], each: { before: [], after: [] }, children: [] };
    current().children.push(next);
    stack.push(next);
    handler();
    stack.pop();
  }) as unknown as ExecutorRuntime["suite"];
  const test = ((title: string, run: () => unknown): void => {
    current().children.push({ title, run });
  }) as unknown as ExecutorRuntime["test"];
  for (const target of [suite, test] as any[]) {
    target.skip = target;
    target.only = target;
  }
  const runtime = {
    suite,
    test,
    beforeAll: (handler: () => unknown) => void current().before.push(handler),
    afterAll: (handler: () => unknown) => void current().after.push(handler),
    beforeEach: (handler: () => unknown) => void current().each.before.push(handler),
    afterEach: (handler: () => unknown) => void current().each.after.push(handler),
    currentTestName: () => undefined,
  } as unknown as ExecutorRuntime;
  const failures: string[] = [];
  const attempt = async (what: string, fn: () => unknown): Promise<boolean> => {
    try {
      await fn();
      return true;
    } catch (error) {
      thrown.push(error);
      // The executor reports several failures of one scope as one error whose `cause` lists them.
      const cause = (error as { cause?: unknown }).cause;
      const causes = Array.isArray(cause) ? (cause as Error[]).map((each) => `\n  - ${each.message}`).join("") : "";
      failures.push(`${what}: ${(error as Error).message}${causes}`);
      return false;
    }
  };
  const walk = async (node: Suite, inherited: Suite[]): Promise<void> => {
    const ready = await attempt(`before all of ${node.title}`, async () => {
      for (const hook of node.before) {
        await hook();
      }
    });
    if (ready) {
      for (const child of node.children) {
        if ("children" in child) {
          await walk(child, [...inherited, node]);
          continue;
        }
        for (const parent of [...inherited, node]) {
          for (const hook of parent.each.before) {
            await attempt(`before each of ${child.title}`, hook);
          }
        }
        await attempt(child.title, child.run);
        for (const parent of [node, ...[...inherited].reverse()]) {
          for (const hook of parent.each.after) {
            await attempt(`after each of ${child.title}`, hook);
          }
        }
      }
    }
    for (const hook of node.after) {
      await attempt(`after all of ${node.title}`, hook);
    }
  };
  return { runtime, run: async () => (await walk(top, []), failures) };
};

const depthOf = (meta: NodeMeta): number => (meta.parent ? depthOf(meta.parent) + 1 : 0);
const rankedByDepth = (hooks: HookRegistration[]): HookRegistration[] => hooks.map((hook, at) => ({ hook, at })).sort((a, b) => depthOf(a.hook.owner) - depthOf(b.hook.owner) || a.at - b.at).map(({ hook }) => hook);

/** The plan the project hands the executor: the environment's own plan with the feature, its rules and scenarios as scopes. */
const withScopes = (plan: any, feature: any): any => {
  const scopesById = new Map<string, any>(plan.scopesById);
  const scope = (kind: string, element: any, children: any[] = []): any => {
    const made = { id: element.id ?? element.name, kind, name: element.name, mode: "default", tags: element.tags ?? [], steps: plan.root.steps, hooks: [], children, pending: false };
    scopesById.set(made.id, made);
    return made;
  };
  const children = (feature.elements ?? []).map((element: any) =>
    "elements" in element
      ? scope("rule", element, element.elements.map((inner: any) => scope(inner.exampleGroups !== undefined ? "scenarioOutline" : "scenario", inner)))
      : scope(element.exampleGroups !== undefined ? "scenarioOutline" : "scenario", element)
  );
  const featureScope = scope("feature", { ...feature, id: feature.uri ?? feature.name }, children);
  const root = { ...plan.root, children: [...plan.root.children, featureScope] };
  scopesById.set(root.id, root);
  return { ...plan, root, scopesById };
};

/**
 * Runs `text` against the tree the way a host does: the executor builds the environment of the feature, the runner's
 * coordinator registers its suites and tests, and a runtime runs them in order. The feature's scenarios run their steps.
 * `thrown` is given each error the host would be handed, as it is, for a spec that looks further than its message.
 * `keepWorker` leaves the process's scopes open after the feature, as a host with a worker of its own does (a load).
 */
export const runFeature = async (
  root: unknown,
  text: string,
  node: unknown = root,
  thrown?: unknown[],
  { keepWorker = false }: { readonly keepWorker?: boolean } = {}
): Promise<string[]> => {
  const meta = readNode(node) as NodeMeta;
  const feature = parseGherkin(text);
  const registrations = getRegistry().registrations;
  const built = createTreeEnvironment({
    feature: { name: feature.name, tags: [...feature.tags], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    // The hooks of the nodes in the chain, outer nodes first as the project orders them (equal depth keeps registration order).
    hooks: rankedByDepth(registrations.filter((entry) => entry.kind === "hook" && chainOf(meta).includes(entry.owner)) as HookRegistration[]),
  });
  const { runtime, run } = fakeRuntime(thrown);
  if (keepWorker) runtime.afterWorker = () => undefined;
  const environment = built.environment as any;
  environment.coordinateFeature({ feature, plan: withScopes(environment.getPlan(), feature), config: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } }, runtime }).register(runtime);
  return run();
};

