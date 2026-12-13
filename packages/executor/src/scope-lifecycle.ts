import type {
  HookDefinition,
  HookType,
  ParameterRegistryLike,
  ScopeExecutionAdapter,
  ScopeKind,
  ScopeNode,
  StepDefinition,
} from "@autometa/scopes";
import type { HookDescriptor, HookKind, ScenarioEventStatus } from "@autometa/events";
import type { SimpleStep } from "@autometa/gherkin";
import type { SimplePickle } from "@autometa/gherkin";
import type { ScenarioExecution } from "@autometa/test-builder";

import { collectScenarioHooks, type HookCollection, type ResolvedHook } from "./hooks";
import type { ExecutorRuntime } from "./types";
import { attemptEmitter, isAttemptEnded } from "./attempt-guard";
import { createAttachmentScope } from "./attachments";
import { findPickleStep } from "./events";
import { hookMatchesTags } from "./hook-tags";
import { isScenarioPendingError } from "./pending";
import { endSignalOf } from "./scenario-end";
import { scenarioExampleOf, type ScenarioExampleInfo } from "./scenario-example";
import { timeoutToMilliseconds, withTimeout } from "./timeouts";
import { createThrownRelay, runWithThrownRelay } from "./thrown-relay";
import { recordedThrownValue, thrownValueOf } from "./thrown-value";
const PERSISTENT_SCOPE_KINDS: ReadonlySet<ScopeKind> = new Set([
  "feature",
  "rule",
  "scenarioOutline",
]);

const BEFORE_HOOK_TYPES: Record<ScopeKind, HookType | undefined> = {
  root: undefined,
  feature: "beforeFeature",
  rule: "beforeRule",
  scenario: "beforeScenario",
  scenarioOutline: "beforeScenarioOutline",
};

const AFTER_HOOK_TYPES: Record<ScopeKind, HookType | undefined> = {
  root: undefined,
  feature: "afterFeature",
  rule: "afterRule",
  scenario: "afterScenario",
  scenarioOutline: "afterScenarioOutline",
};

const describeHook = (hook: Pick<HookDefinition<unknown>, "type" | "description">, source: string | undefined): string => {
  const name = hook.description ? `${hook.type} "${hook.description}"` : hook.type;
  return source ? `${name} (${source})` : name;
};

const isTeardownHook = (type: HookType): boolean => type.startsWith("after");

interface ScopeState<World> {
  readonly scope: ScopeNode<World>;
  readonly world: World;
  readonly dispose: () => Promise<void>;
  beforeExecuted: boolean;
  afterExecuted: boolean;
  /**
   * Set when the scope's Before hooks failed. The world exists (it was made for the hooks to set up), but what the hooks
   * were to prepare is not there, so no scenario beneath the scope runs: each fails with this error, once, however many
   * scenarios ask. The hooks are not run again.
   */
  beforeFailure?: ScopeFailure;
}

/** What a scope's Before hooks threw, and what they actually threw when the error is a masked copy of it. */
interface ScopeFailure {
  readonly error: unknown;
  readonly thrown?: { readonly value: unknown };
}

export type StepStatus = "passed" | "failed" | "skipped";

export interface HookLifecycleTargetScopeMetadata {
  readonly id: string;
  readonly kind: ScopeKind;
  readonly name?: string;
  /**
   * A rule scope only: the tags its hooks' `tags` option is matched against, the rule's own and those of the scopes
   * above it (its feature's).
   */
  readonly tags?: readonly string[];
}

type ScenarioLifecycleType = ScenarioExecution<unknown>["type"];

/**
 * How a scenario stands when its After hooks run: what its Before hooks and steps did. The same seven as an event's
 * `ScenarioEventStatus`: a scenario that a step ended with no verdict (`endScenario`) stands as `"inconclusive"`,
 * `"judge-error"` or `"budget-exceeded"`, not as `"failed"`.
 */
export type ScenarioHookOutcomeStatus = ScenarioEventStatus;

export interface ScenarioHookOutcome {
  readonly status: ScenarioHookOutcomeStatus;
  /** What was thrown, as it was thrown (not normalised, not redacted). Only a scenario that failed, or ended with no verdict, has one. */
  readonly error?: unknown;
}

export interface HookLifecycleScenarioMetadata {
  readonly id: string;
  readonly name: string;
  readonly type: ScenarioLifecycleType;
  readonly tags: readonly string[];
  readonly qualifiedName: string;
  /** The Examples row of an outline scenario: its 0-based index in its table and its cells by header. */
  readonly example?: ScenarioExampleInfo;
  /** After hooks only: the outcome of the Before hooks and steps, fixed before the first After hook runs. */
  readonly status?: ScenarioHookOutcomeStatus;
  /** After hooks only: what a failed scenario threw, as thrown. */
  readonly error?: unknown;
}

