import type { ParameterTypeRegistry } from "@cucumber/cucumber-expressions";

import {
  AM2101,
  AM2102,
  AM2103,
  AM2104,
  AM2105,
  AM2106,
  AM2107,
  AM2109,
  AM2301,
  AM2302,
  AM2309,
  type ProjectDiagnostic,
} from "./diagnostics";
import { createExpressionCompiler, registryFrom, type CompiledExpression } from "./match";
import { rowsThatRun } from "./model";
import type { FeatureBindings, NodeId, NodeModel, ProjectModel, RecordedStep, ScenarioStep, StepDef, StepId } from "./model";

export type { FeatureBindings, RecordedStep } from "./model";

/** One steps environment of the live table, as far as the plan reads it. */
export type PlanLiveEnvironment = {
  getPlan(): {
    /** The parameter types the environment's expressions are compiled against. */
    readonly parameterRegistry?: unknown;
    readonly stepsById?: ReadonlyMap<string, unknown>;
  };
};

/**
 * The live table, as far as the plan reads it: the environments the loaded files exported and the
 * ids the collector derived. `LoadedProject.live` has this shape; the plan needs nothing else from it.
 */
export type PlanLive = {
  readonly environments: readonly {
    readonly environment: PlanLiveEnvironment;
    readonly kind: "root" | "group";
    readonly group?: string | undefined;
  }[];
  readonly allEnvironments: readonly PlanLiveEnvironment[];
  /** The model id of each live step object. */
  readonly idOf: ReadonlyMap<unknown, StepId>;
  /** The node each step id belongs to, from its file. */
  readonly nodeOf: ReadonlyMap<StepId, NodeId>;
  /**
   * The environment of one node, when each node has its own (a suite tree: a module's parameter types are
   * its own and its ancestors', not its group's). Consulted before the group rule above, and a definition is
   * compiled against its own node's environment, whichever feature uses it.
   */
  readonly environmentOf?: ((node: NodeId) => PlanLiveEnvironment | undefined) | undefined;
  /**
   * What a feature step's table and doc string get wrong against the definition `id` (a suite tree: its options declare
   * them). Each message starts with its code, as the step's own error does when it starts. The plan reports them for a
   * bound step (AM2301, AM2302, AM2309). Absent for a project written with the builder, whose steps declare none.
   */
  readonly stepDataProblems?:
    | ((id: StepId, presence: { readonly hasTable: boolean; readonly hasDocString: boolean }) => readonly { readonly code: string; readonly message: string }[])
    | undefined;
};

export type PlanOptions = {
  /**
   * The live table of the process that loaded the project. With it the plan compiles each
   * expression against its own runner's parameter types, so a custom `{drinkSize}` is exact, and
   * it can check that a step file's steps are registered on the environment its folder implies
   * (AM2105). Without it those two checks are skipped or approximate, and the plan says so.
   */
  readonly live?: PlanLive | undefined;
};

/**
 * What the plan found for a step:
 * - `bound`: exactly one definition wins (a more specific node's definition wins over a broader one's).
 * - `undefined`: no definition matches.
 * - `ambiguous`: two or more definitions on the same node match; a run would take the first.
 * - `out-of-scope`: a definition matches, but not one this feature's node can see.
 * - `unchecked`: the model has no step definitions, so nothing was matched.
 */
export type PlanStatus = "bound" | "undefined" | "ambiguous" | "out-of-scope" | "unchecked";

export type PlanStep = {
  /** The keyword as written, trimmed. */
  readonly keyword: string;
  readonly text: string;
  readonly line: number;
  readonly background?: true;
  readonly status: PlanStatus;
  /** `bound`: the definition that wins. */
  readonly step?: StepId;
  /** `bound`: every definition the rows of an outline bind to, when they differ. */
  readonly steps?: readonly StepId[];
  /** `bound`: broader definitions that also match and lose to `step`. */
  readonly shadows?: readonly StepId[];
  /** `ambiguous`: the tied definitions, in the order a run tries them. `out-of-scope`: the definitions that match but are not visible. */
  readonly candidates?: readonly StepId[];
  /** For an outline: the example text that gave this result, when it differs from `text`. */
  readonly example?: string;
};

export type PlanScenario = {
  /** The feature's uri, relative to the project root. */
  readonly uri: string;
  readonly scenario: string;
  readonly name: string;
  readonly line: number;
  /** The node the feature runs on. */
  readonly node: NodeId;
  readonly steps: readonly PlanStep[];
};

export type PlanUsage = {
  /** Selected scenarios that run the definition: bound to it, or ambiguous between it and another. */
  readonly uses: number;
  /** Selected scenarios whose step matches only this definition's node out of scope. */
  readonly blocked: number;
};

