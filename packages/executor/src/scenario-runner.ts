import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CucumberExpression,
  ParameterTypeRegistry,
  RegularExpression,
} from "@cucumber/cucumber-expressions";
import { getEventEmitter } from "@autometa/events";
import type {
  ParameterRegistryLike,
  SourceRef,
  StepDefinition,
  StepExpression,
} from "@autometa/scopes";
import type { ScenarioExecution } from "@autometa/test-builder";
import { hasStringGroups } from "@autometa/test-builder";
import type {
  SimplePickle,
  SimpleLocation,
  SimpleScenario,
  SimpleStep,
} from "@autometa/gherkin";
import { resolveStepTypes } from "@autometa/gherkin";
import {
  GherkinStepError,
  isGherkinStepError,
  type GherkinContextPathSegment,
  type GherkinErrorContext,
  type GherkinStepSummary,
  type SourceLocation,
} from "@autometa/errors";
import { isFrameworkStackFile } from "@autometa/errors/node";
import {
  attachDeclaredStepData,
  declaresStepData,
  detachDeclaredStepData,
  resolveDeclaredStepData,
} from "./runtime/declared-step-data";
import {
  clearStepDocstring,
  clearStepTable,
  clearStepMetadata,
  setStepDocstringInfo,
  setStepMetadata,
  setStepTable,
  type StepRuntimeMetadata,
} from "./runtime/step-data";
import { isScenarioPendingError } from "./pending";
import { endSignalOf } from "./scenario-end";
import type {
  ScenarioRunContext,
  StepHookDetails,
  StepHookInvocationOptions,
  StepStatus,
} from "./scope-lifecycle";
import { findPickleStep } from "./events";
import { buildExampleValues, isScenarioOutlineExample } from "./scenario-example";
import { attemptEmitter, attemptSignal, isAttemptEnded } from "./attempt-guard";
import { createAttachmentScope } from "./attachments";
import { NO_HOST_STEPS } from "./host-steps";
import type { HostStep } from "./types";
import { runStepScope, tryGetStepScope } from "./step-scope";
import { ExecutionTimeoutError, timeoutToMilliseconds } from "./timeouts";
import { createThrownRelay, runWithThrownRelay } from "./thrown-relay";
import { recordThrownValue } from "./thrown-value";

export type { ScenarioRunContext } from "./scope-lifecycle";

/** Matches step text against one expression and converts the arguments with the registry's parameter types. */
export type StepArgumentMatcher<World> = (text: string, world: World) => unknown[];

interface ParameterRegistryCarrier {
  readonly registry?: ParameterTypeRegistry;
}

const matcherCache = new WeakMap<
  StepDefinition<unknown>,
  StepArgumentMatcher<unknown>
>();