export interface HookLifecycleStepMetadata {
  readonly index: number;
  /** As written in the feature file, with the space the parser keeps after it (`"Given "`). */
  readonly keyword?: string;
  readonly text?: string;
  /** 1-based line in the feature file; for an outline row, the step's line in the outline. */
  readonly line?: number;
  /** After-step hooks only. A step that called `skip` is `"skipped"`. */
  readonly status?: StepStatus;
  /** After-step hooks only: what a failed step threw, as thrown (before it is wrapped for the report). */
  readonly error?: unknown;
}

export interface HookLifecycleMetadata {
  readonly targetScope: HookLifecycleTargetScopeMetadata;
  readonly scenario?: HookLifecycleScenarioMetadata;
  readonly step?: HookLifecycleStepMetadata;
  readonly hook?: unknown;
  readonly [key: string]: unknown;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export interface StepHookDetails<World> {
  readonly index: number;
  readonly definition?: StepDefinition<World>;
  readonly gherkin?: SimpleStep;
  readonly status?: StepStatus;
  /** What the step threw, when `status` is `"failed"`. */
  readonly error?: unknown;
}

export interface StepHookInvocationOptions<World> {
  readonly direction?: HookDirection;
  readonly step?: StepHookDetails<World>;
  readonly metadata?: Record<string, unknown>;
}

export type HookInvoker<World> = (
  hooks: readonly ResolvedHook<World>[],
  options: StepHookInvocationOptions<World>
) => Promise<void>;

export interface HookLogPathSegment {
  readonly id: string;
  readonly kind: ScopeKind | "step";
  readonly name: string;
  readonly keyword?: string;
}

export interface HookLogStepDetails {
  readonly index: number;
  readonly keyword?: string;
  readonly text?: string;
  readonly status?: StepStatus;
}

export interface HookLogScenarioDetails {
  readonly id: string;
  readonly name: string;
  readonly fullName: string;
  readonly keyword?: string;
  readonly language?: string;
}

export type HookLogPhase = "before" | "after";

export interface HookLogEvent {
  readonly message: string;
  readonly hookId: string;
  readonly hookType: HookType;
  readonly hookDescription?: string;
  readonly phase: HookLogPhase;
  readonly path: readonly HookLogPathSegment[];
  readonly scenario?: HookLogScenarioDetails;
  readonly step?: HookLogStepDetails;
  readonly targetKeyword?: string;
  readonly language?: string;
}

export type HookLogListener = (event: HookLogEvent) => void;

export interface ScopeLifecycleOptions {
  readonly hookLogger?: HookLogListener;
  readonly featureLanguage?: string;
  readonly scopeKeywords?: ReadonlyMap<string, string>;
  /**
   * When true no persistent scope worlds or hooks are materialised (see `dryRun` on
   * `registerFeaturePlan`).
   */
  readonly dryRun?: boolean;
  /**
   * Tags declared on a scope (Gherkin tags merged with scope metadata tags),
   * keyed by scope id. Used to evaluate tag filters on feature, rule and
   * outline hooks. Tags are inherited down the scope chain.
   */
  readonly scopeTags?: ReadonlyMap<string, readonly string[]>;
}

export interface ScenarioEventContext {
  readonly pickle: SimplePickle;
}

export interface ScenarioRunContext<World> {
  readonly world: World;
  readonly parameterRegistry: ParameterRegistryLike | undefined;
  readonly beforeStepHooks: readonly ResolvedHook<World>[];
  readonly afterStepHooks: readonly ResolvedHook<World>[];
  readonly events?: ScenarioEventContext;
  /** When true, each step's console output is wrapped in `console.group`. */
  readonly groupStepLogging?: boolean;
  invokeHooks: HookInvoker<World>;
}

interface HookInvocationParams<World> {
  readonly world: World;
  readonly scope: ScopeNode<World>;
  readonly scenario?: ScenarioExecution<World>;
  readonly step?: StepHookDetails<World>;
  readonly direction?: HookDirection;
  readonly metadata?: Record<string, unknown>;
  readonly events?: ScenarioEventContext;
  /** Set for the After hooks of a scenario. */
  readonly outcome?: ScenarioHookOutcome;
  /**
   * Told what a hook that fails the invocation actually threw, which is not the error the invocation throws when the host
   * made that one safe to report (a masked copy).
   */
  readonly onThrown?: (thrown: unknown) => void;
}

type HookDirection = "asc" | "desc";

/** The outcome the After hooks of a scenario see: a failure the lifecycle caught, else what the runner marked. */
function scenarioHookOutcomeOf<World>(
  execution: ScenarioExecution<World>,
  failure: { readonly error: unknown; readonly thrown?: { readonly value: unknown } } | undefined
): ScenarioHookOutcome {
  if (failure !== undefined) {
    // A Before hook that called `skip` ends the scenario as pending, not as a failure.
    if (isScenarioPendingError(failure.error)) {
      return { status: "pending" };
    }
    const thrown = failure.thrown !== undefined ? failure.thrown.value : thrownValueOf(failure.error);
    // A step or a hook that ended the scenario with no verdict: the After hooks are told which, not "failed".
    const ended = endSignalOf(failure.error);
    return { status: ended !== undefined ? ended.status : "failed", error: thrown };
  }
  const { result } = execution;
  switch (result.status) {
    case "passed":
      return { status: "passed" };
    case "failed":
    case "inconclusive":
    case "judge-error":
    case "budget-exceeded":
      return { status: result.status, error: thrownValueOf(result.error) };
    case "skipped":
      return { status: "skipped" };
    default:
      return { status: "pending" };
  }
}

export function formatSourceRef(source: { file?: string; line?: number; column?: number } | undefined): string | undefined {
  if (!source?.file) {
    return undefined;
  }
  const line = source.line ? `:${source.line}` : "";
  const column = source.column ? `:${source.column}` : "";
  return `${source.file}${line}${column}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export class ScopeLifecycle<World> {
  private readonly states = new Map<string, ScopeState<World>>();
  private readonly depthMap = new Map<string, number>();
  private readonly root: ScopeNode<World>;
  private readonly hookLogger?: HookLogListener;
  private readonly featureLanguage: string | undefined;
  private readonly scopeKeywords: ReadonlyMap<string, string>;
  readonly dryRun: boolean;
  private readonly scopeTags: ReadonlyMap<string, readonly string[]>;

  constructor(
    private readonly adapter: ScopeExecutionAdapter<World>,
    options: ScopeLifecycleOptions = {}
  ) {
    this.root = adapter.plan.root;
    this.buildDepthMap(this.root, 0);
    if (options.hookLogger) {
      this.hookLogger = options.hookLogger;
    }
    this.featureLanguage = options.featureLanguage;
    this.scopeKeywords = options.scopeKeywords ?? new Map<string, string>();
    this.dryRun = options.dryRun ?? false;
    this.scopeTags = options.scopeTags ?? new Map<string, readonly string[]>();
  }

  configurePersistentScope(scope: ScopeNode<World>, runtime: ExecutorRuntime): void {
    if (this.dryRun || !this.isPersistentScope(scope)) {
      return;
    }

    // Avoid creating feature/rule/outline worlds unless they are actually needed.
    // This preserves the common "one world per scenario" model and prevents
    // surprising extra world instantiations when no hooks exist for the scope.
    if (!this.shouldMaterializePersistentScope(scope)) {
      return;
    }

    runtime.beforeAll(async () => {
      await this.ensureState(scope);
    });

    runtime.afterAll(async () => {
      await this.teardownState(scope);
    });
  }

  collectScenarioHooks(execution: ScenarioExecution<World>): HookCollection<World> {
    return collectScenarioHooks(this.adapter, execution);
  }

  async runScenario(
    execution: ScenarioExecution<World>,
    hooks: HookCollection<World>,
    runner: (world: World, context: ScenarioRunContext<World>) => Promise<void>,
    options: {
      readonly events?: ScenarioEventContext;
      readonly groupStepLogging?: boolean;
    } = {}
  ): Promise<void> {
    const parent = await this.resolveParentWorldForScenario(execution);
    const world = await this.adapter.createWorld(execution.scope, parent.world);
    const disposeWorld = createWorldDisposer(world);
    // What a step hook (BeforeStep, AfterStep) or a Before hook that failed the scenario actually threw: the hooks know it,
    // and the error that comes out of them is the one the host made safe to report.
    let hookThrown: { readonly value: unknown } | undefined;
    const noteThrown = (thrown: unknown): void => {
      hookThrown = { value: thrown };
    };
    const invokeHooks = this.createHookInvoker(execution, world, options.events, noteThrown);

    const scenarioContext: ScenarioRunContext<World> = {
      world,
      parameterRegistry: this.adapter.getParameterRegistry(),
      beforeStepHooks: hooks.beforeStep,
      afterStepHooks: hooks.afterStep,
      ...(options.events ? { events: options.events } : {}),
      ...(options.groupStepLogging ? { groupStepLogging: true } : {}),
      invokeHooks,
    };

    const errors: unknown[] = [];
    let failure: { readonly error: unknown; readonly thrown?: { readonly value: unknown } } | undefined;
    try {
      // The Before hooks of a scope above this scenario failed: it fails with their error, as it would for a Before
      // hook of its own, and nothing it would have run does.
      if (parent.failure) {
        if (parent.failure.thrown) {
          noteThrown(parent.failure.thrown.value);
        }
        // Marked, so the scenario is reported as failed: it is still unrun otherwise, and the host and the Messages
        // stream read the status from here.
        execution.markFailed(parent.failure.error);
        throw parent.failure.error;
      }
      await this.invokeHooks(hooks.beforeScenario, {
        onThrown: noteThrown,
        world,
        scope: execution.scope,
        scenario: execution,
        ...(options.events ? { events: options.events } : {}),
        direction: "asc",
      });

      await runner(world, scenarioContext);
    } catch (error) {
      errors.push(error);
      // A step's own failure carries what it threw with it; a hook's is what the hook told us.
      const thrown = recordedThrownValue(error) ?? hookThrown;
      failure = { error, ...(thrown !== undefined ? { thrown } : {}) };
    } finally {
      // Read once, before the first After hook: a later After hook sees what an earlier one saw, even when that one threw.
      const outcome = scenarioHookOutcomeOf(execution, failure);
      try {
        await this.invokeHooks(hooks.afterScenario, {
          world,
          scope: execution.scope,
          scenario: execution,
          ...(options.events ? { events: options.events } : {}),
          direction: "desc",
          metadata: { result: execution.result },
          outcome,
        });
      } catch (error) {
        errors.push(error);
      }

      try {
        await disposeWorld();
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length === 1) {
      throw toError(errors[0], "Scenario execution failed");
    }

    if (errors.length > 1) {
      throw combineErrors(errors, "Multiple errors occurred during scenario execution");
    }
  }

  private async ensureState(scope: ScopeNode<World>): Promise<ScopeState<World>> {
    let state = this.states.get(scope.id);
    if (state) {
      if (state.beforeFailure) {
        throw state.beforeFailure.error;
      }
      if (!state.beforeExecuted) {
        await this.runBeforeHooks(state);
      }
      return state;
    }

    await this.ensureAncestorStates(scope);

    const parentWorld = await this.resolveParentWorld(scope);
    const world = await this.adapter.createWorld(scope, parentWorld);
    const dispose = createWorldDisposer(world);

    state = {
      scope,
      world,
      dispose,
      beforeExecuted: false,
      afterExecuted: false,
    } satisfies ScopeState<World>;

    this.states.set(scope.id, state);

    await this.runBeforeHooks(state);

    return state;
  }

  /** Runs the scope's Before hooks. A failure is kept on the state, so the scope's scenarios fail with it and the hooks are not run again. */
  private async runBeforeHooks(state: ScopeState<World>): Promise<void> {
    let thrown: { readonly value: unknown } | undefined;
    try {
      await this.runScopeHooks(state.scope, "before", state.world, (value) => {
        thrown = { value };
      });
    } catch (error) {
      state.beforeFailure = { error, ...(thrown ? { thrown } : {}) };
      throw error;
    }
    state.beforeExecuted = true;
  }

  private async teardownState(scope: ScopeNode<World>): Promise<void> {
    const state = this.states.get(scope.id);
    if (!state) {
      return;
    }

    try {
      if (!state.afterExecuted) {
        state.afterExecuted = true;
        await this.runScopeHooks(scope, "after", state.world);
      }
    } finally {
      // Always release the scope world, even when a teardown hook failed.
      this.states.delete(scope.id);
      await state.dispose();
    }
  }

  private async ensureAncestorStates(scope: ScopeNode<World>): Promise<void> {
    const parent = this.getParentScope(scope);
    if (!parent) {
      return;
    }

    if (!this.isPersistentScope(parent)) {
      return;
    }

    if (!this.shouldMaterializePersistentScope(parent)) {
      return;
    }

    await this.ensureState(parent);
  }

  private async resolveParentWorld(scope: ScopeNode<World>): Promise<World | undefined> {
    const parent = this.getParentScope(scope);
    if (!parent || !this.isPersistentScope(parent)) {
      return undefined;
    }

    if (!this.shouldMaterializePersistentScope(parent)) {
      return undefined;
    }

    const parentState = this.states.get(parent.id) ?? (await this.ensureState(parent));
    return parentState.world;
  }

  /**
   * The world the scenario's own is made under, and the failure of the Before hooks of a scope above it when they failed:
   * the scenario then fails with that error before its own hooks and steps, and its After hooks still run.
   */
  private async resolveParentWorldForScenario(
    execution: ScenarioExecution<World>
  ): Promise<{ readonly world: World | undefined; readonly failure?: ScopeFailure }> {
    const scope = execution.scope;
    const ownState = this.states.get(scope.id);
    if (ownState) {
      return { world: ownState.world };
    }

    const ancestors = this.adapter.getAncestors(scope.id);
    const failed = (): { readonly world: World; readonly failure: ScopeFailure } | undefined => {
      // The outermost scope that failed: the one the others waited for.
      for (const candidate of ancestors) {
        const state = this.states.get(candidate.id);
        if (state?.beforeFailure) {
          return { world: state.world, failure: state.beforeFailure };
        }
      }
      return undefined;
    };
    const known = failed();
    if (known) {
      return known;
    }
    for (let index = ancestors.length - 1; index >= 0; index -= 1) {
      const candidate = ancestors[index];
      if (!candidate || !this.isPersistentScope(candidate)) {
        continue;
      }

      if (!this.shouldMaterializePersistentScope(candidate)) {
        continue;
      }
      try {
        const state = this.states.get(candidate.id) ?? (await this.ensureState(candidate));
        if (state) {
          return { world: state.world };
        }
      } catch (error) {
        // Hooks that ran now, for a host that did not run them first, failed the same way.
        const justFailed = failed();
        if (justFailed) {
          return justFailed;
        }
        throw error;
      }
    }
    return { world: undefined };
  }

  private getParentScope(scope: ScopeNode<World>): ScopeNode<World> | undefined {
    const ancestors = this.adapter.getAncestors(scope.id);
    if (ancestors.length === 0) {
      return undefined;
    }
    return ancestors[ancestors.length - 1];
  }

  private isPersistentScope(scope: ScopeNode<World>): boolean {
    return PERSISTENT_SCOPE_KINDS.has(scope.kind);
  }

  private shouldMaterializePersistentScope(scope: ScopeNode<World>): boolean {
    const beforeType = BEFORE_HOOK_TYPES[scope.kind];
    const afterType = AFTER_HOOK_TYPES[scope.kind];

    if (beforeType) {
      const hooks = this.collectHooksForScope(scope, beforeType);
      if (hooks.length > 0) {
        return true;
      }
    }

    if (afterType) {
      const hooks = this.collectHooksForScope(scope, afterType);
      if (hooks.length > 0) {
        return true;
      }
    }

    return false;
  }

  private async runScopeHooks(
    scope: ScopeNode<World>,
    phase: "before" | "after",
    world: World,
    onThrown?: (thrown: unknown) => void
  ): Promise<void> {
    const hookType = phase === "before" ? BEFORE_HOOK_TYPES[scope.kind] : AFTER_HOOK_TYPES[scope.kind];
    if (!hookType) {
      return;
    }

    const hooks = this.collectHooksForScope(scope, hookType);
    if (!hooks.length) {
      return;
    }

    await this.invokeHooks(hooks, {
      world,
      scope,
      direction: phase === "before" ? "asc" : "desc",
      ...(onThrown ? { onThrown } : {}),
    });
  }

  private createHookInvoker(
    execution: ScenarioExecution<World>,
    world: World,
    events?: ScenarioEventContext,
    onThrown?: (thrown: unknown) => void
  ): HookInvoker<World> {
    return async (hooks, options) => {
      const params: HookInvocationParams<World> = {
        world,
        scope: execution.scope,
        scenario: execution,
        ...(events ? { events } : {}),
        ...(options.direction ? { direction: options.direction } : {}),
        ...(options.step ? { step: options.step } : {}),
        ...(options.metadata ? { metadata: options.metadata } : {}),
        ...(onThrown ? { onThrown } : {}),
      };

      await this.invokeHooks(hooks, params);
    };
  }

  private async invokeHooks(
    hooks: readonly ResolvedHook<World>[],
    params: HookInvocationParams<World>
  ): Promise<void> {
    if (hooks.length === 0) {
      return;
    }

    const sorted = this.sortHooks(hooks, params.direction ?? "asc");
    const eventEmitter = attemptEmitter(params.scenario);
    const pickle = params.events?.pickle;
    // Teardown hooks must all run even if one fails, so errors are collected
    // and thrown together afterwards. Setup hooks stay fail-fast.
    const teardownErrors: unknown[] = [];
    const teardownThrown: unknown[] = [];

    for (const entry of sorted) {
      // After an attempt is abandoned only its After Scenario hooks run, to clean up, and they report nothing.
      if (entry.hook.type !== "afterScenario" && isAttemptEnded(params.scenario)) {
        continue;
      }
      const source = formatSourceRef(entry.hook.source ?? entry.scope.source);
      const hookMetadata = isRecord(entry.hook.options.data)
        ? entry.hook.options.data
        : undefined;
      const pickleStep = pickle && params.step?.gherkin?.id
        ? findPickleStep(pickle, params.step.gherkin.id)
        : undefined;
      const hookDescriptor: HookDescriptor = {
        kind: entry.hook.type as HookKind,
        ...(entry.hook.description ? { name: entry.hook.description } : {}),
        ...(source ? { source } : {}),
        ...(pickle ? { feature: pickle.feature } : {}),
        ...(pickle?.rule ? { rule: pickle.rule } : {}),
        ...(pickle ? { scenario: pickle.scenario } : {}),
        ...(pickleStep ? { step: pickleStep } : {}),
        ...(pickle ? { pickle } : {}),
        ...(hookMetadata ? { metadata: hookMetadata } : {}),
      };

      await eventEmitter.hookStarted({
        hook: hookDescriptor,
        metadata: { hookId: entry.hook.id },
      });
      // A listener may hold the dispatch past the attempt's timeout: start no setup hook of an abandoned attempt.
      if (entry.hook.type !== "afterScenario" && isAttemptEnded(params.scenario)) {
        continue;
      }
      const hookStartedAt = performance.now();
      let hookFailure: { readonly error: unknown } | undefined;

      const metadata = this.buildHookMetadata(entry, params);
      const log = this.createContextLogger(entry, params);
      const context = {
        world: params.world,
        scope: entry.scope,
        ...(metadata ? { metadata } : {}),
        ...(log ? { log } : {}),
      } as const;

      const attachmentScope = createAttachmentScope({
        ...(pickle ? { pickle } : {}),
        ...(pickleStep ? { step: pickleStep } : {}),
        hook: hookDescriptor,
        hookId: entry.hook.id,
        live: () => !isAttemptEnded(params.scenario),
      });
      // Measured when the handler settles, before any `onError` listener runs.
      let hookDurationMs: number | undefined;
      const hookRelay = createThrownRelay();
      try {
        // eslint-disable-next-line no-await-in-loop
        const hookLabel = describeHook(entry.hook, source);
        await withTimeout(
          "hook",
          hookLabel,
          timeoutToMilliseconds(entry.hook.options.timeout, hookLabel),
          () => runWithThrownRelay(hookRelay, () => attachmentScope.run(() => entry.hook.handler(context)))
        );
        hookDurationMs = performance.now() - hookStartedAt;
      } catch (error) {
        hookDurationMs = performance.now() - hookStartedAt;
        attachmentScope.close();
        hookFailure = { error };
        await eventEmitter.errorRaised({
          error,
          phase: "hook",
          ...(pickle ? { feature: pickle.feature } : {}),
          ...(pickle?.rule ? { rule: pickle.rule } : {}),
          ...(pickle ? { scenario: pickle.scenario } : {}),
          ...(pickle ? { pickle } : {}),
          metadata: { hook: hookDescriptor, hookId: entry.hook.id },
        });
        if (!isTeardownHook(entry.hook.type)) {
          const thrown = hookRelay.thrownFor(error);
          params.onThrown?.(thrown !== undefined ? thrown.value : error);
          throw error;
        }
        teardownErrors.push(error);
        const thrown = hookRelay.thrownFor(error);
        teardownThrown.push(thrown !== undefined ? thrown.value : error);
      } finally {
        attachmentScope.close();
        await eventEmitter.hookCompleted({
          hook: hookDescriptor,
          metadata: {
            hookId: entry.hook.id,
            status: hookFailure ? "failed" : "passed",
            durationMs: hookDurationMs ?? performance.now() - hookStartedAt,
            ...(hookFailure ? { error: hookFailure.error } : {}),
          },
        });
      }
    }

    if (teardownErrors.length === 1) {
      params.onThrown?.(teardownThrown[0]);
      throw teardownErrors[0];
    }

    if (teardownErrors.length > 1) {
      throw combineErrors(teardownErrors, "Multiple errors occurred while running teardown hooks");
    }
  }

  private buildHookMetadata(
    entry: ResolvedHook<World>,
    params: HookInvocationParams<World>
  ): HookLifecycleMetadata | undefined {
    const metadata: Partial<Mutable<HookLifecycleMetadata>> & Record<string, unknown> = {};

    if (params.metadata) {
      Object.assign(metadata, params.metadata);
    }

    if (entry.hook.options.data !== undefined) {
      metadata.hook = entry.hook.options.data;
    }

    metadata.targetScope = {
      id: params.scope.id,
      kind: params.scope.kind,
      name: params.scope.name,
      ...(params.scope.kind === "rule"
        ? { tags: this.resolveScopeTags(this.buildChain(params.scope)) }
        : {}),
    } as HookLifecycleTargetScopeMetadata;

    if (params.scenario) {
      const example = scenarioExampleOf(params.scenario);
      metadata.scenario = {
        id: params.scenario.id,
        name: params.scenario.name,
        type: params.scenario.type,
        tags: params.scenario.tags,
        qualifiedName: params.scenario.qualifiedName,
        ...(example ? { example } : {}),
        ...(params.outcome ? { status: params.outcome.status } : {}),
        ...(params.outcome && "error" in params.outcome ? { error: params.outcome.error } : {}),
      } as HookLifecycleScenarioMetadata;
    }

    if (params.step) {
      const { step } = params;
      metadata.step = {
        index: step.index,
        status: step.status,
        keyword: step.gherkin?.keyword ?? step.definition?.keyword,
        text: step.gherkin?.text,
        ...(step.gherkin?.location ? { line: step.gherkin.location.line } : {}),
        ...("error" in step ? { error: step.error } : {}),
      } as HookLifecycleStepMetadata;
    }

    return Object.keys(metadata).length > 0 ? (metadata as HookLifecycleMetadata) : undefined;
  }

  private collectHooksForScope(
    scope: ScopeNode<World>,
    type: HookType
  ): ResolvedHook<World>[] {
    const chain = this.buildChain(scope);
    const collected: ResolvedHook<World>[] = [];
    const effectiveTags = this.resolveScopeTags(chain);

    for (const candidate of chain) {
      for (const hook of candidate.hooks) {
        if (hook.type === type && hookMatchesTags(hook, effectiveTags)) {
          collected.push({ hook, scope: candidate });
        }
      }
    }

    return collected;
  }

  private resolveScopeTags(chain: readonly ScopeNode<World>[]): string[] {
    const tags = new Set<string>();
    for (const node of chain) {
      for (const tag of this.scopeTags.get(node.id) ?? node.tags ?? []) {
        tags.add(tag);
      }
    }
    return [...tags];
  }

  private buildChain(scope: ScopeNode<World>): ScopeNode<World>[] {
    const ancestors = this.adapter.getAncestors(scope.id);
    return [this.root, ...ancestors, scope];
  }

  private createContextLogger(
    entry: ResolvedHook<World>,
    params: HookInvocationParams<World>
  ): ((message: string) => void) | undefined {
    if (!this.hookLogger) {
      return undefined;
    }

    const emit = this.hookLogger;
    return (rawMessage: string) => {
      if (rawMessage === undefined || rawMessage === null) {
        return;
      }
      const message = String(rawMessage);
      if (message.length === 0 || isAttemptEnded(params.scenario)) {
        return;
      }
      try {
        emit(this.buildHookLogEvent(entry, params, message));
      } catch (error) {
        if (typeof console !== "undefined" && typeof console.error === "function") {
          console.error(error);
        }
      }
    };
  }

  private buildHookLogEvent(
    entry: ResolvedHook<World>,
    params: HookInvocationParams<World>,
    message: string
  ): HookLogEvent {
    const ancestors = this.adapter.getAncestors(params.scope.id);
    const path: HookLogPathSegment[] = ancestors.map((node) => this.toPathSegment(node));
    const targetSegment = this.toPathSegment(params.scope);
    path.push(targetSegment);

    const direction = params.direction ?? "asc";
    const phase: HookLogPhase = direction === "desc" ? "after" : "before";

    const scenarioIndex = this.findScenarioSegmentIndex(path);
    const scenarioDetails = this.buildScenarioDetails(path, scenarioIndex, params);

    const language = this.resolveLanguage(params, scenarioDetails);
    const targetKeyword = this.scopeKeywords.get(params.scope.id);

    if (params.step) {
      path.push(this.toStepSegment(params.scope, params.step));
    }

    return {
      message,
      hookId: entry.hook.id,
      hookType: entry.hook.type,
      ...(entry.hook.description ? { hookDescription: entry.hook.description } : {}),
      phase,
      path,
      ...(scenarioDetails ? { scenario: scenarioDetails } : {}),
      ...(params.step ? { step: this.toStepDetails(params.step) } : {}),
      ...(targetKeyword ? { targetKeyword } : {}),
      ...(language ? { language } : {}),
    };
  }

  private toPathSegment(scope: ScopeNode<World>): HookLogPathSegment {
    const keyword = this.scopeKeywords.get(scope.id);
    return {
      id: scope.id,
      kind: scope.kind,
      name: scope.name,
      ...(keyword ? { keyword } : {}),
    };
  }

  private toStepSegment(
    scope: ScopeNode<World>,
    step: StepHookDetails<World>
  ): HookLogPathSegment {
    const keyword = step.gherkin?.keyword ?? step.definition?.keyword;
    return {
      id: `${scope.id}:step:${step.index}`,
      kind: "step",
      name: this.describeStep(step),
      ...(keyword ? { keyword: keyword.trim() } : {}),
    };
  }

  private toStepDetails(step: StepHookDetails<World>): HookLogStepDetails {
    return {
      index: step.index,
      ...(step.gherkin?.keyword ? { keyword: step.gherkin.keyword } : {}),
      ...(step.gherkin?.text ? { text: step.gherkin.text } : {}),
      ...(step.status ? { status: step.status } : {}),
    };
  }

  private describeStep(step: StepHookDetails<World>): string {
    const keyword = step.gherkin?.keyword ?? step.definition?.keyword;
    const text = step.gherkin?.text ?? this.describeStepExpression(step.definition);

    if (keyword) {
      const trimmedKeyword = keyword.trim();
      if (text && text.length > 0) {
        const needsSpace = text.startsWith(" ");
        return `${trimmedKeyword}${needsSpace ? "" : " "}${text}`;
      }
      return trimmedKeyword;
    }

    if (text && text.length > 0) {
      return text;
    }

    return `Step #${step.index + 1}`;
  }

