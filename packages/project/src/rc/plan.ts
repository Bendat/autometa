import type { SimpleFeature, SimpleRule } from "@autometa/gherkin";

import type { RcHook, RcPlan, RcScope, RcSourceRef, RcStep, RecordedBindings } from "./types";

/** `hooks` ordered by `rank`, lowest first; equal ranks keep their place. */
export const orderHooksByRank = <Hook>(hooks: readonly Hook[], rank: (hook: Hook) => number): Hook[] =>
  hooks
    .map((hook, position) => ({ hook, position, rank: rank(hook) }))
    .sort((a, b) => a.rank - b.rank || a.position - b.position)
    .map((entry) => entry.hook);

type Element = SimpleFeature["elements"][number];

const isScenario = (element: Element): boolean =>
  "steps" in element && !("exampleGroups" in element) && !("elements" in element);

const isScenarioOutline = (element: Element): boolean => "steps" in element && "exampleGroups" in element;

const isRule = (element: Element): element is SimpleRule =>
  "elements" in element && Array.isArray((element as SimpleRule).elements);

/**
 * Builds the plan one feature runs against: the environment's own plan with the feature, its rules
 * and its scenarios added as scopes, each seeing exactly `visible`.
 *
 * `visible` is the list of step definitions the feature may use, in the order they are tried;
 * the caller decides it (the scope rules in `@autometa/project/pure`). When `restrictSteps` is
 * set, `stepsById` is cut down to those definitions, so a lookup by id cannot reach a step the
 * feature cannot see; otherwise the environment's steps stay as they were.
 *
 * Hooks stay on the plan as the environment holds them: the scopes this adds carry none. The root
 * scope's hooks keep their registration order, except that `hookRank` (when given) sorts them first:
 * a hook with a lower rank comes before one with a higher rank, and equal ranks keep the order
 * they were registered in (D-53 item 5). The executor breaks every other tie by position in this
 * list, so this is the order hooks of equal `order` run in, before and after alike.
 */
export const createFeatureScopePlan = <Plan extends RcPlan>(
  feature: SimpleFeature,
  basePlan: Plan,
  options: {
    readonly visible: readonly RcStep[];
    readonly restrictSteps: boolean;
    /** What the project plan recorded for this feature: set on the feature's scope for the test builder to execute. */
    readonly bindings?: RecordedBindings | undefined;
    readonly hookRank?: ((hook: RcHook) => number) | undefined;
  }
): Plan => {
  const visible = options.visible;
  const scopedStepsById = options.restrictSteps
    ? (() => {
        const allowed = new Set(visible.map((step) => step.id));
        const next = new Map<string, RcStep>();
        for (const [id, definition] of basePlan.stepsById.entries()) {
          if (allowed.has(id)) {
            next.set(id, definition);
          }
        }
        return next;
      })()
    : basePlan.stepsById;

  const scopesById = new Map<string, RcScope>(basePlan.scopesById);
  const scenarioScope = (element: Element): RcScope => {
    const scope: RcScope = {
      id: element.id ?? element.name,
      kind: isScenarioOutline(element) ? "scenarioOutline" : "scenario",
      name: element.name,
      mode: "default",
      tags: element.tags ?? [],
      steps: visible,
      hooks: [],
      children: [],
      pending: false,
    };
    scopesById.set(scope.id, scope);
    return scope;
  };

  const featureChildren: RcScope[] = [];
  for (const element of feature.elements ?? []) {
    if (isScenario(element) || isScenarioOutline(element)) {
      featureChildren.push(scenarioScope(element));
    } else if (isRule(element)) {
      const ruleChildren: RcScope[] = [];
      for (const ruleElement of element.elements ?? []) {
        if (isScenario(ruleElement) || isScenarioOutline(ruleElement)) {
          ruleChildren.push(scenarioScope(ruleElement));
        }
      }
      const ruleScope: RcScope = {
        id: element.id ?? element.name,
        kind: "rule",
        name: element.name,
        mode: "default",
        tags: element.tags ?? [],
        steps: visible,
        hooks: [],
        children: ruleChildren,
        pending: false,
      };
      featureChildren.push(ruleScope);
      scopesById.set(ruleScope.id, ruleScope);
    }
  }

  const featureScope: RcScope = {
    id: feature.uri ?? feature.name,
    kind: "feature",
    name: feature.name,
    mode: "default",
    tags: feature.tags ?? [],
    steps: visible,
    hooks: [],
    children: featureChildren,
    pending: false,
    ...(options.bindings ? { bindings: options.bindings } : {}),
  };

  const updatedRoot: RcScope = {
    ...basePlan.root,
    ...(options.hookRank ? { hooks: orderHooksByRank((basePlan.root.hooks ?? []) as readonly RcHook[], options.hookRank) } : {}),
    children: [...basePlan.root.children, featureScope],
  };
  scopesById.set(featureScope.id, featureScope);
  scopesById.set(updatedRoot.id, updatedRoot);

  const scopePlan: RcPlan & { worldFactory?: unknown; parameterRegistry?: unknown } = {
    root: updatedRoot,
    stepsById: scopedStepsById,
    hooksById: basePlan.hooksById,
    scopesById,
  };
  if (basePlan.worldFactory) {
    scopePlan.worldFactory = basePlan.worldFactory;
  }
  if (basePlan.parameterRegistry) {
    scopePlan.parameterRegistry = basePlan.parameterRegistry;
  }
  return scopePlan as Plan;
};