export async function runScenarioExecution<World>(
  execution: ScenarioExecution<World>,
  context: ScenarioRunContext<World>
): Promise<void> {
  // An attempt that was abandoned while its Before hooks were still running must not start its steps when they return.
  if (isAttemptEnded(execution)) {
    return;
  }
  execution.reset();
  const eventEmitter = context.events ? attemptEmitter(execution) : undefined;
  const pickle = context.events?.pickle;
  const { world, beforeStepHooks, afterStepHooks, invokeHooks } = context;
  const hostSteps = context.hostSteps ?? NO_HOST_STEPS;
  const parameterRegistry = resolveParameterRegistry(context.parameterRegistry);
  const stepSummaries: GherkinStepSummary[] = [];
  const groupStepLogging = context.groupStepLogging === true;

  try {
    const { steps, gherkinSteps } = execution;
    for (let index = 0; index < steps.length; index++) {
      // An attempt that was abandoned (it timed out, and the retry has begun) starts no further step, however late the
      // one it was in settles: a step touches real systems.
      if (isAttemptEnded(execution)) {
        return;
      }
      const step = steps[index];
      if (!step) {
        continue;
      }
      const gherkinStep = gherkinSteps[index];
      // The step as the host shows it (D-135): its BeforeStep hooks, its handler and its AfterStep hooks happen inside it.
      const hostStep = hostStepOf(step, gherkinStep, pickle?.uri ?? pickle?.feature.uri);
      let outcome: "next" | "stop";
      try {
        outcome = await hostSteps.run(hostStep, async (): Promise<"next" | "stop"> => {
        const metadata = buildStepMetadata(execution, index);
        const stepDetails: StepHookDetails<World> = {
          index,
          definition: step,
          ...(gherkinStep ? { gherkin: gherkinStep } : {}),
          ...(metadata?.step?.type !== undefined ? { type: metadata.step.type } : {}),
        };
        const beforeOptions: StepHookInvocationOptions<World> = {
          direction: "asc",
          step: stepDetails,
        };
        await invokeHooks(beforeStepHooks, beforeOptions);
        // Checked again after every await that can take long: an attempt can end (time out) while a hook is pending, and a
        // step it has not started must stay unstarted.
        if (isAttemptEnded(execution)) {
          return "stop";
        }

        const pickleStep = pickle && gherkinStep?.id
          ? findPickleStep(pickle, gherkinStep.id)
          : undefined;
        let args: unknown[] = [];
        let argsError: { readonly error: unknown } | undefined;
        try {
          args = resolveStepArguments(step, gherkinStep, parameterRegistry, world);
        } catch (error) {
          argsError = { error };
        }
        // A step that declares `table` or `docString` options gets them typed, on the world. They
        // are read inside the step's scope (below), so conversion is bounded by the step timeout.
        const readsDeclaredData =
          !argsError && gherkinStep !== undefined && declaresStepData(step.options);
        if (eventEmitter && pickle && pickleStep) {
          await eventEmitter.stepStarted({
            feature: pickle.feature,
            scenario: pickle.scenario,
            step: pickleStep,
            pickle,
            ...(pickle.rule ? { rule: pickle.rule } : {}),
            metadata: { index, args: eventArguments(args), definitionId: step.id },
          });
          if (isAttemptEnded(execution)) {
            return "stop";
          }
        }

        setStepMetadata(world, metadata);
        setStepTable(world, gherkinStep?.dataTable);
        if (!gherkinStep?.docString) {
          setStepDocstringInfo(world, undefined);
        } else if (gherkinStep.docString.mediaType === undefined) {
          setStepDocstringInfo(world, { content: gherkinStep.docString.content });
        } else {
          setStepDocstringInfo(world, {
            content: gherkinStep.docString.content,
            mediaType: gherkinStep.docString.mediaType,
          });
        }
        let status: StepStatus = "passed";
        // What the step threw, as the hooks are told it, and the error the runner reports for it: they differ when the
        // host masked the error on its way out of the step.
        let stepError: unknown;
        let reportedError: unknown;
        const stepRelay = createThrownRelay();
        let skipRemaining = false;
        let stepEnded = false;
        // Ended when the step ends (including by timeout), so a handler still running in the
        // background cannot attach to a step that is already reported.
        const attachmentScope = createAttachmentScope({
          ...(pickle ? { pickle } : {}),
          // The attempt's own view of the execution: one object for the attempt, a new one for the next.
          attempt: execution,
          ...(pickleStep ? { step: pickleStep } : {}),
          live: () => !isAttemptEnded(execution),
        });
        const cancelDeclaredData = new AbortController();
        const handlerStartedAt = performance.now();
        // Taken when the handler settles, before `onError` listeners or after-step hooks run.
        let handlerDurationMs: number | undefined;
        const groupLabel = groupStepLogging
          ? formatStepGroupLabel(gherkinStep)
          : undefined;
        if (groupLabel !== undefined) {
          console.group(groupLabel);
        }
        try {
          if (argsError) {
            throw argsError.error;
          }
          const stepLabel = describeStep(step, gherkinStep);
          const stepTimeoutMs = timeoutToMilliseconds(step.options.timeout, stepLabel);
          // The timeout is applied inside the step scope so a timed-out step still runs its
          // step-end finalizers (aborting polls, reporting soft failures).
          await runWithThrownRelay(stepRelay, () => runStepScope(
            async () => {
              if (readsDeclaredData) {
                // First finalizer: once the step has ended (including by timeout), a conversion
                // still running in the background must not touch the world.
                tryGetStepScope()?.onStepEnd(() => {
                  stepEnded = true;
                  // Stops the conversion loop: no later cell, row or doc-string converter runs.
                  cancelDeclaredData.abort();
                });
                // Conversion runs in the step scope: a transformer may register step-end
                // finalizers, and a transformer that stalls hits the step timeout. A failure
                // (an AM23xx or AM33xx error) fails the step before the handler starts.
                const declared = await resolveDeclaredStepData(
                  step.options,
                  gherkinStep,
                  parameterRegistry,
                  world,
                  cancelDeclaredData.signal
                );
                // A conversion that outlived a timed-out step must not touch the world later.
                if (stepEnded) {
                  return undefined;
                }
                attachDeclaredStepData(world, declared);
              }
              if (isAttemptEnded(execution)) {
                return undefined;
              }
              return attachmentScope.run(() => step.handler(world, ...args));
            },
            stepTimeoutMs === undefined
              ? undefined
              : {
                  milliseconds: stepTimeoutMs,
                  createError: () => new ExecutionTimeoutError("step", stepLabel, stepTimeoutMs),
                },
            attemptSignal(execution)
          ));
          if (isAttemptEnded(execution)) {
            return "stop";
          }
          handlerDurationMs = performance.now() - handlerStartedAt;
          stepSummaries.push(createStepSummary(metadata, gherkinStep, "passed"));
        } catch (error) {
          // The step failed because its attempt ended: nothing of it is reported.
          if (isAttemptEnded(execution)) {
            return "stop";
          }
          handlerDurationMs ??= performance.now() - handlerStartedAt;
          skipRemaining = true;
          if (isScenarioPendingError(error)) {
            status = "skipped";
            throw error;
          }
          status = "failed";
          reportedError = error;
          const thrown = stepRelay.thrownFor(error);
          stepError = thrown !== undefined ? thrown.value : error;
          if (eventEmitter && pickle && pickleStep) {
            await eventEmitter.errorRaised({
              error,
              phase: "step",
              feature: pickle.feature,
              scenario: pickle.scenario,
              ...(pickle.rule ? { rule: pickle.rule } : {}),
              pickle,
              metadata: { index, stepId: pickleStep.id },
            });
          }
          stepSummaries.push(createStepSummary(metadata, gherkinStep, "failed"));
          for (let remaining = index + 1; remaining < gherkinSteps.length; remaining++) {
            const remainingMetadata = buildStepMetadata(execution, remaining);
            const remainingStep = gherkinSteps[remaining];
            stepSummaries.push(
              createStepSummary(remainingMetadata, remainingStep, "skipped")
            );
          }
          throw enrichStepError(error, metadata, stepSummaries, { value: stepError });
        } finally {
          stepEnded = true;
          attachmentScope.close();
          // A listener has heard every entry the step wrote to the console before the step ends (D-134 item 5).
          await attachmentScope.settled();
          cancelDeclaredData.abort();
          const durationMs = handlerDurationMs ?? performance.now() - handlerStartedAt;
          if (groupLabel !== undefined) {
            console.groupEnd();
          }
          try {
            const afterStepDetails: StepHookDetails<World> = {
              ...stepDetails,
              status,
              ...(status === "failed" ? { error: stepError } : {}),
            };
            const afterOptions: StepHookInvocationOptions<World> = {
              direction: "desc",
              step: afterStepDetails,
            };
            try {
              await invokeHooks(afterStepHooks, afterOptions);
            } catch (hookError) {
              /* eslint-disable no-unsafe-finally -- the throw replaces the handler's error on purpose: it carries both */
              if (status === "failed" && reportedError !== undefined) {
                // Keep the handler's error as the primary failure and attach the hook's.
                throw enrichStepError(
                  combineStepAndHookErrors(reportedError, hookError),
                  metadata,
                  stepSummaries,
                  // The report shows both failures; the hooks that follow are told what the step itself threw.
                  { value: stepError }
                );
              }
              throw hookError;
              /* eslint-enable no-unsafe-finally */
            }

            if (eventEmitter && pickle && pickleStep) {
              await eventEmitter.stepCompleted({
                feature: pickle.feature,
                scenario: pickle.scenario,
                step: pickleStep,
                pickle,
                ...(pickle.rule ? { rule: pickle.rule } : {}),
                metadata: {
                  index,
                  status,
                  durationMs,
                  args: eventArguments(args),
                  definitionId: step.id,
                  ...(status === "failed" ? { error: reportedError } : {}),
                },
              });
              if (skipRemaining) {
                for (
                  let remaining = index + 1;
                  remaining < gherkinSteps.length;
                  remaining++
                ) {
                  await emitSkippedStep(
                    eventEmitter,
                    pickle,
                    gherkinSteps[remaining],
                    remaining,
                    steps[remaining]?.id
                  );
                }
              }
            }
          } finally {
            // Whether the handler or an after-step hook failed or timed out, the step's data must
            // leave the world (restoring any property it shadowed): after-scenario hooks still run
            // on this world.
            clearStepTable(world);
            clearStepDocstring(world);
            detachDeclaredStepData(world);
            clearStepMetadata(world);
          }
        }
        return "next";
        });
      } catch (error) {
        // The steps after it did not run: a host that can show that does, before the failure leaves the test (D-135 item 2).
        await hostSteps.skipped(remainingHostSteps(steps, gherkinSteps, index + 1, pickle?.uri ?? pickle?.feature.uri));
        throw error;
      }
      if (outcome === "stop") {
        return;
      }
    }
    execution.markPassed();
  } catch (error) {
    if (isScenarioPendingError(error)) {
      execution.markPending(error.reason);
      return;
    }
    // A step that ended the scenario with no verdict failed like any step, and the scenario ends with the status it gave.
    const ended = endSignalOf(error);
    if (ended) {
      execution.markEnded(ended.status, ended.reason.length > 0 ? ended.reason : undefined, error);
    } else {
      execution.markFailed(error);
    }
    throw error;
  }
}