  private describeStepExpression(
    definition: StepDefinition<World> | undefined
  ): string | undefined {
    if (!definition) {
      return undefined;
    }

    const expression = definition.expression;
    if (typeof expression === "string") {
      return expression;
    }
    return expression.toString();
  }

  private findScenarioSegmentIndex(path: readonly HookLogPathSegment[]): number {
    for (let index = path.length - 1; index >= 0; index -= 1) {
      const segment = path[index];
      if (!segment) {
        continue;
      }
      if (segment.kind === "scenario") {
        return index;
      }
      if (segment.kind === "scenarioOutline") {
        return index;
      }
    }
    return -1;
  }

  private buildScenarioDetails(
    path: readonly HookLogPathSegment[],
    scenarioIndex: number,
    params: HookInvocationParams<World>
  ): HookLogScenarioDetails | undefined {
    if (scenarioIndex < 0) {
      return undefined;
    }

    const scenarioSegment = path[scenarioIndex];
    if (!scenarioSegment) {
      return undefined;
    }

    const segments = path.slice(0, scenarioIndex + 1).map((segment) => segment.name);
    const fullName = segments.join(" › ");

    const scenario = params.scenario;
    const keyword = scenario?.keyword ?? scenarioSegment.keyword;
    const language = scenario?.feature.feature.language ?? this.featureLanguage;
    if (scenario) {
      return {
        id: scenario.id,
        name: scenario.name,
        fullName,
        ...(keyword ? { keyword } : {}),
        ...(language ? { language } : {}),
      };
    }

    return {
      id: scenarioSegment.id,
      name: scenarioSegment.name,
      fullName,
      ...(keyword ? { keyword } : {}),
      ...(language ? { language } : {}),
    };
  }