export type ProjectPlan = {
  readonly schema: "autometa.plan/v1";
  /** The model's `rev`: a plan is valid for the model it was made from. */
  readonly rev: string;
  /** False when the model had no step definitions, so no step could be matched. */
  readonly definitions: boolean;
  /** False when `-g`, `-m`, `--tags` or a path narrowed the project, so `scenarios` and `usage` cover the selection only. */
  readonly wholeProject: boolean;
  /** Every selected scenario, in the model's order. */
  readonly scenarios: readonly PlanScenario[];
  /** By definition id, for the selected scenarios; a definition no selected scenario refers to has no entry. */
  readonly usage: { readonly [id: StepId]: PlanUsage };
  /**
   * Definitions on the selected nodes that no scenario of the project refers to, selected or not, so a
   * narrowed selection does not make another group's step look unused. Empty when some scenario carries no step text.
   */
  readonly unused: readonly StepId[];
  /**
   * What every step of every feature binds to, by the feature's uri and then the step's line: the
   * recorded bindings a worker executes (phase 5). Covers every scenario of the project, selected or
   * not, because a worker builds a feature's whole plan before it filters scenarios. Present only when
   * the model has definitions and every scenario carries its step text; without it a worker matches
   * for itself.
   */
  readonly bindings?: { readonly [uri: string]: FeatureBindings };
  /** The plan's own findings (AM2101 to AM2107, AM2109); the model's stay in `model.diagnostics`. */
  readonly diagnostics: readonly ProjectDiagnostic[];
  /** What this plan could not know, in sentences. Empty when it checked everything it can. */
  readonly limits: readonly string[];
};

type Resolution =
  | { readonly status: "bound"; readonly step: StepId; readonly shadows: readonly StepId[] }
  | { readonly status: "ambiguous" | "out-of-scope"; readonly candidates: readonly StepId[] }
  | { readonly status: "undefined" };

const STATUS_ORDER: Readonly<Record<PlanStatus, number>> = {
  undefined: 0,
  "out-of-scope": 1,
  ambiguous: 2,
  bound: 3,
  unchecked: 4,
};

const where = (file: string | undefined, line: number | undefined): string =>
  file ? ` (${file}${line !== undefined ? `:${line}` : ""})` : "";

const expressionText = (step: StepDef): string =>
  step.expression.kind === "regexp" ? `/${step.expression.source}/${step.expression.flags}` : `"${step.expression.source}"`;

/** Where a step came from when a step pack brought it: the pack is not in the step's file or node, so say it. */
const fromPack = (step: StepDef): string => (step.pack !== undefined ? ` (from the step pack ${step.pack})` : "");

const describeStep = (step: StepDef): string =>
  `${step.keyword} ${expressionText(step)} on ${step.node === "root" ? "the root" : `"${step.node}"`}${where(step.source.file, step.source.line)}${fromPack(step)}`;

const nodeName = (id: NodeId): string => (id === "root" ? "the root" : `"${id}"`);

const byLocation = (a: ProjectDiagnostic, b: ProjectDiagnostic): number => {
  const fileA = a.uri ?? a.file ?? "";
  const fileB = b.uri ?? b.file ?? "";
  return fileA === fileB ? (a.line ?? 0) - (b.line ?? 0) : fileA < fileB ? -1 : 1;
};

/** The rank the scope rules give a definition's node: module over group over root, deeper modules first. */
const rankOf = (node: NodeModel | undefined): number => {
  if (!node || node.kind === "root") {
    return 0;
  }
  return node.kind === "group" ? 100 : 200 + node.id.split("/").length - 1;
};

/**
 * Whether a step as written can run a definition. An `And`, `But` or `*` step (`Step` here) tries every
 * definition; a `Given`, `When` or `Then` step only one registered with that same keyword. A
 * definition the model calls `Step` was registered with `And` or `But`, which a run never offers to a
 * `Given`, `When` or `Then` step (the test builder compares the keywords exactly).
 */
const keywordFits = (use: ScenarioStep["keyword"], definition: StepDef["keyword"]): boolean =>
  use === "Step" || use === definition;

