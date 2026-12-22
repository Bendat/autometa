import type { ExecutorRuntime } from "@autometa/executor";
import { parseGherkin } from "@autometa/gherkin";
import { createTreeEnvironment, getRegistry, readNode, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";

/*
 * Runs a feature of plain scenarios against a suite tree the way a host does: the executor resolves and runs its steps,
 * so a step is told what its keyword stands for, and a step that fails stops its scenario.
 */

interface Test {
  readonly title: string;
  readonly run: () => unknown;
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

/** Runs the scenarios of `text` in order and returns each failure as `<scenario>: <message>`. */
export async function runFeature(root: unknown, text: string): Promise<string[]> {
  const meta = readNode(root) as NodeMeta;
  const chain = chainOf(meta);
  const feature = parseGherkin(text);
  const registrations = getRegistry().registrations;
  const built = createTreeEnvironment({
    feature: { name: feature.name, tags: [...feature.tags], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook" && chain.includes(entry.owner)) as HookRegistration[],
  });

  const tests: Test[] = [];
  const beforeEach: (() => unknown)[] = [];
  const afterEach: (() => unknown)[] = [];
  const beforeAll: (() => unknown)[] = [];
  const afterAll: (() => unknown)[] = [];
  const suite = (_title: string, register: () => void): void => register();
  const test = (title: string, run: () => unknown): void => void tests.push({ title, run });
  for (const target of [suite, test] as unknown as Record<string, unknown>[]) {
    target["skip"] = target;
    target["only"] = target;
  }
  const runtime = {
    suite,
    test,
    beforeAll: (hook: () => unknown) => void beforeAll.push(hook),
    afterAll: (hook: () => unknown) => void afterAll.push(hook),
    beforeEach: (hook: () => unknown) => void beforeEach.push(hook),
    afterEach: (hook: () => unknown) => void afterEach.push(hook),
    currentTestName: () => undefined,
  } as unknown as ExecutorRuntime;

  // The environment's own plan, with the feature and its scenarios as scopes, as the project hands it to the executor.
  const environment = built.environment as unknown as {
    getPlan(): { root: { steps: unknown[]; children: unknown[]; id: string }; scopesById: Map<string, unknown> };
    coordinateFeature(input: unknown): { register(runtime: ExecutorRuntime): void };
  };
  const plan = environment.getPlan();
  const scopesById = new Map(plan.scopesById);
  const scope = (kind: string, id: string, name: string, children: unknown[]): unknown => {
    const made = { id, kind, name, mode: "default", tags: [], steps: plan.root.steps, hooks: [], children, pending: false };
    scopesById.set(id, made);
    return made;
  };
  const scenarios = ((feature.elements ?? []) as unknown as { id: string; name: string }[]).map((element) =>
    scope("scenario", element.id, element.name, [])
  );
  const featureScope = scope("feature", "features/test.feature", feature.name, scenarios);
  const planRoot = { ...plan.root, children: [...plan.root.children, featureScope] };
  scopesById.set(planRoot.id, planRoot);

  environment
    .coordinateFeature({
      feature,
      plan: { ...plan, root: planRoot, scopesById },
      config: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
      runtime,
    })
    .register(runtime);

  const failures: string[] = [];
  for (const hook of beforeAll) await hook();
  for (const scenario of tests) {
    try {
      for (const hook of beforeEach) await hook();
      await scenario.run();
    } catch (error) {
      // Several failures of one scenario (a soft node's) come as one error whose `cause` lists them.
      const cause = (error as { cause?: unknown }).cause;
      const causes = Array.isArray(cause) ? (cause as Error[]).map((each) => `\n${each.message}`).join("") : "";
      failures.push(`${scenario.title}: ${(error as Error).message}${causes}`);
    }
    for (const hook of afterEach) await hook();
  }
  for (const hook of afterAll) await hook();
  return failures;
}