/**
 * A step as the host shows it (D-135): the keyword as written and the text (`Given the customer is Maya`), at the step's line
 * and column in its feature (`uri` is the feature's, as the plan has it). A step the plan has no Gherkin for is shown by its
 * definition.
 */
function hostStepOf<World>(
  definition: StepDefinition<World>,
  gherkinStep: SimpleStep | undefined,
  uri: string | undefined
): HostStep {
  if (!gherkinStep) {
    return { kind: "step", title: `${definition.keyword} ${String(definition.expression)}` };
  }
  return {
    kind: "step",
    title: `${gherkinStep.keyword.trim()} ${gherkinStep.text}`,
    ...(uri !== undefined && gherkinStep.location
      ? { location: { file: uri, line: gherkinStep.location.line, column: gherkinStep.location.column } }
      : {}),
  };
}

/** The steps from `from` on, as the host shows them: what a step that stopped the scenario leaves unrun. */
function remainingHostSteps<World>(
  steps: readonly (StepDefinition<World> | undefined)[],
  gherkinSteps: readonly (SimpleStep | undefined)[],
  from: number,
  uri: string | undefined
): HostStep[] {
  const remaining: HostStep[] = [];
  for (let index = from; index < steps.length; index++) {
    const definition = steps[index];
    if (definition) {
      remaining.push(hostStepOf(definition, gherkinSteps[index], uri));
    }
  }
  return remaining;
}