/**
 * Binds every step of every selected scenario to a definition, or says why it cannot be, and checks
 * the definitions themselves. Pure: it reads the model and, when given, the live table, and runs no
 * user code. It is the first link of the resolver chain (project-model 4.5): the scoped matcher.
 *
 * - **Matching** follows a run: an `And`, `But` or `*` step matches a definition of any keyword, a
 *   `Given`, `When` or `Then` step one of that keyword (or a `Step` definition); a Cucumber expression
 *   that does not compile is compared as a plain string.
 * - **Scope.** Only the definitions a feature's node sees (`node.visible.steps`) are candidates.
 *   When several match, the most specific node's definition wins and the broader ones are recorded as
 *   `shadows`; two on the same node are ambiguous (AM2102), which a run resolves by taking the first
 *   registered (D-49). Under `stepScoping: global` every definition is visible, but one on the
 *   feature's own node or above it still wins over one elsewhere.
 * - **Outlines** are matched once per distinct example text, so a step like `Given a <size> coffee`
 *   is checked as `Given a large coffee`, `Given a small coffee`, and so on.
 * - **A model with no step definitions** (a static load) cannot be matched: the plan lists the steps
 *   as `unchecked` and says so in `limits`.
 */
export const planProject = (model: ProjectModel, options: PlanOptions = {}): ProjectPlan => {
  const live = options.live;
  const limits: string[] = [];
  const diagnostics: ProjectDiagnostic[] = [];
  const definitions = model.definitions === true;

  const nodes = new Map<NodeId, NodeModel>(model.nodes.map((node) => [node.id, node] as const));
  const chainOf = (id: NodeId): Set<NodeId> => {
    const chain = new Set<NodeId>();
    for (let current: NodeId | undefined = id; current !== undefined && !chain.has(current); ) {
      chain.add(current);
      current = nodes.get(current)?.parent;
    }
    return chain;
  };

  // The environment whose parameter types a definition on `node` was registered with.
  const environmentFor = (node: NodeId): PlanLiveEnvironment | undefined => {
    const own = live?.environmentOf?.(node);
    if (own !== undefined) {
      return own;
    }
    if (!live || live.allEnvironments.length === 0) {
      return undefined;
    }
    if (live.allEnvironments.length === 1) {
      return live.allEnvironments[0];
    }
    if (node === "root") {
      return (live.environments.find((entry) => entry.kind === "root") ?? live.environments[0])?.environment ?? live.allEnvironments[0];
    }
    const group = node.split("/")[0];
    return live.environments.find((entry) => entry.kind === "group" && entry.group === group)?.environment;
  };

  /**
   * The order in which the environment a feature on `node` runs in holds its definitions, from the live
   * table. `undefined` when there is no live table, or the environment lists no definition the table can
   * name, so a plan built from a partial table still has the folder stand-in to fall back on.
   */
  const orderCache = new Map<unknown, ReadonlyMap<StepId, number> | undefined>();
  const environmentOrder = (node: NodeId): ReadonlyMap<StepId, number> | undefined => {
    const environment = environmentFor(node);
    if (!live || !environment) {
      return undefined;
    }
    if (orderCache.has(environment)) {
      return orderCache.get(environment);
    }
    const order = new Map<StepId, number>();
    for (const object of environment.getPlan().stepsById?.values() ?? []) {
      const id = live.idOf.get(object);
      if (id !== undefined && !order.has(id)) {
        order.set(id, order.size);
      }
    }
    const result = order.size > 0 ? order : undefined;
    orderCache.set(environment, result);
    return result;
  };

  // `getPlan()` on a derived group environment rebuilds its inherited plan on every call, so the registry
  // is read once per environment for the whole plan, not once per candidate match.
  const registries = new Map<PlanLiveEnvironment | undefined, ParameterTypeRegistry | undefined>();
  const registryOf = (node: NodeId): ParameterTypeRegistry | undefined => {
    const environment = environmentFor(node);
    if (registries.has(environment)) {
      return registries.get(environment);
    }
    const registry = registryFrom(environment?.getPlan().parameterRegistry);
    registries.set(environment, registry);
    return registry;
  };

  const compilers = new Map<ParameterTypeRegistry | undefined, ReturnType<typeof createExpressionCompiler>>();
  const compiledBy = new Map<ParameterTypeRegistry | undefined, Map<StepId, CompiledExpression>>();
  const compileWith = (step: StepDef, registry: ParameterTypeRegistry | undefined): CompiledExpression => {
    let known = compiledBy.get(registry);
    if (!known) {
      known = new Map();
      compiledBy.set(registry, known);
    }
    const cached = known.get(step.id);
    if (cached) {
      return cached;
    }
    let compiler = compilers.get(registry);
    if (!compiler) {
      compiler = createExpressionCompiler(registry);
      compilers.set(registry, compiler);
    }
    const result = compiler(step.expression);
    known.set(step.id, result);
    return result;
  };
  /** The definition against the parameter types of the environment it was registered on. */
  const compile = (step: StepDef): CompiledExpression => compileWith(step, registryOf(step.node));
  /**
   * The definition as a feature on `featureNode` runs it: against that feature's own environment, whose
   * parameter types are independent of the environment that registered the definition (a group's are not
   * its parent's), so `{drinkSize}` in an inherited expression resolves where the group defines it. An
   * environment that exposes no registry falls back to the definition's own.
   */
  const compileFor = (step: StepDef, featureNode: NodeId): CompiledExpression =>
    // A live table with an environment per node (a suite tree) compiles a definition with its own node's types:
    // a node's parameter types are not shared with its siblings, even where scoping lets the feature see the step.
    live?.environmentOf ? compile(step) : compileWith(step, registryOf(featureNode) ?? registryOf(step.node));

  const allSteps = Object.values(model.steps);
  /** Registration order: `model.steps` is built in the order the definitions registered. */
  const position = new Map<StepId, number>(allSteps.map((step, index) => [step.id, index] as const));
  const visibleCache = new Map<NodeId, { readonly list: readonly StepDef[]; readonly ids: ReadonlySet<StepId> }>();
  const visibleFor = (id: NodeId): { readonly list: readonly StepDef[]; readonly ids: ReadonlySet<StepId> } => {
    let entry = visibleCache.get(id);
    if (!entry) {
      const list = (nodes.get(id)?.visible.steps ?? [])
        .map((stepId) => model.steps[stepId])
        .filter((step): step is StepDef => step !== undefined);
      entry = { list, ids: new Set(list.map((step) => step.id)) };
      visibleCache.set(id, entry);
    }
    return entry;
  };

  const resolutions = new Map<string, Resolution>();
  const resolveText = (node: NodeId, keyword: ScenarioStep["keyword"], text: string): Resolution => {
    const key = `${node}\u0000${keyword}\u0000${text}`;
    const cached = resolutions.get(key);
    if (cached) {
      return cached;
    }
    const visible = visibleFor(node);
    const matching = (step: StepDef): boolean => keywordFits(keyword, step.keyword) && compileFor(step, node).matches(text);
    // A definition the feature cannot see is judged by the registry it was registered with: the feature's
    // own environment does not run it, so its parameter types say nothing about whether it is defined.
    const hiddenMatching = (step: StepDef): boolean => keywordFits(keyword, step.keyword) && compile(step).matches(text);
    const found = visible.list.filter(matching);

    let result: Resolution;
    if (found.length === 0) {
      const hidden = allSteps.filter((step) => !visible.ids.has(step.id) && hiddenMatching(step));
      result = hidden.length > 0 ? { status: "out-of-scope", candidates: hidden.map((step) => step.id) } : { status: "undefined" };
    } else if (model.scoping === "global") {
      // Under `global` scoping nothing is ranked by specificity: a run offers the feature's own
      // environment's definitions in the order that environment holds them (its own before the ones it
      // inherits) and takes the first that matches. With a live table that order is read from the
      // environment itself. Without one, the top-level folder stands in for the environment and
      // registration order for the order inside it, which is how a project with a root and group
      // environments is laid out. A definition outside the environment is tried after its own.
      const held = environmentOrder(node);
      const environmentOf = (id: NodeId): unknown => environmentFor(id) ?? id.split("/")[0];
      const featureEnvironment = environmentOf(node);
      const rank = (step: StepDef): readonly [number, number] => {
        if (held) {
          const index = held.get(step.id);
          return index !== undefined ? [0, index] : [1, position.get(step.id) ?? 0];
        }
        return [environmentOf(step.node) === featureEnvironment ? 0 : 1, position.get(step.id) ?? 0];
      };
      const ordered = found
        .map((step) => ({ step, key: rank(step) }))
        .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1])
        .map((entry) => entry.step);
      const [winner] = ordered as [StepDef, ...StepDef[]];
      const tied = ordered.filter((step) => step.node === winner.node);
      result =
        tied.length > 1
          ? { status: "ambiguous", candidates: tied.map((step) => step.id) }
          : { status: "bound", step: winner.id, shadows: ordered.slice(1).map((step) => step.id) };
    } else {
      // Scoped: a definition on the feature's own node or above it wins over one that is only visible.
      const chain = chainOf(node);
      const near = found.filter((step) => chain.has(step.node));
      const pool = (near.length > 0 ? near : found)
        .map((step, position) => ({ step, position, rank: rankOf(nodes.get(step.node)) }))
        .sort((a, b) => b.rank - a.rank || a.position - b.position);
      const best = (pool[0] as (typeof pool)[number]).rank;
      const tied = pool.filter((entry) => entry.rank === best);
      result =
        tied.length > 1
          ? { status: "ambiguous", candidates: tied.map((entry) => entry.step.id) }
          : {
              status: "bound",
              step: (pool[0] as (typeof pool)[number]).step.id,
              shadows: pool.slice(1).map((entry) => entry.step.id),
            };
    }
    resolutions.set(key, result);
    return result;
  };

  /** What a worker runs for each distinct text of a step: the winner, the first of a tie, or none. */
  const recordedStep = (results: readonly { readonly text: string; readonly resolution: Resolution }[]): RecordedStep => {
    const idOf = (resolution: Resolution): StepId | null =>
      resolution.status === "bound"
        ? resolution.step
        : resolution.status === "ambiguous"
          ? (resolution.candidates[0] as StepId)
          : null;
    const ids = results.map((entry) => idOf(entry.resolution));
    const [first] = ids;
    if (results.length === 1 || ids.every((id) => id === first)) {
      return { step: first ?? null };
    }
    return { rows: Object.fromEntries(results.map((entry, position) => [entry.text, ids[position] ?? null])) };
  };

  // What one step of a scenario on `node` binds to, and every definition any of its example rows refers
  // to. The displayed status is the worst result of the rows, but usage is the union of all of them: an
  // outline whose `small` row binds and whose `large` row is undefined still runs the `small` definition.
  //
  // `kept` is the scenario's kept Examples blocks (`keptBlocks`). A scenario the selection runs resolves, reports
  // and records only the rows of those blocks. What the project's definitions are referred to by still counts
  // every row (`referenced`), so a definition only an excluded `@wip` row uses is not reported unused.
  const bindUse = (
    node: NodeId,
    use: ScenarioStep,
    kept?: readonly number[]
  ): {
    readonly step: PlanStep;
    readonly uses: readonly StepId[];
    readonly blocked: readonly StepId[];
    readonly referenced: readonly StepId[];
    readonly binding?: RecordedStep;
  } => {
    const base = {
      keyword: use.written,
      text: use.text,
      line: use.line,
      ...(use.background ? { background: true as const } : {}),
    };
    if (!definitions) {
      return { step: { ...base, status: "unchecked" }, uses: [], blocked: [], referenced: [] };
    }

    const { run, skipped } = rowsThatRun(use, kept);
    const results = run.map((text) => ({ text, resolution: resolveText(node, use.keyword, text) }));
    // Every row of the step, run or not, for what the project refers to.
    const referenced = new Set<StepId>();
    for (const text of skipped) {
      const resolution = resolveText(node, use.keyword, text);
      if (resolution.status === "bound") {
        referenced.add(resolution.step);
      } else if (resolution.status === "ambiguous" || resolution.status === "out-of-scope") {
        resolution.candidates.forEach((id) => referenced.add(id));
      }
    }
    const uses = new Set<StepId>();
    const blocked = new Set<StepId>();
    for (const { resolution } of results) {
      if (resolution.status === "bound") {
        uses.add(resolution.step);
      } else if (resolution.status === "ambiguous") {
        resolution.candidates.forEach((id) => uses.add(id));
      } else if (resolution.status === "out-of-scope") {
        resolution.candidates.forEach((id) => blocked.add(id));
      }
    }
    [...uses, ...blocked].forEach((id) => referenced.add(id));
    // A sample of an outline's rows cannot stand for all of them: nothing is recorded, and a worker matches.
    // The rows the selection excludes are named, so a worker that registers them knows they are not stale.
    const recorded = recordedStep(results);
    const refs = {
      uses: Array.from(uses),
      blocked: Array.from(blocked),
      referenced: Array.from(referenced),
      binding: use.expansionsTruncated
        ? ({ unrecorded: true } as const)
        : skipped.length > 0 && "rows" in recorded
          ? { rows: recorded.rows, skipped }
          : recorded,
    };
    if (results.length === 0) {
      // Only a sample of the rows was kept and none of it is in a block this run keeps: nothing can be said.
      return { step: { ...base, status: "unchecked" }, ...refs, binding: { unrecorded: true } };
    }

    const failing = results
      .filter((entry) => entry.resolution.status !== "bound")
      .sort((a, b) => STATUS_ORDER[a.resolution.status] - STATUS_ORDER[b.resolution.status])[0];

    if (failing) {
      const resolution = failing.resolution as Exclude<Resolution, { status: "bound" }>;
      return {
        step: {
          ...base,
          status: resolution.status,
          ...("candidates" in resolution ? { candidates: resolution.candidates } : {}),
          ...(failing.text !== use.text ? { example: failing.text } : {}),
        },
        ...refs,
      };
    }
    const bound = results.map((entry) => entry.resolution as Extract<Resolution, { status: "bound" }>);
    const ids = Array.from(new Set(bound.map((entry) => entry.step)));
    const shadows = Array.from(new Set(bound.flatMap((entry) => entry.shadows)));
    return {
      step: {
        ...base,
        status: "bound",
        step: ids[0] as StepId,
        ...(ids.length > 1 ? { steps: ids } : {}),
        ...(shadows.length > 0 ? { shadows } : {}),
      },
      ...refs,
    };
  };

  // --- Bind every step of every selected scenario.
  const scenarios: PlanScenario[] = [];
  const usage = new Map<StepId, { uses: number; blocked: number }>();
  const count = (id: StepId, field: "uses" | "blocked"): void => {
    const entry = usage.get(id) ?? { uses: 0, blocked: 0 };
    entry[field] += 1;
    usage.set(id, entry);
  };
  const reported = new Set<string>();
  const reportedData = new Set<string>();
  let missingText = false;

  // Definitions that any scenario of the project refers to, selected or not: "unused" is about the project.
  const referenced = new Set<StepId>();
  // The recorded bindings: every step line of every feature, whatever the selection.
  const bindings: { [uri: string]: { [line: number]: RecordedStep } } = {};
  const record = (uri: string, line: number, binding: RecordedStep | undefined): void => {
    if (binding) {
      (bindings[uri] ??= {})[line] ??= binding;
    }
  };

  for (const feature of model.features) {
    if (definitions) {
      bindings[feature.uri] ??= {};
    }
    for (const scenario of feature.scenarios) {
      if (scenario.steps === undefined) {
        missingText = true;
      }
      if (!feature.selected || !scenario.selected) {
        if (definitions) {
          for (const use of scenario.steps ?? []) {
            const bound = bindUse(feature.node, use);
            bound.referenced.forEach((id) => referenced.add(id));
            record(feature.uri, use.line, bound.binding);
          }
        }
        continue;
      }
      // Usage counts the scenarios that run a definition, once each, however many of its steps and
      // example rows refer to it; a Background step counts in every scenario it precedes.
      const scenarioUses = new Set<StepId>();
      const scenarioBlocked = new Set<StepId>();
      const steps: PlanStep[] = (scenario.steps ?? []).map((use) => {
        const bound = bindUse(feature.node, use, scenario.keptBlocks);
        const { step } = bound;
        record(feature.uri, use.line, bound.binding);
        bound.referenced.forEach((id) => referenced.add(id));
        bound.uses.forEach((id) => scenarioUses.add(id));
        bound.blocked.forEach((id) => scenarioBlocked.add(id));

        // One finding per step in the file, however many scenarios a Background step runs in.
        if (step.status === "undefined" || step.status === "ambiguous" || step.status === "out-of-scope") {
          const key = `${feature.uri}:${use.line}`;
          if (!reported.has(key)) {
            reported.add(key);
            diagnostics.push(stepFinding(model, feature.uri, feature.node, use, step));
          }
        }
        if (step.status === "bound" && live?.stepDataProblems !== undefined) {
          diagnostics.push(...stepDataFindings(model, live.stepDataProblems, feature, use, step, reportedData));
        }
        return step;
      });
      scenarioUses.forEach((id) => count(id, "uses"));
      scenarioBlocked.forEach((id) => count(id, "blocked"));
      scenarios.push({
        uri: feature.uri,
        scenario: scenario.id,
        name: scenario.name,
        line: scenario.line,
        node: feature.node,
        steps,
      });
    }
  }

  // --- Checks on the definitions themselves.
  if (definitions) {
    const byKey = new Map<string, StepDef[]>();
    for (const step of allSteps) {
      const expression = step.expression;
      const key = [step.node, step.keyword, expression.kind, expression.source, expression.kind === "regexp" ? expression.flags : ""].join("\u0000");
      byKey.set(key, [...(byKey.get(key) ?? []), step]);
      const result = compile(step);
      if (result.problem !== undefined) {
        diagnostics.push({
          code: AM2106,
          severity: "warning",
          message:
            `The Cucumber expression ${expressionText(step)} does not compile (${result.problem}), ` +
            `so a run compares it as plain text: only a step that reads exactly "${expression.source}" matches it.`,
          node: step.node,
          ...(step.source.file ? { file: step.source.file } : {}),
          ...(step.source.line !== undefined ? { line: step.source.line } : {}),
          candidates: [step.id],
        });
      }
    }
    for (const twins of byKey.values()) {
      const [first] = twins as [StepDef, ...StepDef[]];
      if (twins.length > 1) {
        diagnostics.push({
          code: AM2107,
          severity: "warning",
          message:
            `${first.keyword} ${expressionText(first)} is defined ${twins.length} times on ${nodeName(first.node)}: ` +
            `${twins.map((step) => `${step.source.file ?? "an unknown file"}${step.source.line !== undefined ? `:${step.source.line}` : ""}${fromPack(step)}`).join(", ")}. ` +
            `A step that matches is ambiguous, and a run takes the first.`,
          node: first.node,
          ...(first.source.file ? { file: first.source.file } : {}),
          ...(first.source.line !== undefined ? { line: first.source.line } : {}),
          candidates: twins.map((step) => step.id),
        });
      }
    }
    diagnostics.push(...registrationFindings(model, live, nodes));
  } else {
    limits.push(
      "The model was loaded without step definitions, so no step could be matched: every step is unchecked and no definition can be reported unused. Load the project with definitions to plan it."
    );
  }

  if (definitions && missingText) {
    limits.push(
      "Some scenarios carry no step text (the project was loaded without feature files, or the manifest predates them), so their steps were not checked and no definition is reported unused."
    );
  }
  if (definitions && !live) {
    const approximate = allSteps.filter((step) => compile(step).approximate);
    if (approximate.length > 0) {
      limits.push(
        `No live table was given, so ${approximate.length} expression${approximate.length === 1 ? " uses" : "s use"} a parameter type this plan does not know (${approximate.map((step) => expressionText(step)).join(", ")}). ` +
          "Such a definition is matched approximately: it can match more than a run would, never less."
      );
    }
    limits.push(
      "No live table was given, so a misspelt parameter type cannot be told from one your runner defines (AM2106), and a step file registered on the wrong environment is not reported (AM2105)."
    );
  }

  // --- Unused definitions: on a selected node, and referred to by no scenario of the project.
  const wholeProject =
    model.selection.groups.length === 0 &&
    model.selection.modules.length === 0 &&
    model.selection.paths.length === 0 &&
    model.selection.tags === undefined;
  const unused: StepId[] = [];
  if (definitions && scenarios.length > 0 && !missingText) {
    const selectedNodes = new Set(model.nodes.filter((node) => node.selected).map((node) => node.id));
    for (const step of allSteps) {
      // A pack ships its whole vocabulary and a project uses part of it, so its steps are never reported unused.
      if (selectedNodes.has(step.node) && !referenced.has(step.id) && step.pack === undefined) {
        unused.push(step.id);
        diagnostics.push({
          code: AM2109,
          severity: "info",
          message: `${describeStep(step)} is not used by any scenario.`,
          node: step.node,
          ...(step.source.file ? { file: step.source.file } : {}),
          ...(step.source.line !== undefined ? { line: step.source.line } : {}),
          candidates: [step.id],
        });
      }
    }
  }

  const stepFindings = diagnostics.filter((entry) => entry.uri !== undefined).sort(byLocation);
  const definitionFindings = diagnostics.filter((entry) => entry.uri === undefined).sort(byLocation);

  return {
    schema: "autometa.plan/v1",
    rev: model.rev,
    definitions,
    wholeProject,
    scenarios,
    usage: Object.fromEntries(usage),
    unused,
    ...(definitions && !missingText ? { bindings } : {}),
    diagnostics: [...stepFindings, ...definitionFindings],
    limits,
  };
};