  private resolveLanguage(
    params: HookInvocationParams<World>,
    scenarioDetails: HookLogScenarioDetails | undefined
  ): string | undefined {
    if (params.scenario) {
      const scenarioLanguage = params.scenario.feature.feature.language;
      if (scenarioLanguage) {
        return scenarioLanguage;
      }
    }

    if (scenarioDetails?.language) {
      return scenarioDetails.language;
    }

    return this.featureLanguage;
  }

  private sortHooks(
    hooks: readonly ResolvedHook<World>[],
    direction: HookDirection
  ): ResolvedHook<World>[] {
    // Ties (same `order`, same depth) keep the position the hook has in its
    // scope, which is registration order, and for a group environment puts the
    // inherited parent hooks first. Hook ids are not a usable tie-breaker:
    // they are "hook-<n>" strings, so "hook-10" sorts before "hook-9", and a
    // group's own hook may have a smaller id than an inherited parent hook.
    //
    // Teardown unwinds setup (D-63): the position breaks a tie in registration
    // order for "asc" (setup) and in reverse for "desc" (teardown). The plan
    // lists a project's hooks root, group, module (`createFeatureScopePlan`),
    // so teardown runs module, group, root, and the last registered first.
    return hooks
      .map((entry, index) => ({ entry, index }))
      .sort(
        (a, b) =>
          this.compareHooks(a.entry, b.entry, direction) ||
          (direction === "asc" ? a.index - b.index : b.index - a.index)
      )
      .map(({ entry }) => entry);
  }