function describeStep<World>(
  definition: StepDefinition<World>,
  gherkinStep: SimpleStep | undefined
): string {
  if (gherkinStep) {
    return `"${gherkinStep.keyword.trim()} ${gherkinStep.text}"`;
  }
  return `${definition.keyword} ${String(definition.expression)}`;
}

function formatStepGroupLabel(gherkinStep: SimpleStep | undefined): string {
  if (!gherkinStep) {
    return "step";
  }
  return `${gherkinStep.keyword.trim()} ${gherkinStep.text}`.trim();
}

async function emitSkippedStep(
  eventEmitter: ReturnType<typeof getEventEmitter>,
  pickle: SimplePickle,
  gherkinStep: SimpleStep | undefined,
  index: number,
  definitionId?: string
): Promise<void> {
  const pickleStep = gherkinStep?.id
    ? findPickleStep(pickle, gherkinStep.id)
    : undefined;
  if (!pickleStep) {
    return;
  }
  const base = {
    feature: pickle.feature,
    scenario: pickle.scenario,
    step: pickleStep,
    pickle,
    ...(pickle.rule ? { rule: pickle.rule } : {}),
  };
  const definition = definitionId !== undefined ? { definitionId } : {};
  await eventEmitter.stepStarted({ ...base, metadata: { index, args: [], ...definition } });
  await eventEmitter.stepCompleted({
    ...base,
    metadata: { index, status: "skipped", durationMs: 0, args: [], ...definition },
  });
}

/**
 * An argument a suite tree resolves once the step is running (its parameter type has `resolve`), by a symbol both
 * packages know. An event says what it was resolved to, or the captured text while it has not been.
 */
const DEFERRED_ARGUMENT = Symbol.for("@autometa/suite-tree/deferred-argument");