/** The message of a step-data problem without the code it starts with: the finding carries the code itself. */
const withoutCode = (message: string, code: string): string => (message.startsWith(`${code}: `) ? message.slice(code.length + 2) : message);

const DATA_CODES: Readonly<Record<string, ProjectDiagnostic["code"]>> = { AM2301, AM2302, AM2309 };

/**
 * AM2301, AM2302, AM2309 for one bound step: the table or doc string the feature step has (or lacks) against what the
 * definition it binds to declares, found by the suite tree from the definition's options, as the step's start would fail
 * it. An outline step is checked against every definition its rows bind to. One finding per step line and definition
 * and code, however many scenarios a Background step runs in.
 */
const stepDataFindings = (
  model: ProjectModel,
  problemsOf: NonNullable<PlanLive["stepDataProblems"]>,
  feature: { readonly uri: string; readonly node: NodeId },
  use: ScenarioStep,
  step: PlanStep,
  reportedData: Set<string>
): ProjectDiagnostic[] => {
  const found: ProjectDiagnostic[] = [];
  const presence = { hasTable: use.table === true, hasDocString: use.docString === true };
  const ids = Array.from(new Set([step.step, ...(step.steps ?? [])].filter((id): id is StepId => id !== undefined)));
  for (const id of ids) {
    const definition = model.steps[id];
    for (const problem of problemsOf(id, presence)) {
      const code = DATA_CODES[problem.code];
      const key = `${feature.uri}:${use.line}:${id}:${problem.code}`;
      if (code === undefined || reportedData.has(key)) {
        continue;
      }
      reportedData.add(key);
      const written = `${use.written} ${use.text}`;
      found.push({
        code,
        severity: "error",
        message:
          `${withoutCode(problem.message, problem.code)} ` +
          `Feature step: ${feature.uri}:${use.line}. Definition: ${definition ? describeStep(definition) : "not recorded by the plan"}.`,
        uri: feature.uri,
        line: use.line,
        step: written,
        node: feature.node,
        candidates: [id],
      });
    }
  }
  return found;
};