  private compareHooks(
    a: ResolvedHook<World>,
    b: ResolvedHook<World>,
    direction: HookDirection
  ): number {
    const orderA = a.hook.options.order ?? 5;
    const orderB = b.hook.options.order ?? 5;
    if (orderA !== orderB) {
      return direction === "asc" ? orderA - orderB : orderB - orderA;
    }

    const depthA = this.depthMap.get(a.scope.id) ?? 0;
    const depthB = this.depthMap.get(b.scope.id) ?? 0;
    if (depthA !== depthB) {
      // Default ordering prefers the most nested hook:
      // - "before" hooks run deepest → shallowest
      // - "after" hooks run shallowest → deepest
      return direction === "asc" ? depthB - depthA : depthA - depthB;
    }

    return 0;
  }

  private buildDepthMap(node: ScopeNode<World>, depth: number): void {
    this.depthMap.set(node.id, depth);
    for (const child of node.children) {
      this.buildDepthMap(child, depth + 1);
    }
  }
}

interface DisposableLike {
  dispose(): void | Promise<void>;
}

function normalizeError(value: unknown, fallbackMessage: string): Error {
  if (value instanceof Error) {
    return value;
  }
  const error = new Error(fallbackMessage);
  Object.defineProperty(error, "cause", {
    configurable: true,
    enumerable: false,
    writable: true,
    value,
  });
  return error;
}