function eventArguments(args: unknown[]): unknown[] {
  const deferred = (arg: unknown): arg is { readonly text: unknown; readonly settled?: { readonly value: unknown } } =>
    typeof arg === "object" && arg !== null && DEFERRED_ARGUMENT in arg;
  if (!args.some(deferred)) {
    return args;
  }
  return args.map((arg) => (deferred(arg) ? (arg.settled ? arg.settled.value : arg.text) : arg));
}

function resolveStepArguments<World>(
  definition: StepDefinition<World>,
  gherkinStep: SimpleStep | undefined,
  registry: ParameterTypeRegistry,
  world: World
): unknown[] {
  if (!gherkinStep) {
    return [];
  }
  const matcher = getStepArgumentMatcher(definition, registry);
  return matcher(gherkinStep.text, world);
}

function getStepArgumentMatcher<World>(
  definition: StepDefinition<World>,
  registry: ParameterTypeRegistry
): StepArgumentMatcher<World> {
  const cached = matcherCache.get(definition as StepDefinition<unknown>);
  if (cached) {
    return cached as StepArgumentMatcher<World>;
  }
  const matcher = createStepArgumentMatcher<World>(
    definition.expression,
    registry
  );
  matcherCache.set(
    definition as StepDefinition<unknown>,
    matcher as StepArgumentMatcher<unknown>
  );
  return matcher;
}

/**
 * The argument conversion a run applies to a step: the expression's parameter types transform the
 * captured text (the handler is not called). Throws when the text does not match, or when a
 * transform throws. `autometa verify` uses it to check a feature's arguments without running anything.
 */
export function createStepArgumentMatcher<World>(
  expression: StepExpression,
  registry: ParameterTypeRegistry
): StepArgumentMatcher<World> {
  if (expression instanceof RegExp && hasStringGroups(expression)) {
    // Every capture group is a string, `undefined` when an optional group did not take part. No parameter type
    // converts a group, even one whose pattern is the same as a type's (D-100 1.2).
    return (text) => {
      const found = expression.exec(text);
      if (!found) {
        throw new Error(`Step '${text}' did not match expression ${String(expression)}`);
      }
      return found.slice(1);
    };
  }
  if (expression instanceof RegExp) {
    const evaluator = new RegularExpression(expression, registry);
    return (text, world) =>
      collectArguments(evaluator.match(text), world, text, expression);
  }
  const evaluator = new CucumberExpression(expression, registry);
  return (text, world) =>
    collectArguments(evaluator.match(text), world, text, expression);
}