/** The finding for one undefined, ambiguous or out-of-scope step. */
const stepFinding = (
  model: ProjectModel,
  uri: string,
  node: NodeId,
  use: ScenarioStep,
  step: PlanStep
): ProjectDiagnostic => {
  const written = `${use.written} ${step.example ?? use.text}`;
  const location = { uri, line: use.line, step: written, node } as const;
  const describe = (ids: readonly StepId[]): string =>
    ids
      .map((id) => model.steps[id])
      .filter((entry): entry is StepDef => entry !== undefined)
      .map((entry) => `  - ${describeStep(entry)}`)
      .join("\n");
  const candidates = step.candidates ?? [];

  if (step.status === "undefined") {
    return {
      code: AM2101,
      severity: "error",
      message: `No step definition matches "${written}" (${uri}:${use.line}), which runs on ${nodeName(node)}.`,
      ...location,
    };
  }
  if (step.status === "ambiguous") {
    return {
      code: AM2102,
      severity: "error",
      message:
        `"${written}" (${uri}:${use.line}) matches ${candidates.length} definitions on the same node, and a run takes the first:\n` +
        describe(candidates),
      ...location,
      candidates,
    };
  }

  // Out of scope: a sibling module under the same parent (a group or a module) is the case the move-step fix is for (AM2104).
  const parent = model.nodes.find((entry) => entry.id === node)?.parent;
  const sibling =
    parent !== undefined &&
    model.nodes.find((entry) => entry.id === node)?.kind === "module" &&
    candidates.every((id) => {
      const owner = model.nodes.find((entry) => entry.id === model.steps[id]?.node);
      return owner?.kind === "module" && owner.parent === parent;
    });
  return {
    code: sibling ? AM2104 : AM2103,
    severity: "error",
    message:
      `"${written}" (${uri}:${use.line}) is defined, but not where a feature on ${nodeName(node)} can see it:\n` +
      `${describe(candidates)}\n` +
      (sibling
        ? "Move the definition up to the shared parent or the root, or export it from there."
        : "Move the definition up to a node this feature's node is under, or put the feature under the node that defines it."),
    ...location,
    candidates,
  };
};

