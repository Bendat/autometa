import { createStepArgumentMatcher, withStringGroups, type StepArgumentMatcher } from "@autometa/executor/internal";
import type { SimpleFeature } from "@autometa/gherkin";
import type { LoadedProject } from "@autometa/project";
import type { RunStep } from "@autometa/project/runtime";
import {
  createExpressionCompiler,
  type ExpressionSpec,
  registryFrom,
  rowsThatRun,
  type ProjectModel,
  type ProjectPlan,
  type ScenarioModel,
  type StepId,
} from "@autometa/project/pure";

import { rankOf } from "./nodes";

/** The code for a parameter transform that throws on the arguments a feature gives it. See the error-code registry. */
export const AM2110 = "AM2110";

/** One step of a feature whose arguments a parameter type could not convert. */
export interface ConversionFailure {
  readonly feature: string;
  readonly line: number;
  /** The step as written (for an outline, the example text), keyword included. */
  readonly step: string;
  readonly node: string;
  /** What the transform threw. */
  readonly reason: string;
  /** The definition the step binds to. */
  readonly definition?: { readonly file?: string; readonly line?: number } | undefined;
}

export interface BindResult {
  readonly failures: readonly ConversionFailure[];
  /** Steps whose arguments were converted. */
  readonly checked: number;
  /** Steps whose conversion needs the scenario's world, left for the run. */
  readonly needsWorld: number;
  /** Steps that could not be checked because no parameter registry was reachable. */
  readonly unreachable: number;
}

/** What the parameter types `@autometa/project` collects ask the world for when they have a `resolve`. */
const RESOLVES_IN_RUN = Symbol.for("@autometa/project/resolves-in-run");

/** What a transform reads from the world; a stand-in for one throws this, so the step is left for the run. */
class WorldNeeded extends Error {
  constructor(property: string) {
    super(`a parameter transform read "${property}" from the scenario's world`);
    this.name = "WorldNeeded";
  }
}

/**
 * A world that holds nothing. A parameter transform that only converts text never touches it; one that
 * reads the scenario's world (`runtime.world.app`) cannot be judged without a scenario, so the read is
 * recognised and the step is counted as left for the run rather than failed.
 */
const absentWorld = (onResolve: () => void): object =>
  new Proxy(
    {},
    {
      get: (_target, property) => {
        // A parameter type with `resolve` says so, after its transformer: the step is left for the run.
        if (property === RESOLVES_IN_RUN) {
          return onResolve;
        }
        throw new WorldNeeded(String(property));
      },
    }
  );

const needsWorld = (error: unknown): boolean => {
  for (let current: unknown = error, depth = 0; current !== undefined && depth < 5; depth += 1) {
    if (current instanceof WorldNeeded) {
      return true;
    }
    current = (current as { cause?: unknown } | null)?.cause;
  }
  return false;
};

const SETTLE_MS = 5000;

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";