function collectArguments<World>(
  match:
    | readonly { getValue(context?: unknown): unknown }[]
    | null,
  world: World,
  text: string,
  expression: StepExpression
): unknown[] {
  if (!match) {
    throw new Error(
      `Step '${text}' did not match expression ${String(expression)}`
    );
  }
  const values: unknown[] = [];
  try {
    for (const argument of match) {
      values.push(argument.getValue(world));
    }
  } catch (error) {
    // A later transform threw: the step fails with that error. An earlier transform may have
    // returned a promise nobody will await now; if it rejects, Node would end the process.
    for (const value of values) {
      if (isThenable(value)) {
        Promise.resolve(value).catch(() => undefined);
      }
    }
    throw error;
  }
  return values;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

function resolveParameterRegistry(
  source: ParameterRegistryLike | undefined
): ParameterTypeRegistry {
  if (isParameterTypeRegistry(source)) {
    return source;
  }

  const carrier = source as ParameterRegistryCarrier | undefined;
  const registry = carrier?.registry;
  if (isParameterTypeRegistry(registry)) {
    return registry;
  }

  return new ParameterTypeRegistry();
}

function isParameterTypeRegistry(
  value: unknown
): value is ParameterTypeRegistry {
  if (!value || typeof value !== "object") {
    return false;
  }

  if (value instanceof ParameterTypeRegistry) {
    return true;
  }

  const registry = value as ParameterTypeRegistry & {
    lookupByRegexp?: unknown;
  };

  return (
    typeof registry.lookupByTypeName === "function" &&
    typeof registry.defineParameterType === "function" &&
    typeof registry.lookupByRegexp === "function"
  );
}

function buildStepMetadata<World>(
  execution: ScenarioExecution<World>,
  index: number
): StepRuntimeMetadata | undefined {
  const stepDefinition = execution.steps[index];
  const gherkinStep = execution.gherkinSteps[index];
  const featureNode = execution.feature;
  const feature = featureNode.feature;

  const featureSource = combineSourceRef(
    featureNode.scope.source,
    feature.uri,
    feature.location
  );
  const featureMeta = {
    name: featureNode.name,
    keyword: featureNode.keyword,
    uri: feature.uri,
    ...(featureSource ? { source: featureSource } : {}),
  } as StepRuntimeMetadata["feature"];

  const scenarioSource = combineSourceRef(
    execution.scope.source,
    feature.uri,
    extractScenarioLocation(execution)
  );
  const scenarioMeta = {
    name: execution.name,
    keyword: execution.keyword,
    ...(scenarioSource ? { source: scenarioSource } : {}),
  } as StepRuntimeMetadata["scenario"];

  const outlineMeta = execution.outline
    ? (() => {
        const outlineSource = combineSourceRef(
          execution.outline?.scope.source,
          feature.uri,
          execution.outline.outline.location
        );
        return {
          name: execution.outline.name,
          keyword: execution.outline.keyword,
          ...(outlineSource ? { source: outlineSource } : {}),
        } as StepRuntimeMetadata["outline"];
      })()
    : undefined;

  const exampleMeta = isScenarioOutlineExample(execution)
    ? (() => {
        const group = execution.exampleGroup;
        const exampleSource = combineSourceRef(
          undefined,
          feature.uri,
          group.location
        );
        return {
          name: group.name,
          index: execution.exampleIndex,
          values: buildExampleValues(group, execution.exampleIndex),
          ...(exampleSource ? { source: exampleSource } : {}),
        } as StepRuntimeMetadata["example"];
      })()
    : undefined;

  const stepMeta = gherkinStep
    ? (() => {
        const stepSource = combineSourceRef(
          undefined,
          feature.uri,
          gherkinStep.location
        );
        return {
          keyword: gherkinStep.keyword,
          // Read over every step of the scenario, Backgrounds included: And and But take the type of the step before them.
          type: resolveStepTypes(execution.gherkinSteps)[index] ?? "unknown",
          text: gherkinStep.text,
          ...(stepSource ? { source: stepSource } : {}),
        } as StepRuntimeMetadata["step"];
      })()
    : undefined;

  const definitionMeta = stepDefinition
    ? (() => {
        const definitionSource = normalizeDefinitionSource(stepDefinition.source);
        return {
          keyword: stepDefinition.keyword,
          expression: stepDefinition.expression,
          ...(definitionSource ? { source: definitionSource } : {}),
        } as StepRuntimeMetadata["definition"];
      })()
    : undefined;

  const metadata: StepRuntimeMetadata = {
    ...(featureMeta ? { feature: featureMeta } : {}),
    ...(scenarioMeta ? { scenario: scenarioMeta } : {}),
    ...(outlineMeta ? { outline: outlineMeta } : {}),
    ...(exampleMeta ? { example: exampleMeta } : {}),
    ...(stepMeta ? { step: stepMeta } : {}),
    ...(definitionMeta ? { definition: definitionMeta } : {}),
  };

  return hasMetadata(metadata) ? metadata : undefined;
}

function combineSourceRef(
  source: SourceRef | undefined,
  uri?: string,
  location?: SimpleLocation
): SourceRef | undefined {
  const file = source?.file ?? uri;
  const line = source?.line ?? location?.line;
  const column = source?.column ?? location?.column;

  if (file === undefined && line === undefined && column === undefined) {
    return undefined;
  }

  return {
    ...(file !== undefined ? { file } : {}),
    ...(line !== undefined ? { line } : {}),
    ...(column !== undefined ? { column } : {}),
  } satisfies SourceRef;
}

function normalizeDefinitionSource(source: SourceRef | undefined): SourceRef | undefined {
  if (!source) {
    return undefined;
  }

  return {
    ...(source.file !== undefined ? { file: source.file } : {}),
    ...(source.line !== undefined ? { line: source.line } : {}),
    ...(source.column !== undefined ? { column: source.column } : {}),
  } satisfies SourceRef;
}

function extractScenarioLocation<World>(
  execution: ScenarioExecution<World>
): SimpleLocation | undefined {
  if (execution.type === "example") {
    return execution.outline?.outline.location;
  }
  const scenario = execution.gherkin as SimpleScenario;
  return scenario.location;
}

function hasMetadata(metadata: StepRuntimeMetadata): boolean {
  return Boolean(
    metadata.feature ||
      metadata.scenario ||
      metadata.outline ||
      metadata.example ||
      metadata.step ||
      metadata.definition
  );
}

/**
 * Both errors, handler first. Vitest and Jest do not render an array `cause`, so both messages go
 * in the message text; the array `cause` (handler, then hook) matches how After hooks report
 * several errors. The stack keeps the handler's frames under the combined headline, so the trace points at the real failure.
 */
function combineStepAndHookErrors(handlerError: unknown, hookError: unknown): Error {
  const handler = handlerError instanceof Error ? handlerError : new Error(String(handlerError));
  const hook = hookError instanceof Error ? hookError : new Error(String(hookError));
  const combined = new Error(
    `${handler.message}\n\nThe after-step hook also failed: ${hook.message}`
  );
  combined.name = handler.name;
  if (handler.stack) {
    // Keep the handler's frames but head the stack with the combined message, so a reporter that
    // prints `error.stack` (the CLI's does) shows both failures.
    const lines = handler.stack.split("\n");
    const firstFrame = lines.findIndex((line) => line.trimStart().startsWith("at "));
    const frames = firstFrame >= 0 ? `\n${lines.slice(firstFrame).join("\n")}` : "";
    Object.defineProperty(combined, "stack", {
      configurable: true,
      enumerable: false,
      writable: true,
      value: `${combined.name}: ${combined.message}${frames}`,
    });
  }
  Object.defineProperty(combined, "cause", {
    configurable: true,
    enumerable: false,
    writable: true,
    value: [handler, hook],
  });
  return combined;
}

function enrichStepError(
  error: unknown,
  metadata: StepRuntimeMetadata | undefined,
  steps?: readonly GherkinStepSummary[],
  thrown: { readonly value: unknown } = { value: error }
): Error {
  const base = error instanceof Error ? error : new Error(String(error));

  if (isGherkinStepError(base)) {
    return base;
  }

  const wrapped = new GherkinStepError(base.message, {
    cause: base,
    context: buildGherkinErrorContext(metadata, base, steps) ?? {},
  });
  // The report shows the normalised Error; the hooks are told what was actually thrown.
  recordThrownValue(wrapped, thrown.value);

  if (base.stack) {
    Object.defineProperty(wrapped, "stack", {
      configurable: true,
      enumerable: false,
      writable: true,
      value: base.stack,
    });
  }

  return wrapped;
}

function buildGherkinErrorContext(
  metadata: StepRuntimeMetadata | undefined,
  error?: Error,
  steps?: readonly GherkinStepSummary[]
): GherkinErrorContext | undefined {
  if (!metadata) {
    return undefined;
  }

  const gherkinLocation = toSourceLocation(metadata.step?.source);
  const definitionLocation = toSourceLocation(metadata.definition?.source);
  const errorLocation = extractErrorLocation(error);
  const pathSegments = buildGherkinPath(metadata);

  const gherkinSegment = gherkinLocation
    ? {
        location: gherkinLocation,
        ...(metadata.feature?.name !== undefined
          ? { featureName: metadata.feature.name }
          : {}),
        ...(metadata.step?.keyword !== undefined
          ? { stepKeyword: metadata.step.keyword }
          : {}),
        ...(metadata.step?.text !== undefined ? { stepText: metadata.step.text } : {}),
      }
    : undefined;

  const expression = metadata.definition?.expression;
  const functionName =
    typeof expression === "string"
      ? expression
      : expression !== undefined
        ? String(expression)
        : undefined;

  const codeLocation = errorLocation ?? definitionLocation;

  const codeSegment = codeLocation
    ? {
        location: codeLocation,
        ...(functionName !== undefined ? { functionName } : {}),
      }
    : undefined;

  const hasSteps = Boolean(steps && steps.length > 0);

  if (!gherkinSegment && !codeSegment && !pathSegments && !hasSteps) {
    return undefined;
  }

  return {
    ...(gherkinSegment ? { gherkin: gherkinSegment } : {}),
    ...(codeSegment ? { code: codeSegment } : {}),
    ...(pathSegments ? { path: pathSegments } : {}),
    ...(hasSteps && steps ? { steps } : {}),
  };
}

function createStepSummary(
  metadata: StepRuntimeMetadata | undefined,
  gherkinStep: SimpleStep | undefined,
  status: GherkinStepSummary["status"]
): GherkinStepSummary {
  const keyword = metadata?.step?.keyword ?? gherkinStep?.keyword;
  const text = metadata?.step?.text ?? gherkinStep?.text;
  const location = metadata?.step?.source
    ? toSourceLocation(metadata.step.source)
    : undefined;

  return {
    status,
    ...(keyword !== undefined ? { keyword } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(location ? { location } : {}),
  } satisfies GherkinStepSummary;
}

function buildGherkinPath(
  metadata: StepRuntimeMetadata | undefined
): GherkinContextPathSegment[] | undefined {
  if (!metadata) {
    return undefined;
  }

  const segments: GherkinContextPathSegment[] = [];

  const featureLocation = toSourceLocation(metadata.feature?.source);
  if (featureLocation) {
    segments.push({
      role: "feature",
      location: featureLocation,
      ...(metadata.feature?.keyword !== undefined
        ? { keyword: metadata.feature.keyword }
        : {}),
      ...(metadata.feature?.name !== undefined ? { name: metadata.feature.name } : {}),
    });
  }

  const outlineLocation = toSourceLocation(metadata.outline?.source);
  if (outlineLocation) {
    segments.push({
      role: "outline",
      location: outlineLocation,
      ...(metadata.outline?.keyword !== undefined
        ? { keyword: metadata.outline.keyword }
        : {}),
      ...(metadata.outline?.name !== undefined ? { name: metadata.outline.name } : {}),
    });
  }

  const scenarioLocation = toSourceLocation(metadata.scenario?.source);
  if (scenarioLocation) {
    segments.push({
      role: "scenario",
      location: scenarioLocation,
      ...(metadata.scenario?.keyword !== undefined
        ? { keyword: metadata.scenario.keyword }
        : {}),
      ...(metadata.scenario?.name !== undefined ? { name: metadata.scenario.name } : {}),
    });
  }

  const exampleLocation = toSourceLocation(metadata.example?.source);
  if (exampleLocation) {
    segments.push({
      role: "example",
      keyword: "Example",
      location: exampleLocation,
      ...(metadata.example?.name !== undefined ? { name: metadata.example.name } : {}),
      ...(metadata.example?.index !== undefined ? { index: metadata.example.index } : {}),
    });
  }

  const stepLocation = toSourceLocation(metadata.step?.source);
  if (stepLocation) {
    segments.push({
      role: "step",
      location: stepLocation,
      ...(metadata.step?.keyword !== undefined ? { keyword: metadata.step.keyword } : {}),
      ...(metadata.step?.text !== undefined ? { text: metadata.step.text } : {}),
    });
  }

  return segments.length ? segments : undefined;
}

interface ParsedStackFrame {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

function extractErrorLocation(error: Error | undefined): SourceLocation | undefined {
  if (!error?.stack) {
    return undefined;
  }

  const lines = error.stack.split("\n").slice(1);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("at ")) {
      continue;
    }
    const parsed = parseStackFrame(trimmed);
    if (!parsed) {
      continue;
    }
    if (isFrameworkStackFile(parsed.file)) {
      continue;
    }
    const filePath = normalizeFilePath(parsed.file);
    return {
      filePath,
      start: {
        line: parsed.line,
        column: parsed.column,
      },
    } satisfies SourceLocation;
  }

  return undefined;
}

function parseStackFrame(line: string): ParsedStackFrame | undefined {
  const match = line.match(/at (?:.+?\()?((?:[a-zA-Z]:)?[^():]+):(\d+):(\d+)\)?$/);
  if (!match) {
    return undefined;
  }

  const [, file = "", lineText = "", columnText = ""] = match;
  if (!file || !lineText) {
    return undefined;
  }

  const lineNumber = Number.parseInt(lineText, 10);
  if (Number.isNaN(lineNumber)) {
    return undefined;
  }

  const columnNumber = Number.parseInt(columnText, 10);

  return {
    file,
    line: lineNumber,
    column: Number.isNaN(columnNumber) ? 1 : columnNumber,
  };
}

function toSourceLocation(source: SourceRef | undefined): SourceLocation | undefined {
  if (!source?.file) {
    return undefined;
  }

  const filePath = normalizeFilePath(source.file);
  const line = source.line ?? 1;
  const column = source.column ?? 1;

  return {
    filePath,
    start: {
      line,
      column,
    },
  };
}

function normalizeFilePath(file: string): string {
  if (file.startsWith("file://")) {
    try {
      return fileURLToPath(file);
    } catch {
      // fall back to treating the URI as a plain path
      return file;
    }
  }
  return path.isAbsolute(file) ? file : path.resolve(file);
}