/**
 * The ids a plan's definitions are given by {@link withStableIds}; `undefined` keeps the id the definition has.
 * `stepSource` and `hookSource` replace the call site a definition reports: a definition an executor registered on the
 * author's behalf carries the executor's own, and the author's is the one to report.
 */
export interface StableIds {
  readonly step: (step: RcStep) => string | undefined;
  readonly hook: (hook: RcHook) => string | undefined;
  readonly stepSource?: ((step: RcStep) => RcSourceRef | undefined) | undefined;
  readonly hookSource?: ((hook: RcHook) => RcSourceRef | undefined) | undefined;
}

/**
 * The plan with every step and hook carrying the id the project model gives it (a hash of its node,
 * keyword and expression, or its node, kind, description and tags), instead of the `step-<n>` and
 * `hook-<n>` counter the builder assigned when the file ran. A counter depends on what else the
 * process registered first, so two workers (or the main process and a worker) disagree about it;
 * the model's id is the same everywhere. The executor reports these ids as `definitionId` and
 * `hookId`, so they are what the Messages stream and the plan name.
 *
 * Definitions are copied, not changed: the builder's own plan keeps its ids. A definition that two
 * objects share (the same call site seen twice) maps to one copy. Order is kept, in `stepsById`,
 * `hooksById` and every scope's `steps` and `hooks`.
 */
export const withStableIds = <Plan extends RcPlan>(plan: Plan, ids: StableIds): Plan => {
  const steps = new Map<RcStep, RcStep>();
  const hooks = new Map<RcHook, RcHook>();
  const stepOf = (step: RcStep): RcStep => {
    let copy = steps.get(step);
    if (!copy) {
      const id = ids.step(step);
      copy = id === undefined || id === step.id ? step : { ...step, id };
      const source = ids.stepSource?.(step);
      if (source !== undefined) {
        copy = { ...copy, source };
      }
      steps.set(step, copy);
    }
    return copy;
  };
  const hookOf = (hook: RcHook): RcHook => {
    let copy = hooks.get(hook);
    if (!copy) {
      const id = ids.hook(hook);
      copy = id === undefined || id === hook.id ? hook : { ...hook, id };
      const source = ids.hookSource?.(hook);
      if (source !== undefined) {
        copy = { ...copy, source };
      }
      hooks.set(hook, copy);
    }
    return copy;
  };

  const scopesById = new Map<string, RcScope>();
  const scopeOf = (scope: RcScope): RcScope => {
    const copy: RcScope = {
      ...scope,
      steps: (scope.steps ?? []).map(stepOf),
      hooks: (scope.hooks ?? []).map((hook) => hookOf(hook as RcHook)),
      children: (scope.children ?? []).map(scopeOf),
    };
    scopesById.set(copy.id, copy);
    return copy;
  };
  const root = scopeOf(plan.root);
  // A scope the tree does not reach (the builder keeps one for every scope it made) is copied as it was.
  for (const [id, scope] of plan.scopesById) {
    if (!scopesById.has(id)) {
      scopesById.set(id, scope);
    }
  }

  const stepsById = new Map<string, RcStep>();
  for (const step of plan.stepsById.values()) {
    const copy = stepOf(step);
    stepsById.set(copy.id, copy);
  }
  const hooksById = new Map<string, RcHook>();
  for (const hook of plan.hooksById.values()) {
    const copy = hookOf(hook);
    hooksById.set(copy.id, copy);
  }

  return { ...plan, root, stepsById, hooksById, scopesById };
};