/** Waits for a converted value that is a promise (an async transform), so a rejection is a finding and not an unhandled rejection. */
const settle = async (values: readonly unknown[]): Promise<void> => {
  const pending = values.filter(isThenable);
  if (pending.length === 0) {
    return;
  }
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`an async parameter transform did not settle within ${SETTLE_MS} ms`)), SETTLE_MS);
  });
  try {
    await Promise.race([Promise.all(pending), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Every distinct text a step with more distinct texts than the model keeps (25) takes across the example rows a run
 * executes. The model keeps only a sample of such a step, so its rows are read from the parsed feature. The
 * Examples blocks that run are the plan's (`keptBlocks`), not worked out here again. `undefined` when the step
 * is not found.
 */
const allExpansions = (
  feature: SimpleFeature | undefined,
  scenarioLine: number,
  stepLine: number,
  kept: readonly number[] | undefined
): string[] | undefined => {
  if (!feature) {
    return undefined;
  }
  const elements = feature.elements.flatMap((element) => ("elements" in element ? element.elements : [element]));
  for (const element of elements) {
    if (!("compiledScenarios" in element) || element.location?.line !== scenarioLine) {
      continue;
    }
    const position = element.steps.findIndex((step) => step.location?.line === stepLine);
    const written = element.steps[position]?.text;
    if (position < 0 || written === undefined) {
      return undefined;
    }
    const texts = new Set<string>();
    for (const row of element.compiledScenarios) {
      if (kept !== undefined && !kept.includes(element.exampleGroups.findIndex((group) => group.id === row.exampleGroupId))) {
        continue;
      }
      const text = row.steps[position]?.text;
      if (text !== undefined && text !== written) {
        texts.add(text);
      }
    }
    return Array.from(texts);
  }
  return undefined;
};

const reasonOf = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0]?.trim() || "it threw";
};

/**
 * The `bind` stage's argument check: for every step the plan bound, run the definition's parameter types
 * over the arguments the feature gives it, with the registry its own runner uses, exactly as the
 * executor does before it calls a handler (`createStepArgumentMatcher`). A transform that throws, or
 * rejects, is a finding naming the feature line. An outline step is checked once per distinct example text.
 * No handler, hook or fixture factory is called.
 */
export const checkArguments = (
  model: ProjectModel,
  plan: ProjectPlan,
  loaded: LoadedProject
): Promise<BindResult> => {
  // A transform that throws after an earlier async one returned leaves that promise unawaited; the
  // executor's matcher handles it, so a rejection there is a finding of the throw, never a crash.
  return checkEach(model, plan, loaded);
};

const checkEach = async (model: ProjectModel, plan: ProjectPlan, loaded: LoadedProject): Promise<BindResult> => {
  const live = loaded.live;
  const failures: ConversionFailure[] = [];
  let checked = 0;
  let worldBound = 0;
  let unreachable = 0;
  if (!live) {
    return { failures, checked, needsWorld: worldBound, unreachable };
  }

  const liveById = new Map<StepId, RunStep>();
  for (const definition of live.definitions) {
    const id = live.idOf.get(definition);
    if (id !== undefined && !liveById.has(id)) {
      liveById.set(id, definition);
    }
  }

  const scenarios = new Map<string, ScenarioModel>();
  for (const feature of model.features) {
    for (const scenario of feature.scenarios) {
      scenarios.set(`${feature.uri}\0${scenario.id}`, scenario);
    }
  }

  const compilers = new Map<unknown, ReturnType<typeof createExpressionCompiler>>();
  const matchers = new Map<unknown, Map<StepId, StepArgumentMatcher<object>>>();
  const seen = new Set<string>();
  let resolvesInRun = false;
  const world = absentWorld(() => {
    resolvesInRun = true;
  });
  const environmentOfNode = (live as { readonly environmentOf?: (node: string) => { getPlan(): { parameterRegistry?: unknown } } | undefined }).environmentOf;

  for (const scenario of plan.scenarios) {
    // A suite tree has an environment for each node: its parameter types are its own and its ancestors'.
    // A config group or module that the tree gives no node runs on the nearest node above it, as a run does.
    let node: string | undefined = scenario.node;
    let environment = environmentOfNode?.(node);
    while (environment === undefined && environmentOfNode !== undefined && node !== "root") {
      node = node.includes("/") ? node.slice(0, node.lastIndexOf("/")) : "root";
      environment = environmentOfNode(node);
    }
    const registry = registryFrom(environment?.getPlan().parameterRegistry);
    const modelled = scenarios.get(`${scenario.uri}\0${scenario.scenario}`);
    // A definition on a node outside the feature's chain (global scoping) uses its owner's parameter types, as the run does: a
    // type of the same name on the feature's node is another type. `undefined` for a definition on the chain.
    const registryOfDefinition = (definition: StepId): ReturnType<typeof registryFrom> => {
      const owner = model.steps[definition]?.node ?? "root";
      const onChain = owner === "root" || scenario.node === owner || scenario.node.startsWith(`${owner}/`);
      const ownerEnvironment = onChain ? undefined : environmentOfNode?.(owner);
      return ownerEnvironment !== undefined ? registryFrom(ownerEnvironment.getPlan().parameterRegistry) : undefined;
    };

    for (const [position, step] of scenario.steps.entries()) {
      if (step.status !== "bound" || step.step === undefined) {
        continue;
      }
      const key = `${scenario.uri}\0${step.line}\0${step.example ?? ""}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      if (!registry) {
        unreachable += 1;
        continue;
      }
      let compile = compilers.get(registry);
      if (!compile) {
        compile = createExpressionCompiler(registry);
        compilers.set(registry, compile);
      }

      const authored = modelled?.steps?.[position];
      // An outline step is checked for every example row that runs, as the plan resolved it: the rows of the
      // Examples blocks the selection keeps. A step with more distinct texts than the model keeps is read whole.
      const rows = authored?.expansions && authored.expansions.length > 0
        ? authored.expansionsTruncated
          ? (allExpansions(loaded.parsedFeatures.get(scenario.uri), scenario.line, step.line, modelled?.keptBlocks) ?? rowsThatRun(authored, modelled?.keptBlocks).run)
          : rowsThatRun(authored, modelled?.keptBlocks).run
        : [];
      const texts = rows.length > 0 ? rows : [step.example ?? step.text];
      const ids = Array.from(new Set([step.step, ...(step.steps ?? [])]));
      for (const text of texts) {
        // The definition the plan bound this row to (`plan.bindings`): the plan's scoping rules decide, and bind only converts.
        // A step the plan could not record (an outline with more distinct texts than the model keeps, or a feature with no step
        // text) is matched here, by the most specific node.
        const recorded = plan.bindings?.[scenario.uri]?.[step.line];
        const bound = recorded === undefined || "unrecorded" in recorded ? undefined : "rows" in recorded ? (recorded.rows[text] ?? null) : recorded.step;
        const matching: StepId[] =
          bound !== undefined
            ? []
            : ids.filter((candidate) => {
                const spec = model.steps[candidate]?.expression;
                if (spec === undefined || !liveById.has(candidate)) {
                  return false;
                }
                // The expression is compiled with the types of the node that owns the definition, as the run does.
                const own = registryOfDefinition(candidate) ?? registry;
                let compileOwn = compilers.get(own);
                if (!compileOwn) {
                  compileOwn = createExpressionCompiler(own);
                  compilers.set(own, compileOwn);
                }
                return compileOwn(spec).matches(text);
              });
        const id =
          bound !== undefined
            ? (bound ?? undefined)
            : matching.reduce<StepId | undefined>(
                (best, candidate) =>
                  best === undefined || rankOf(model.steps[candidate]?.node ?? "root") > rankOf(model.steps[best]?.node ?? "root") ? candidate : best,
                undefined
              );
        const definition = id !== undefined ? liveById.get(id) : undefined;
        if (id === undefined || definition === undefined) {
          continue;
        }
        try {
          // An expression that does not compile is matched as plain text, and `resolve` has warned (AM2106): nothing to convert.
          const matcherRegistry = registryOfDefinition(id) ?? registry;
          let byDefinition = matchers.get(matcherRegistry);
          if (!byDefinition) {
            byDefinition = new Map();
            matchers.set(matcherRegistry, byDefinition);
          }
          let matcher = byDefinition.get(id);
          if (!matcher) {
            try {
              matcher = createStepArgumentMatcher<object>(patternOf(definition.expression, model.steps[id]?.expression), matcherRegistry);
            } catch {
              continue;
            }
            byDefinition.set(id, matcher);
          }
          resolvesInRun = false;
          await settle(matcher(text, world));
          if (resolvesInRun) {
            worldBound += 1;
            continue;
          }
          checked += 1;
        } catch (error) {
          if (needsWorld(error)) {
            worldBound += 1;
            continue;
          }
          const source = model.steps[id]?.source;
          failures.push({
            feature: scenario.uri,
            line: step.line,
            step: `${step.keyword} ${text}`.trim(),
            node: scenario.node,
            reason: reasonOf(error),
            definition: { ...(source?.file !== undefined ? { file: source.file } : {}), ...(source?.line !== undefined ? { line: source.line } : {}) },
          });
        }
      }
    }
  }
  return { failures, checked, needsWorld: worldBound, unreachable };
};

/**
 * The pattern bind converts with, as the run sees it. A suite-tree RegExp step (`groups: "strings"`, D-100 1.2) reaches the
 * run marked by `withStringGroups`, so its groups stay strings and no parameter type is consulted; the collector hands bind
 * the author's RegExp, so it is marked here too. Any other pattern is used as it is.
 */
function patternOf(expression: RunStep["expression"], spec: ExpressionSpec | undefined): RunStep["expression"] {
  return expression instanceof RegExp && spec?.kind === "regexp" && spec.groups === "strings" ? withStringGroups(expression) : expression;
}