function toError(value: unknown, fallbackMessage: string): Error {
  return normalizeError(value, fallbackMessage);
}

function combineErrors(values: readonly unknown[], message: string): Error {
  const normalized = values.map((value, index) =>
    normalizeError(value, `${message} (${index + 1})`)
  );
  const aggregate = new Error(message);
  Object.defineProperty(aggregate, "cause", {
    configurable: true,
    enumerable: false,
    writable: true,
    value: normalized,
  });
  return aggregate;
}

function createWorldDisposer(world: unknown): () => Promise<void> {
  const disposers: Array<() => Promise<void>> = [];

  if (world && typeof world === "object") {
    const record = world as Record<string, unknown>;

    const app = record.app;
    if (isDisposable(app)) {
      disposers.push(async () => {
        await app.dispose();
      });
    }

    const container = (record.di ?? record.container) as unknown;
    if (isDisposable(container)) {
      disposers.push(async () => {
        await container.dispose();
      });
    }
  }

  return async () => {
    if (disposers.length === 0) {
      return;
    }

    const errors: unknown[] = [];
    for (const dispose of disposers) {
      try {
        await dispose();
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length === 1) {
      throw toError(errors[0], "World disposal failed");
    }

    if (errors.length > 1) {
      throw combineErrors(errors, "Multiple errors occurred while disposing world resources");
    }
  };
}

function isDisposable(value: unknown): value is DisposableLike {
  if (!value || typeof value !== "object") {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  const dispose = candidate.dispose;
  return typeof dispose === "function";
}