/**
 * AM2105: a step file whose folder implies one node, but whose steps are registered on another
 * node's environment. Needs the live table, and only matters under `stepScoping: scoped`, where the environment
 * decides which steps a worker loads.
 */
const registrationFindings = (
  model: ProjectModel,
  live: PlanLive | undefined,
  nodes: ReadonlyMap<NodeId, NodeModel>
): ProjectDiagnostic[] => {
  // A single environment is judged like any other (D-53 item 4): under scoped loading the node picks
  // the environment, so a group's step file registered on the root's only environment is not found by
  // that group's features.
  if (!live || model.scoping !== "scoped" || nodes.size < 2) {
    return [];
  }
  const found: ProjectDiagnostic[] = [];
  const seen = new Set<string>();
  for (const entry of live.environments) {
    const registeredOn = entry.kind === "root" ? "root" : (entry.group ?? "root");
    for (const object of entry.environment.getPlan().stepsById?.values() ?? []) {
      const id = live.idOf.get(object);
      const definition = id !== undefined ? model.steps[id] : undefined;
      const folderNode = id !== undefined ? live.nodeOf.get(id) : undefined;
      if (!definition || folderNode === undefined || folderNode === "root") {
        continue;
      }
      const folderGroup = folderNode.split("/")[0];
      if (registeredOn !== "root" && folderGroup === registeredOn) {
        continue;
      }
      const key = `${definition.id}|${registeredOn}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      found.push({
        code: AM2105,
        severity: "warning",
        message:
          `${describeStep(definition)} sits in the folder of ${nodeName(folderNode)}, but it is registered on the steps environment for ${nodeName(registeredOn)}. ` +
          `Features on ${nodeName(folderNode)} run in that group's own environment and do not find it.`,
        node: folderNode,
        ...(definition.source.file ? { file: definition.source.file } : {}),
        ...(definition.source.line !== undefined ? { line: definition.source.line } : {}),
        candidates: [definition.id],
      });
    }
  }
  return found;
};
