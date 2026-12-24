import {
  AttachmentContentEncoding,
  HookType,
  IdGenerator,
  StepDefinitionPatternType,
  TestStepResultStatus,
  type Attachment,
  type Envelope,
  type Meta,
  type Pickle,
  type SourceReference,
  type TestCase,
  type TestStep,
  type TestStepResult,
} from "@cucumber/messages";
import type {
  AttachmentEvent,
  HookDescriptor,
  HookEvent,
  ScenarioCompletedEvent,
  ScenarioStartedEvent,
  StepCompletedEvent,
  StepStartedEvent,
  TestEvent,
} from "@autometa/events";
import { redact, redactBytes } from "@autometa/env";
import type { SimplePickle } from "@autometa/gherkin";

import { describeRunHook, failedRunHookOf } from "./view/failed-hook.js";
import { loadFeature, loadedFeatureOf, matchPickle, synthesizePickle, type LoadedFeature } from "./gherkin-source.js";
import {
  FEATURE_FAILURE_MEDIA_TYPE,
  RECORD_VERSION,
  runAttachment,
  SCENARIO_OUTCOME_MEDIA_TYPE,
  type FeatureFailureRecord,
  type ScenarioOutcomeRecord,
  type RecordAttachment,
} from "./media-types.js";
import { toDuration, toTimestamp } from "./timestamps.js";

/** A step definition the project registered, for `stepDefinition` messages. */
export interface StepDefinitionEntry {
  /** The id the executor reports as `definitionId` on step events. */
  readonly id: string;
  readonly expression: string | RegExp;
  /** Where the definition is written, relative to the project root. */
  readonly uri?: string;
  readonly line?: number;
}

/** A hook the project registered, for `hook` messages. */
export interface HookEntry {
  /** The id the executor reports as `hookId` on hook events. */
  readonly id: string;
  /** The hook's kind, for example `beforeScenario` or `afterStep`. */
  readonly kind: string;
  readonly name?: string;
  readonly uri?: string;
  readonly line?: number;
  readonly tagExpression?: string;
}

/** A custom parameter type, for `parameterType` messages. */
export interface ParameterTypeEntry {
  readonly name: string;
  readonly regularExpressions: readonly string[];
  readonly preferForRegularExpressionMatch?: boolean;
  readonly useForSnippets?: boolean;
  readonly uri?: string;
  readonly line?: number;
}

/**
 * What the project registered, known before the run starts. Optional: without it the stream has
 * no `stepDefinition` messages, and hooks are described from the events when they first run.
 */
export interface DefinitionCatalogue {
  readonly steps?: readonly StepDefinitionEntry[];
  readonly hooks?: readonly HookEntry[];
  readonly parameterTypes?: readonly ParameterTypeEntry[];
}

export interface MapperOptions {
  /** Makes the ids of messages Autometa creates. Defaults to random UUIDs. */
  readonly newId?: IdGenerator.NewId;
  /**
   * The id of `testRunStarted`: the run's id (`run.id` in a suite), so the stream and what the run wrote name the run the
   * same way. Defaults to an id the stream makes.
   */
  readonly testRunId?: string;
  /** Gives the text of a feature file, or `undefined` when it cannot be read. */
  readonly readSource: (uri: string) => string | undefined;
  /** Rewrites an absolute or host-specific path into a `uri` for definitions and hooks. */
  readonly toUri?: (path: string) => string;
  /** The `workerId` of every `testCaseStarted`, when more than one process writes. */
  readonly workerId?: string;
  /** Longest message written, in characters, for an error message. Default 16384. */
  readonly maxMessageLength?: number;
  /** Longest stack trace written, in characters. Default 32768. */
  readonly maxStackLength?: number;
  /** Called with a warning about something the mapper could not do (an unreadable feature file). */
  readonly onWarning?: (message: string) => void;
}

/**
 * A feature that failed before any of its scenarios ran, so there is no pickle to carry the failure
 * (D-63): no suite tree to run on (`AM2506`), or a feature that cannot be placed (`AM2108`).
 */
export interface FeatureFailure {
  /** The feature file, relative to the project root. */
  readonly uri: string;
  /** What went wrong. An `Error` gives the exception its type and stack trace. */
  readonly error: unknown;
  /** The diagnostic code, such as `AM2506`, when the error carries one. */
  readonly code?: string;
  /** The node the feature was placed on, when it was placed. */
  readonly node?: string;
}

export interface StartOptions {
  readonly timestamp: number;
  readonly meta: Meta;
  /** Feature files to load now, so `source`, `gherkinDocument` and `pickle` come first. */
  readonly features?: readonly string[];
  readonly catalogue?: DefinitionCatalogue;
  /** The environment (profile) the run uses, written as the run record. A host with no such thing leaves it out. */
  readonly environment?: string;
  /** The CLI's version, written in the run record when `meta` names the release instead. */
  readonly cli?: string;
  /**
   * Features that failed before their scenarios ran. Each is written as a failed `BEFORE_TEST_RUN`
   * hook, right after `testRunStarted`, with its feature loaded first so a viewer can show it.
   */
  readonly featureFailures?: readonly FeatureFailure[];
}

export interface FinishOptions {
  readonly timestamp: number;
  readonly success: boolean;
  readonly message?: string;
  /**
   * Records of the run as a whole, such as the load summary: each is written as an attachment of the test run, right
   * before `testRunFinished`. The body is written as given: redact it before.
   */
  readonly attachments?: readonly RecordAttachment[];
}

/**
 * What a worker process needs from the main process to write messages that fit its stream (D-149): the run's id, the ids of
 * the definitions the main process wrote, and the one hook a worker may have to add. Plain data, so it crosses a channel.
 */
export interface WorkerContext {
  /** The id of the main process's `testRunStarted`: every `testCase` and run hook of a worker names it. */
  readonly testRunStartedId: string;
  /** The id of the hook behind a failure that belongs to no step, so the workers that need it write the same one. */
  readonly scenarioFailureHookId: string;
  /** The ids of the step definitions the main process wrote: a test step points at one, and none is written twice. */
  readonly stepDefinitionIds: readonly string[];
  /** The hooks the main process wrote, with the part they play: a worker writes a hook that is not listed here. */
  readonly hooks: readonly { readonly id: string; readonly role: HookRole }[];
}

/**
 * A scenario a worker could not finish because the worker ended (D-150 item 1): the one that was running, which failed, or one
 * of the rest of its file, which was skipped. The main process writes them, since the worker cannot.
 */
export interface LostScenario {
  /** The feature file, relative to the project root. */
  readonly uri: string;
  /** The scenario's name. A name that matches no pickle is placed by the order of the file. */
  readonly name: string;
  /** `failed`: it was running, and `error` is why. `skipped`: it had not started, with the reason `worker-ended`. */
  readonly outcome: "failed" | "skipped";
  readonly error?: unknown;
  readonly workerId?: string;
  readonly timestamp: number;
}

/** The part of a hook event the mapper keeps. */
export type HookRole = "before-case" | "after-case" | "before-step" | "after-step" | "before-run" | "after-run";

interface ItemAttachment {
  readonly event: AttachmentEvent;
}

interface ExecutedStep {
  readonly kind: "step";
  readonly pickleStepId: string;
  startedAt: number;
  finishedAt?: number;
  status?: "passed" | "failed" | "skipped";
  durationMs?: number;
  error?: unknown;
  definitionId?: string;
  attachments: ItemAttachment[];
}

interface ExecutedHook {
  readonly kind: "hook";
  readonly role: HookRole;
  readonly hookId: string;
  /** The Autometa step id, for step hooks. */
  readonly forStep?: string;
  startedAt: number;
  finishedAt?: number;
  status?: "passed" | "failed";
  durationMs?: number;
  error?: unknown;
  attachments: ItemAttachment[];
}

type Executed = ExecutedStep | ExecutedHook;

interface ScenarioRun {
  readonly binding: Binding;
  readonly attempt: number;
  readonly startedAt: number;
  readonly items: Executed[];
  readonly attachments: ItemAttachment[];
}

interface PlannedStep {
  readonly key: string;
  readonly id: string;
  readonly step: TestStep;
}

/** What every test case of one scenario shares: the pickle it was matched with, and its steps. */
interface PickleBinding {
  readonly simple: SimplePickle;
  readonly pickle: Pickle;
  /** Maps Autometa's step id to the Cucumber pickle step id. */
  readonly stepIds: ReadonlyMap<string, string>;
}

/**
 * One test case: a scenario is one, and a repeated scenario is one for each repetition (D-131 item 6), all with the
 * scenario's pickle. A retry is another attempt of the same test case.
 */
interface Binding extends PickleBinding {
  testCaseId: string;
  attempts: number;
  /** The test steps of the current test case; rebuilt when an attempt runs a hook not seen before. */
  planned?: PlannedStep[];
  /** Every hook any attempt ran, in the order first seen. */
  readonly hooks: ExecutedHook[];
  /** The step definition each pickle step ran, from the first attempt that ran it. */
  readonly definitions: Map<string, string>;
  /** Set once an attempt failed outside every step and hook. */
  scenarioFailure: boolean;
}

interface OpenRunHook {
  readonly id: string;
  readonly hookId: string;
  readonly key: string;
}

const REASONS = new Set(["tag-filter", "skip-tag", "skip-mode", "no-steps", "worker-ended"]);

/**
 * The code at the start of the warning the mapper gives when a feature file cannot be read. Match
 * it rather than the wording. See the error codes reference.
 */
export const FEATURE_UNREADABLE_WARNING_CODE = "AM3105";

/** The key of the test step that carries a failure that belongs to no step or hook. */
const SCENARIO_FAILURE_KEY = "hook:scenario-failure";

/**
 * Maps Autometa's typed events to Cucumber Messages envelopes. It is a pure state machine: it
 * reads and writes nothing. Feed it events in the order the bus delivers them; it returns the
 * envelopes to write, in order.
 *
 * What it writes, and when:
 *
 * - `start`: `meta`, then `source`, `gherkinDocument` and `pickle` for each feature, then
 *   `stepDefinition`, `hook` and `parameterType`, then `testRunStarted`. A feature that failed before
 *   its scenarios ran (`featureFailures`) gets a `BEFORE_TEST_RUN` `hook` before `testRunStarted`, and
 *   after it `testRunHookStarted`, an Autometa `feature-failure` attachment and a `FAILED`
 *   `testRunHookFinished`. It has no test case: see the docs for why.
 * - A scenario is buffered until it completes, then written at once: `testCase`,
 *   `testCaseStarted`, for each test step `testStepStarted`, its attachments and
 *   `testStepFinished`, and `testCaseFinished`. The `testCase` message must list every test
 *   step before the case starts, and the executor only finds out which hooks ran as it runs
 *   them. When plan-time hook resolution exists, a scenario can stream as it runs.
 * - A hook that belongs to no scenario (a feature or rule hook) becomes `testRunHookStarted` and
 *   `testRunHookFinished`, written as they happen.
 * - `finish`: any scenario still open, then `testRunFinished`.
 */
export class MessagesMapper {
  private readonly newId: IdGenerator.NewId;
  /** The redactor of `@autometa/env`: every secret it knows when a message is written, with its mask. */
  private readonly redact: (text: string) => string = redact;
  private readonly maxMessageLength: number;
  private readonly maxStackLength: number;
  private readonly features = new Map<string, LoadedFeature | null>();
  private readonly claimed = new Set<string>();
  private readonly pickleBindings = new Map<string, PickleBinding>();
  /** Keyed by pickle id and, for a repeated scenario, repetition: see `bindingKey`. */
  private readonly bindings = new Map<string, Binding>();
  private readonly runs = new Map<string, ScenarioRun>();
  private readonly knownHooks = new Map<string, HookRole>();
  private readonly hookKeys = new Map<string, string>();
  private readonly openRunHooks: OpenRunHook[] = [];
  private readonly emittedStepDefinitions = new Set<string>();
  private scenarioFailureHookId: string | undefined;
  private scenarioFailureHookWritten = false;
  /** The run hooks a worker started and has not finished, by `testRunHookStarted` id: a worker that ends leaves them open. */
  private readonly workerRunHooks = new Map<string, string | undefined>();
  /** The test cases workers wrote that may still get another attempt, by id: what a retry that was lost is written against. */
  private readonly workerTestCases = new Map<string, TestCase>();
  /** The test cases workers started and have not finished, by `testCaseStarted` id. */
  private readonly workerStarts = new Map<
    string,
    {
      readonly testCaseId: string;
      readonly attempt: number;
      readonly workerId: string | undefined;
      repeat?: { readonly index: number; readonly of: number; readonly status?: string };
    }
  >();
  /** Per worker: the scenario whose attempt failed and will be retried, and the number of the attempt that follows. */
  private readonly workerRetries = new Map<string, { readonly testCase: TestCase; readonly attempt: number }>();
  /** Per worker: a repeated scenario whose repetition passed or failed for good, with the test case of that repetition and the repetition that follows. */
  private readonly workerRepeats = new Map<string, { readonly testCase: TestCase; readonly repeat: { readonly index: number; readonly of: number } }>();
  private testRunStartedId: string | undefined;
  private finished = false;

  constructor(private readonly options: MapperOptions) {
    this.newId = options.newId ?? IdGenerator.uuid();
    this.maxMessageLength = options.maxMessageLength ?? 16_384;
    this.maxStackLength = options.maxStackLength ?? 32_768;
  }

  start(options: StartOptions): Envelope[] {
    const out: Envelope[] = [{ meta: options.meta }];
    for (const uri of options.features ?? []) {
      out.push(...this.addFeature(uri));
    }
    const catalogue = options.catalogue;
    for (const definition of catalogue?.steps ?? []) {
      this.emittedStepDefinitions.add(definition.id);
      out.push({
        stepDefinition: {
          id: definition.id,
          pattern: {
            // A RegExp step is shown as /source/flags, as `autometa steps` shows it (D-100 1.2).
            source:
              definition.expression instanceof RegExp
                ? `/${definition.expression.source}/${definition.expression.flags}`
                : definition.expression,
            type:
              definition.expression instanceof RegExp
                ? StepDefinitionPatternType.REGULAR_EXPRESSION
                : StepDefinitionPatternType.CUCUMBER_EXPRESSION,
          },
          sourceReference: this.reference(definition.uri, definition.line),
        },
      });
    }
    for (const hook of catalogue?.hooks ?? []) {
      const role = roleOfKind(hook.kind, hook.kind.endsWith("Step"), !isRunKind(hook.kind));
      this.knownHooks.set(hook.id, role);
      out.push({
        hook: {
          id: hook.id,
          ...(hook.name !== undefined ? { name: this.redact(hook.name) } : {}),
          sourceReference: this.reference(hook.uri, hook.line),
          ...(hook.tagExpression !== undefined ? { tagExpression: hook.tagExpression } : {}),
          type: hookTypeOf(role),
        },
      });
    }
    for (const parameterType of catalogue?.parameterTypes ?? []) {
      out.push({
        parameterType: {
          id: this.newId(),
          name: parameterType.name,
          regularExpressions: parameterType.regularExpressions,
          preferForRegularExpressionMatch: parameterType.preferForRegularExpressionMatch ?? false,
          useForSnippets: parameterType.useForSnippets ?? true,
          ...(parameterType.uri !== undefined
            ? { sourceReference: this.reference(parameterType.uri, parameterType.line) }
            : {}),
        },
      });
    }
    const failures = (options.featureFailures ?? []).map((failure) => ({ failure, hookId: this.newId() }));
    for (const { failure, hookId } of failures) {
      // The feature's source and Gherkin document come first, so a viewer can show it with its failure.
      out.push(...this.addFeature(failure.uri));
      out.push({
        hook: {
          id: hookId,
          name: this.redact(`Feature could not run: ${failure.uri}`),
          sourceReference: this.reference(failure.uri, undefined),
          type: HookType.BEFORE_TEST_RUN,
        },
      });
    }
    this.testRunStartedId = this.options.testRunId ?? this.newId();
    out.push({ testRunStarted: { id: this.testRunStartedId, timestamp: toTimestamp(options.timestamp) } });
    if (options.environment !== undefined) {
      out.push({
        attachment: {
          ...runAttachment({
            version: RECORD_VERSION,
            environment: this.redact(options.environment),
            ...(options.cli !== undefined ? { cli: options.cli } : {}),
          }),
          contentEncoding: AttachmentContentEncoding.IDENTITY,
          testRunStartedId: this.testRunStartedId,
          timestamp: toTimestamp(options.timestamp),
        },
      });
    }
    for (const { failure, hookId } of failures) {
      out.push(...this.featureFailureEnvelopes(failure, hookId, options.timestamp));
    }
    return out;
  }

  private featureFailureEnvelopes(failure: FeatureFailure, hookId: string, timestamp: number): Envelope[] {
    const startedId = this.newId();
    const result: TestStepResult = { duration: toDuration(0), ...this.failure(failure.error) };
    const record: FeatureFailureRecord = {
      version: RECORD_VERSION,
      uri: failure.uri,
      ...(failure.code !== undefined ? { code: failure.code } : {}),
      ...(failure.node !== undefined ? { node: failure.node } : {}),
      message: result.exception?.message ?? "The feature failed before its scenarios ran.",
    };
    return [
      {
        testRunHookStarted: {
          id: startedId,
          testRunStartedId: this.testRunStartedId ?? "",
          hookId,
          ...(this.options.workerId !== undefined ? { workerId: this.options.workerId } : {}),
          timestamp: toTimestamp(timestamp),
        },
      },
      {
        attachment: {
          body: JSON.stringify(record),
          contentEncoding: AttachmentContentEncoding.IDENTITY,
          mediaType: FEATURE_FAILURE_MEDIA_TYPE,
          testRunHookStartedId: startedId,
          timestamp: toTimestamp(timestamp),
        },
      },
      { testRunHookFinished: { testRunHookStartedId: startedId, result, timestamp: toTimestamp(timestamp) } },
    ];
  }

  /** Loads a feature file once, and returns its `source`, `gherkinDocument` and `pickle` envelopes. */
  addFeature(uri: string): Envelope[] {
    if (this.features.has(uri)) {
      return [];
    }
    const text = this.options.readSource(uri);
    if (text === undefined) {
      this.features.set(uri, null);
      this.options.onWarning?.(
        `${FEATURE_UNREADABLE_WARNING_CODE}: Could not read the feature file "${uri}"; its scenarios are written without a source or Gherkin document.`
      );
      return [];
    }
    const loaded = loadFeature(uri, this.redact(text), this.newId);
    this.features.set(uri, loaded);
    return [...loaded.envelopes];
  }

  handle(event: TestEvent): Envelope[] {
    if (this.finished) {
      return [];
    }
    switch (event.type) {
      case "feature.started":
        return event.feature.uri ? this.addFeature(event.feature.uri) : [];
      case "scenario.started":
        return this.onScenarioStarted(event);
      case "scenario.completed":
        return this.onScenarioCompleted(event);
      case "step.started":
        return this.onStepStarted(event);
      case "step.completed":
        return this.onStepCompleted(event);
      case "hook.started":
        return this.onHookStarted(event);
      case "hook.completed":
        return this.onHookCompleted(event);
      case "attachment":
        return this.onAttachment(event);
      default:
        return [];
    }
  }

  finish(options: FinishOptions): Envelope[] {
    if (this.finished) {
      return [];
    }
    const out = this.closeOpen(options.timestamp);
    for (const attachment of options.attachments ?? []) {
      out.push({
        attachment: {
          ...attachment,
          contentEncoding: AttachmentContentEncoding.IDENTITY,
          ...(this.testRunStartedId ? { testRunStartedId: this.testRunStartedId } : {}),
          timestamp: toTimestamp(options.timestamp),
        },
      });
    }
    out.push({
      testRunFinished: {
        success: options.success,
        timestamp: toTimestamp(options.timestamp),
        ...(this.testRunStartedId ? { testRunStartedId: this.testRunStartedId } : {}),
        ...(options.message !== undefined ? { message: this.redact(options.message) } : {}),
      },
    });
    return out;
  }

  /** Writes any scenario still open and ends the run hooks still open, and stops the mapper: nothing more is written. */
  private closeOpen(timestamp: number): Envelope[] {
    const out: Envelope[] = [];
    for (const run of [...this.runs.values()]) {
      out.push(...this.flush(run, timestamp, undefined));
    }
    this.runs.clear();
    for (const open of this.openRunHooks.splice(0)) {
      out.push({
        testRunHookFinished: {
          testRunHookStartedId: open.id,
          result: { duration: toDuration(0), status: TestStepResultStatus.UNKNOWN },
          timestamp: toTimestamp(timestamp),
        },
      });
    }
    this.finished = true;
    return out;
  }

  // ---------------------------------------------------------------------------------------
  // Workers (D-149)

  /**
   * What a worker needs to write messages for this stream. Call it after `start`, which writes the definitions and the
   * `testRunStarted` it describes.
   */
  workerContext(): WorkerContext {
    this.scenarioFailureHookId ??= this.newId();
    return {
      testRunStartedId: this.testRunStartedId ?? "",
      scenarioFailureHookId: this.scenarioFailureHookId,
      stepDefinitionIds: [...this.emittedStepDefinitions],
      hooks: [...this.knownHooks].map(([id, role]) => ({ id, role })),
    };
  }

  /** The `source`, `gherkinDocument` and `pickle` envelopes written for a feature, to hand to the worker that runs it. */
  featureEnvelopes(uri: string): readonly Envelope[] {
    return this.features.get(uri)?.envelopes ?? [];
  }

  /**
   * Takes note of what a worker wrote, as the main process appends it: the pickles its test cases used (so a scenario that was
   * lost with a worker is matched to a pickle nothing used) and the run hooks it started and has not finished.
   */
  noteWorkerBatch(envelopes: readonly Envelope[]): void {
    for (const envelope of envelopes) {
      if (envelope.testCase) {
        this.claimed.add(envelope.testCase.pickleId);
        this.noteTestCase(envelope.testCase);
      }
      if (envelope.hook && envelope.hook.id === this.scenarioFailureHookId) {
        this.scenarioFailureHookWritten = true;
      }
      if (envelope.testCaseStarted) {
        const { id, testCaseId, attempt, workerId } = envelope.testCaseStarted;
        this.workerStarts.set(id, { testCaseId, attempt, workerId });
        // The attempt that was waiting for this worker has started: the worker has caught up with it.
        this.workerRetries.delete(workerKey(workerId));
        this.workerRepeats.delete(workerKey(workerId));
      }
      if (envelope.attachment?.mediaType === SCENARIO_OUTCOME_MEDIA_TYPE) {
        this.noteRepeat(envelope.attachment.testCaseStartedId, envelope.attachment.body);
      }
      if (envelope.testCaseFinished) {
        this.noteTestCaseFinished(envelope.testCaseFinished.testCaseStartedId, envelope.testCaseFinished.willBeRetried);
      }
      if (envelope.testRunHookStarted) {
        this.workerRunHooks.set(envelope.testRunHookStarted.id, envelope.testRunHookStarted.workerId);
      }
      if (envelope.testRunHookFinished) {
        this.workerRunHooks.delete(envelope.testRunHookFinished.testRunHookStartedId);
      }
    }
  }

  /** A scenario's test case is kept while it may be retried; a revised test case for the same pickle replaces the one before it. */
  private noteTestCase(testCase: TestCase): void {
    for (const [id, known] of this.workerTestCases) {
      if (known.pickleId === testCase.pickleId) {
        this.workerTestCases.delete(id);
      }
    }
    this.workerTestCases.set(testCase.id, testCase);
  }

  /** The repetition an outcome record names, kept with the test case that was started. */
  private noteRepeat(testCaseStartedId: string | undefined, body: string): void {
    const started = testCaseStartedId === undefined ? undefined : this.workerStarts.get(testCaseStartedId);
    if (started === undefined) {
      return;
    }
    try {
      const record = JSON.parse(body) as { status?: unknown; repeat?: { index?: unknown; of?: unknown } };
      const repeat = record.repeat;
      if (typeof repeat?.index === "number" && typeof repeat.of === "number") {
        started.repeat = { index: repeat.index, of: repeat.of, ...(typeof record.status === "string" ? { status: record.status } : {}) };
      }
    } catch {
      // A record that is not JSON says nothing about a repetition.
    }
  }

  private noteTestCaseFinished(testCaseStartedId: string, willBeRetried: boolean): void {
    const started = this.workerStarts.get(testCaseStartedId);
    this.workerStarts.delete(testCaseStartedId);
    if (started === undefined) {
      return;
    }
    const testCase = this.workerTestCases.get(started.testCaseId);
    if (willBeRetried && testCase !== undefined) {
      this.workerRetries.set(workerKey(started.workerId), { testCase, attempt: started.attempt + 1 });
      return;
    }
    this.workerTestCases.delete(started.testCaseId);
    // A repetition that is not the last: the worker goes on to the next one, and a worker that ends there lost that one. A
    // repetition that ended skipped or pending ended the repetition (`endsRepeating` of the executor): the worker goes on to
    // another scenario, so nothing is tracked and a worker that ends there lost that scenario.
    if (testCase !== undefined && started.repeat !== undefined && started.repeat.index + 1 < started.repeat.of && !endsRepetition(started.repeat.status)) {
      this.workerRepeats.set(workerKey(started.workerId), { testCase, repeat: { index: started.repeat.index + 1, of: started.repeat.of } });
    }
  }

  /**
   * What a worker that ended leaves out of the stream (D-150): the scenarios it lost, in the order they are given, and an end
   * for every run hook it started and never finished, as failed with `error`. The scenario that was running is a test case
   * whose steps did not run and whose last test step is the failure; the rest of the file are test cases of skipped steps with
   * the outcome record `worker-ended`. Each is matched to the first pickle of its feature that no test case used.
   */
  lostWorkerEnvelopes(lost: readonly LostScenario[], hooks: { readonly workerId?: string; readonly timestamp: number; readonly error: unknown }): Envelope[] {
    const out: Envelope[] = [];
    for (const scenario of lost) {
      out.push(...this.lostScenario(scenario));
    }
    this.workerRetries.delete(workerKey(hooks.workerId));
    this.workerRepeats.delete(workerKey(hooks.workerId));
    for (const [id, workerId] of [...this.workerRunHooks]) {
      if (workerId === hooks.workerId) {
        this.workerRunHooks.delete(id);
        out.push({
          testRunHookFinished: {
            testRunHookStartedId: id,
            result: { duration: toDuration(0), ...this.failure(hooks.error) },
            timestamp: toTimestamp(hooks.timestamp),
          },
        });
      }
    }
    return out;
  }

  private lostScenario(scenario: LostScenario): Envelope[] {
    const retry = scenario.outcome === "failed" ? this.workerRetries.get(workerKey(scenario.workerId)) : undefined;
    if (retry !== undefined) {
      this.workerRetries.delete(workerKey(scenario.workerId));
      return this.lostRetry(scenario, retry);
    }
    const repeat = scenario.outcome === "failed" ? this.workerRepeats.get(workerKey(scenario.workerId)) : undefined;
    if (repeat !== undefined) {
      this.workerRepeats.delete(workerKey(scenario.workerId));
      return this.lostRepetition(scenario, repeat);
    }
    const out = this.addFeature(scenario.uri);
    const feature = this.features.get(scenario.uri);
    const name = this.redact(scenario.name);
    const unused = (feature?.pickles ?? []).filter((candidate) => !this.claimed.has(candidate.id));
    let pickle = unused.find((candidate) => candidate.name === name) ?? unused[0];
    if (pickle === undefined) {
      // The feature has no pickle left, or could not be read: the scenario gets one of its own, with no steps to show.
      pickle = { id: this.newId(), uri: scenario.uri, name, language: "en", steps: [], tags: [], astNodeIds: [] };
      out.push({ pickle });
    }
    this.claimed.add(pickle.id);
    const failed = scenario.outcome === "failed";
    const steps: TestStep[] = pickle.steps.map((step) => ({ id: this.newId(), pickleStepId: step.id }));
    const failureStep = failed ? { id: this.newId(), hookId: this.scenarioFailureHook(out) } : undefined;
    const testCase: TestCase = {
      id: this.newId(),
      pickleId: pickle.id,
      testSteps: [...steps, ...(failureStep ? [failureStep] : [])],
      ...(this.testRunStartedId ? { testRunStartedId: this.testRunStartedId } : {}),
    };
    out.push({ testCase });
    out.push(...this.lostAttempt(scenario, testCase, 0, failureStep?.id));
    return out;
  }

  /**
   * The scenario a worker was retrying when it ended: another attempt of the test case its failed attempt was written for, so
   * the first attempt that `willBeRetried` has the attempt it was waiting for, failed with the worker's error. A test case that
   * has no step for the failure gets a revised one, as a later attempt that ran a new hook does.
   */
  private lostRetry(scenario: LostScenario, retry: { readonly testCase: TestCase; readonly attempt: number }): Envelope[] {
    const out: Envelope[] = [];
    const failureHookId = this.scenarioFailureHook(out);
    let testCase = retry.testCase;
    let failureStep = testCase.testSteps.find((step) => step.hookId === failureHookId);
    if (failureStep === undefined) {
      const steps: TestStep[] = testCase.testSteps.map((step) => ({ ...step, id: this.newId() }));
      failureStep = { id: this.newId(), hookId: failureHookId };
      testCase = { ...testCase, id: this.newId(), testSteps: [...steps, failureStep] };
      out.push({ testCase });
    }
    out.push(...this.lostAttempt(scenario, testCase, retry.attempt, failureStep.id));
    return out;
  }

  /**
   * The repetition of a repeated scenario a worker was running when it ended: a test case of its own, as every repetition has
   * (D-131 item 6), for the pickle the earlier repetitions used, with the steps of the one before it and the failure's.
   */
  private lostRepetition(scenario: LostScenario, repeat: { readonly testCase: TestCase; readonly repeat: { readonly index: number; readonly of: number } }): Envelope[] {
    const out: Envelope[] = [];
    const failureHookId = this.scenarioFailureHook(out);
    const steps: TestStep[] = repeat.testCase.testSteps.filter((step) => step.hookId !== failureHookId).map((step) => ({ ...step, id: this.newId() }));
    const failureStep: TestStep = { id: this.newId(), hookId: failureHookId };
    const testCase: TestCase = { ...repeat.testCase, id: this.newId(), testSteps: [...steps, failureStep] };
    out.push({ testCase });
    const record: ScenarioOutcomeRecord = { version: RECORD_VERSION, status: "failed", repeat: repeat.repeat };
    out.push(...this.lostAttempt(scenario, testCase, 0, failureStep.id, record));
    return out;
  }

  /**
   * One attempt of a test case that did not run: every step skipped, but for the failure step, if there is one, which carries
   * the worker's error. A scenario that was never started also says why, in the outcome record.
   */
  private lostAttempt(scenario: LostScenario, testCase: TestCase, attempt: number, failureStepId: string | undefined, record?: ScenarioOutcomeRecord): Envelope[] {
    const out: Envelope[] = [];
    const testCaseStartedId = this.newId();
    const timestamp = toTimestamp(scenario.timestamp);
    out.push({
      testCaseStarted: {
        attempt,
        id: testCaseStartedId,
        testCaseId: testCase.id,
        ...(scenario.workerId !== undefined ? { workerId: scenario.workerId } : {}),
        timestamp,
      },
    });
    const outcome: ScenarioOutcomeRecord | undefined = record ?? (scenario.outcome === "skipped" ? { version: RECORD_VERSION, status: "skipped", reason: "worker-ended" } : undefined);
    if (outcome !== undefined) {
      out.push({
        attachment: {
          body: JSON.stringify(outcome),
          contentEncoding: AttachmentContentEncoding.IDENTITY,
          mediaType: SCENARIO_OUTCOME_MEDIA_TYPE,
          testCaseStartedId,
          timestamp,
        },
      });
    }
    for (const step of testCase.testSteps) {
      out.push({ testStepStarted: { testCaseStartedId, testStepId: step.id, timestamp } });
      out.push({
        testStepFinished: {
          testCaseStartedId,
          testStepId: step.id,
          testStepResult: step.id === failureStepId ? this.scenarioFailureResult({ error: scenario.error }) : { duration: toDuration(0), status: TestStepResultStatus.SKIPPED },
          timestamp,
        },
      });
    }
    out.push({ testCaseFinished: { testCaseStartedId, timestamp, willBeRetried: false } });
    return out;
  }

  /**
   * Makes this a worker's mapper: the run it belongs to, the definitions the main process wrote and the hook it shares are
   * given, not made. Nothing is written for any of them. Pair it with `adoptFeature` for each feature file the worker runs.
   */
  startWorker(context: WorkerContext): void {
    this.testRunStartedId = context.testRunStartedId;
    this.scenarioFailureHookId = context.scenarioFailureHookId;
    for (const id of context.stepDefinitionIds) {
      this.emittedStepDefinitions.add(id);
    }
    for (const hook of context.hooks) {
      this.knownHooks.set(hook.id, hook.role);
    }
  }

  /**
   * Takes a feature as the main process wrote it, so the pickles a scenario is matched with are the ones in the stream. Given
   * no envelopes (the main process could not read the file), the feature is as unreadable here as it was there: its scenarios
   * get pickles of their own.
   */
  adoptFeature(uri: string, envelopes: readonly Envelope[]): void {
    if (!this.features.has(uri)) {
      this.features.set(uri, envelopes.length > 0 ? loadedFeatureOf(uri, envelopes) : null);
    }
  }

  /**
   * A worker's end: any scenario still open, and the run hooks still open, are written. No `testRunFinished`: the run
   * ends once, in the main process.
   */
  finishWorker(options: { readonly timestamp: number }): Envelope[] {
    return this.finished ? [] : this.closeOpen(options.timestamp);
  }

  // ---------------------------------------------------------------------------------------
  // Scenarios

  private onScenarioStarted(event: ScenarioStartedEvent): Envelope[] {
    const out = this.ensureFeatureOf(event.pickle);
    this.openRun(event.pickle, event.timestamp, out, repetitionOf(event.metadata?.repeat));
    return out;
  }

  private onScenarioCompleted(event: ScenarioCompletedEvent): Envelope[] {
    const out: Envelope[] = [];
    const run = this.runs.get(event.pickle.id) ?? this.openRun(event.pickle, event.timestamp, out);
    this.runs.delete(event.pickle.id);
    out.push(...this.flush(run, event.timestamp, event));
    return out;
  }

  private openRun(pickle: SimplePickle, timestamp: number, out: Envelope[], repetition?: number): ScenarioRun {
    const existing = this.runs.get(pickle.id);
    if (existing) {
      return existing;
    }
    const key = bindingKey(pickle.id, repetition);
    let binding = this.bindings.get(key);
    if (!binding) {
      binding = this.bind(this.pickleBindingOf(pickle, out));
      this.bindings.set(key, binding);
    }
    const run: ScenarioRun = {
      binding,
      attempt: binding.attempts,
      startedAt: timestamp,
      items: [],
      attachments: [],
    };
    binding.attempts += 1;
    this.runs.set(pickle.id, run);
    return run;
  }

  private ensureFeatureOf(pickle: SimplePickle): Envelope[] {
    return pickle.uri ? this.addFeature(pickle.uri) : [];
  }

  /** The pickle a scenario is matched with, once, whatever the number of times it is repeated. */
  private pickleBindingOf(simple: SimplePickle, out: Envelope[]): PickleBinding {
    const known = this.pickleBindings.get(simple.id);
    if (known) {
      return known;
    }
    const bound = this.matchPickleOf(simple, out);
    this.pickleBindings.set(simple.id, bound);
    return bound;
  }

  private matchPickleOf(simple: SimplePickle, out: Envelope[]): PickleBinding {
    const uri = simple.uri ?? simple.feature.uri;
    if (uri) {
      out.push(...this.addFeature(uri));
    }
    const feature = uri ? this.features.get(uri) : undefined;
    let pickle = feature ? matchPickle(feature, simple, this.claimed, this.redact) : undefined;
    if (pickle) {
      this.claimed.add(pickle.id);
    } else {
      pickle = synthesizePickle(simple, uri ?? "", this.newId, this.redact);
      out.push({ pickle });
    }
    const stepIds = new Map<string, string>();
    simple.steps.forEach((step, index) => {
      const cucumberStep = pickle?.steps[index];
      if (cucumberStep) {
        stepIds.set(step.id, cucumberStep.id);
      }
    });
    return { simple, pickle, stepIds };
  }

  private bind(shared: PickleBinding): Binding {
    return {
      ...shared,
      testCaseId: this.newId(),
      attempts: 0,
      hooks: [],
      definitions: new Map(),
      scenarioFailure: false,
    };
  }

  private runOf(pickle: SimplePickle | undefined, timestamp: number): { run: ScenarioRun; out: Envelope[] } | undefined {
    if (!pickle) {
      return undefined;
    }
    const out: Envelope[] = [];
    const run = this.runs.get(pickle.id) ?? this.openRun(pickle, timestamp, out);
    return { run, out };
  }

  // ---------------------------------------------------------------------------------------
  // Steps

  private onStepStarted(event: StepStartedEvent): Envelope[] {
    const found = this.runOf(event.pickle, event.timestamp);
    if (!found) {
      return [];
    }
    const pickleStepId = found.run.binding.stepIds.get(event.step.id);
    if (pickleStepId === undefined) {
      return found.out;
    }
    const definitionId = event.metadata?.definitionId;
    found.run.items.push({
      kind: "step",
      pickleStepId,
      startedAt: event.timestamp,
      attachments: [],
      ...(typeof definitionId === "string" ? { definitionId } : {}),
    });
    return found.out;
  }

  private onStepCompleted(event: StepCompletedEvent): Envelope[] {
    const found = this.runOf(event.pickle, event.timestamp);
    if (!found) {
      return [];
    }
    const pickleStepId = found.run.binding.stepIds.get(event.step.id);
    const item = [...found.run.items]
      .reverse()
      .find((candidate): candidate is ExecutedStep => candidate.kind === "step" && candidate.pickleStepId === pickleStepId);
    if (item) {
      item.finishedAt = event.timestamp;
      item.status = event.metadata?.status ?? "passed";
      item.durationMs = event.metadata?.durationMs ?? 0;
      if (event.metadata?.error !== undefined) {
        item.error = event.metadata.error;
      }
      const definitionId = event.metadata?.definitionId;
      if (typeof definitionId === "string") {
        item.definitionId = definitionId;
      }
    }
    return found.out;
  }

  // ---------------------------------------------------------------------------------------
  // Hooks

  private hookIdOf(event: HookEvent): string {
    const given = event.metadata?.hookId;
    if (typeof given === "string") {
      return given;
    }
    const descriptor = event.hook;
    const key = `${descriptor.kind}|${descriptor.name ?? ""}|${descriptor.source ?? ""}`;
    let id = this.hookKeys.get(key);
    if (id === undefined) {
      id = this.newId();
      this.hookKeys.set(key, id);
    }
    return id;
  }

  private describeHook(event: HookEvent): { role: HookRole; hookId: string; pickle?: SimplePickle } {
    const descriptor = event.hook;
    const pickle = descriptor.pickle ?? event.pickle;
    const role = roleOfKind(descriptor.kind, descriptor.step !== undefined, pickle !== undefined);
    return { role, hookId: this.hookIdOf(event), ...(pickle ? { pickle } : {}) };
  }

  /** Writes the `hook` message the first time a hook is seen without a catalogue entry. */
  private ensureHook(event: HookEvent, hookId: string, role: HookRole): Envelope[] {
    if (this.knownHooks.has(hookId)) {
      return [];
    }
    this.knownHooks.set(hookId, role);
    const descriptor = event.hook;
    const location = parseSourceReference(descriptor.source);
    const name = descriptor.name ?? (role === "before-run" || role === "after-run" ? descriptor.kind : undefined);
    return [
      {
        hook: {
          id: hookId,
          ...(name !== undefined ? { name: this.redact(name) } : {}),
          sourceReference: this.reference(location?.uri, location?.line),
          type: hookTypeOf(role),
        },
      },
    ];
  }

  private onHookStarted(event: HookEvent): Envelope[] {
    const { role, hookId, pickle } = this.describeHook(event);
    const out = this.ensureHook(event, hookId, role);
    if (!pickle) {
      const id = this.newId();
      this.openRunHooks.push({ id, hookId, key: runHookKey(hookId, event.hook) });
      out.push({
        testRunHookStarted: {
          id,
          testRunStartedId: this.testRunStartedId ?? "",
          hookId,
          ...(this.options.workerId !== undefined ? { workerId: this.options.workerId } : {}),
          timestamp: toTimestamp(event.timestamp),
        },
      });
      return out;
    }
    const found = this.runOf(pickle, event.timestamp);
    if (!found) {
      return out;
    }
    found.run.items.push({
      kind: "hook",
      role,
      hookId,
      ...(event.hook.step ? { forStep: event.hook.step.id } : {}),
      startedAt: event.timestamp,
      attachments: [],
    });
    return [...out, ...found.out];
  }

  private onHookCompleted(event: HookEvent): Envelope[] {
    const { hookId, role, pickle } = this.describeHook(event);
    const metadata = event.metadata;
    if (!pickle) {
      const key = runHookKey(hookId, event.hook);
      const index = this.openRunHooks.findIndex((open) => open.key === key);
      const open = index >= 0 ? this.openRunHooks.splice(index, 1)[0] : undefined;
      if (!open) {
        return [];
      }
      return [
        {
          testRunHookFinished: {
            testRunHookStartedId: open.id,
            result: this.hookResult(metadata?.status, metadata?.durationMs, metadata?.error),
            timestamp: toTimestamp(event.timestamp),
          },
        },
      ];
    }
    const run = this.runs.get(pickle.id);
    const item = run
      ? [...run.items]
          .reverse()
          .find(
            (candidate): candidate is ExecutedHook =>
              candidate.kind === "hook" &&
              candidate.hookId === hookId &&
              candidate.role === role &&
              candidate.forStep === event.hook.step?.id &&
              candidate.finishedAt === undefined
          )
      : undefined;
    if (item) {
      item.finishedAt = event.timestamp;
      item.status = metadata?.status ?? "passed";
      item.durationMs = metadata?.durationMs ?? 0;
      if (metadata?.error !== undefined) {
        item.error = metadata.error;
      }
    }
    return [];
  }

  // ---------------------------------------------------------------------------------------
  // Attachments

  private onAttachment(event: AttachmentEvent): Envelope[] {
    const attachment: ItemAttachment = { event };
    const hookId = typeof event.metadata?.hookId === "string" ? event.metadata.hookId : undefined;
    if (event.hook && !event.pickle) {
      // A run-level hook: attach to the open run hook with that id.
      const key = hookId === undefined ? undefined : runHookKey(hookId, event.hook);
      const open = [...this.openRunHooks].reverse().find((candidate) => candidate.key === key);
      return [
        {
          attachment: {
            ...this.attachmentBody(event),
            ...(open ? { testRunHookStartedId: open.id } : this.testRunStartedId ? { testRunStartedId: this.testRunStartedId } : {}),
            timestamp: toTimestamp(event.timestamp),
          },
        },
      ];
    }
    const found = this.runOf(event.pickle, event.timestamp);
    if (!found) {
      return [];
    }
    const { run } = found;
    if (event.hook) {
      const target = [...run.items]
        .reverse()
        .find(
          (candidate): candidate is ExecutedHook =>
            candidate.kind === "hook" && candidate.hookId === hookId && candidate.finishedAt === undefined
        );
      (target ?? run).attachments.push(attachment);
    } else if (event.step) {
      const pickleStepId = run.binding.stepIds.get(event.step.id);
      const target = [...run.items]
        .reverse()
        .find((candidate): candidate is ExecutedStep => candidate.kind === "step" && candidate.pickleStepId === pickleStepId);
      (target ?? run).attachments.push(attachment);
    } else {
      run.attachments.push(attachment);
    }
    return found.out;
  }

  private outcomeOf(completed: ScenarioCompletedEvent | undefined): ScenarioOutcomeRecord | undefined {
    const record = this.statusAndRepeatOf(completed);
    const quarantine = completed?.metadata?.outcome?.quarantine;
    if (quarantine === undefined) {
      return record;
    }
    // A quarantine entry that matched the scenario (D-129): whether it held a failure or has nothing left to hold, which
    // Messages alone cannot say. The steps keep their own statuses; the run's verdict is the exit code's.
    const status = completed?.metadata?.status ?? completed?.metadata?.outcome?.status;
    const base: ScenarioOutcomeRecord | undefined = record ?? (status !== undefined ? { version: RECORD_VERSION, status } : undefined);
    if (base === undefined) {
      return undefined;
    }
    return {
      ...base,
      quarantine: {
        state: quarantine.state,
        reason: this.redact(quarantine.reason),
        owner: this.redact(quarantine.owner),
        since: quarantine.since,
        ...(quarantine.expires !== undefined ? { expires: quarantine.expires } : {}),
        ...(quarantine.issue !== undefined ? { issue: this.redact(quarantine.issue) } : {}),
      },
    };
  }

  /** The record for a status or a repeat, without a quarantine entry's part of it. */
  private statusAndRepeatOf(completed: ScenarioCompletedEvent | undefined): ScenarioOutcomeRecord | undefined {
    const metadata = completed?.metadata;
    if (metadata?.repeat !== undefined) {
      return this.repetitionOutcomeOf(metadata, metadata.repeat);
    }
    const outcome = metadata?.outcome;
    // A pass after an earlier attempt failed: Messages shows the failed attempt and the passed one (a retry), and the
    // record says the scenario is flaky and how many attempts it took.
    if (metadata?.status === "passed" && outcome?.flaky === true) {
      return { version: RECORD_VERSION, status: "passed", attempts: outcome.attempts, flaky: true };
    }
    return this.statusRecordOf(metadata);
  }

  /**
   * The record of a repetition's test case (D-131 item 6): written on the repetition's last attempt, whatever its status,
   * with which repetition it is. A repetition that needed a retry says so, as a flaky scenario does. The scenario's last
   * repetition also has the counts, from the outcome the executor reports with it. The `status` is the repetition's own:
   * the scenario's verdict is the counts read with the rule that every repetition must pass.
   */
  private repetitionOutcomeOf(
    metadata: NonNullable<ScenarioCompletedEvent["metadata"]>,
    repeat: { readonly index: number; readonly of: number }
  ): ScenarioOutcomeRecord | undefined {
    if (metadata.willBeRetried === true) {
      return undefined;
    }
    const status = metadata.status ?? metadata.outcome?.status;
    if (status === undefined) {
      return undefined;
    }
    const attempt = attemptOf(metadata, 0);
    const counts = metadata.outcome?.repeat;
    const base = this.statusRecordOf(metadata) ?? { version: RECORD_VERSION, status };
    return {
      ...base,
      ...(status === "passed" && attempt > 0 ? { attempts: attempt + 1, flaky: true as const } : {}),
      repeat: {
        index: repeat.index,
        of: repeat.of,
        ...(counts ? { passed: counts.passed, failed: counts.failed, other: counts.other } : {}),
      },
    };
  }

  /** The record for a status that Messages cannot say alone: a skip with a reason, a pending scenario, no verdict. */
  private statusRecordOf(metadata: ScenarioCompletedEvent["metadata"]): ScenarioOutcomeRecord | undefined {
    if (metadata?.status === "skipped" && metadata.reason !== undefined && REASONS.has(metadata.reason)) {
      return { version: RECORD_VERSION, status: "skipped", reason: metadata.reason };
    }
    const status = metadata?.status;
    // Messages has no status for these: the step that ended the scenario is FAILED, and the record says which one.
    if (status === "pending" || status === "inconclusive" || status === "judge-error" || status === "budget-exceeded") {
      const reason = pendingReasonOf(metadata);
      return {
        version: RECORD_VERSION,
        status,
        ...(reason !== undefined ? { reason: this.redact(reason) } : {}),
      };
    }
    return undefined;
  }

  /** A base64 body with its secrets masked, searched as bytes (`redactBytes`): the body is the same string when nothing changed. */
  private redactBase64(body: string): string {
    const bytes = new Uint8Array(Buffer.from(body, "base64"));
    const masked = redactBytes(bytes);
    return masked === bytes ? body : Buffer.from(masked).toString("base64");
  }

  private attachmentBody(event: AttachmentEvent): Pick<Attachment, "body" | "contentEncoding" | "mediaType" | "fileName"> {
    const fileName = event.fileName ?? event.name;
    return {
      body: event.encoding === "base64" ? this.redactBase64(event.body) : this.redact(event.body),
      contentEncoding:
        event.encoding === "base64" ? AttachmentContentEncoding.BASE64 : AttachmentContentEncoding.IDENTITY,
      mediaType: event.mediaType,
      ...(fileName !== undefined ? { fileName: this.redact(fileName) } : {}),
    };
  }

  // ---------------------------------------------------------------------------------------
  // Writing a finished scenario

  private flush(run: ScenarioRun, completedAt: number, completed: ScenarioCompletedEvent | undefined): Envelope[] {
    const { binding } = run;
    const out: Envelope[] = [];
    const scenarioStatus = completed?.metadata?.status;
    const outerError = this.outerFailureOf(run, completed);
    const previous = binding.planned;
    let planned = this.plan(run, outerError !== undefined, out);
    if (previous !== undefined && samePlan(previous, planned)) {
      // An unchanged plan keeps the test case, and so its test step ids, that was written.
      planned = previous;
    } else {
      if (previous !== undefined) {
        // A later attempt ran a hook the earlier ones never reached: it gets a revised test case.
        binding.testCaseId = this.newId();
      }
      binding.planned = planned;
      out.push({
        testCase: {
          id: binding.testCaseId,
          pickleId: binding.pickle.id,
          testSteps: planned.map((entry) => entry.step),
          ...(this.testRunStartedId ? { testRunStartedId: this.testRunStartedId } : {}),
        },
      });
    }
    const testCaseStartedId = this.newId();
    const clock = new MonotonicClock(run.startedAt);
    out.push({
      testCaseStarted: {
        // The executor numbers its own attempts when it retries; counted here when it does not say.
        attempt: attemptOf(completed?.metadata, run.attempt),
        id: testCaseStartedId,
        testCaseId: binding.testCaseId,
        ...(this.options.workerId !== undefined ? { workerId: this.options.workerId } : {}),
        timestamp: toTimestamp(clock.at(run.startedAt)),
      },
    });
    const outcome = this.outcomeOf(completed);
    if (outcome) {
      out.push({
        attachment: {
          body: JSON.stringify(outcome),
          contentEncoding: AttachmentContentEncoding.IDENTITY,
          mediaType: SCENARIO_OUTCOME_MEDIA_TYPE,
          testCaseStartedId,
          timestamp: toTimestamp(clock.at(run.startedAt)),
        },
      });
    }
    // Attachments made outside any step or hook go where they happened: before the first test
    // step that started later, or at the end.
    const scenarioLevel = [...run.attachments].sort((a, b) => a.event.timestamp - b.event.timestamp);
    const flushScenarioLevel = (before: number): void => {
      while (scenarioLevel.length > 0 && (scenarioLevel[0]?.event.timestamp ?? Infinity) <= before) {
        const attachment = scenarioLevel.shift();
        if (attachment) {
          out.push({
            attachment: {
              ...this.attachmentBody(attachment.event),
              testCaseStartedId,
              timestamp: toTimestamp(clock.at(attachment.event.timestamp)),
            },
          });
        }
      }
    };
    const pendingItem =
      scenarioStatus === "pending"
        ? run.items.find((candidate): candidate is ExecutedStep => candidate.kind === "step" && candidate.status === "skipped")
        : undefined;
    for (const entry of planned) {
      const item = findItem(run, entry.key);
      const startedAt = item?.startedAt ?? completedAt;
      flushScenarioLevel(startedAt);
      const startTimestamp = clock.at(startedAt);
      out.push({
        testStepStarted: {
          testCaseStartedId,
          testStepId: entry.id,
          timestamp: toTimestamp(startTimestamp),
        },
      });
      for (const attachment of item?.attachments ?? []) {
        out.push({
          attachment: {
            ...this.attachmentBody(attachment.event),
            testCaseStartedId,
            testStepId: entry.id,
            timestamp: toTimestamp(clock.at(attachment.event.timestamp)),
          },
        });
      }
      const finishedAt =
        item?.finishedAt !== undefined
          ? Math.min(item.finishedAt, startedAt + (item.durationMs ?? 0))
          : startedAt;
      out.push({
        testStepFinished: {
          testCaseStartedId,
          testStepId: entry.id,
          testStepResult:
            entry.key === SCENARIO_FAILURE_KEY
              ? this.scenarioFailureResult(outerError)
              : this.resultOf(item, item !== undefined && item === pendingItem, completed),
          timestamp: toTimestamp(clock.at(Math.max(finishedAt, startedAt))),
        },
      });
    }
    flushScenarioLevel(Infinity);
    out.push({
      testCaseFinished: {
        testCaseStartedId,
        timestamp: toTimestamp(clock.at(completedAt)),
        willBeRetried: completed?.metadata?.willBeRetried === true,
      },
    });
    return out;
  }

  /**
   * The failure of a scenario that no failed step or hook accounts for, for example a world that
   * would not dispose or would not build. Reported on a synthetic hook step, so the scenario reads
   * as failed.
   */
  private outerFailureOf(
    run: ScenarioRun,
    completed: ScenarioCompletedEvent | undefined
  ): { readonly error: unknown } | undefined {
    const metadata = completed?.metadata;
    if (metadata?.error === undefined || metadata.status === "pending") {
      return undefined;
    }
    return run.items.some((item) => item.status === "failed") ? undefined : { error: metadata.error };
  }

  private scenarioFailureResult(outer: { readonly error: unknown } | undefined): TestStepResult {
    return outer
      ? { duration: toDuration(0), ...this.failure(outer.error) }
      : { duration: toDuration(0), status: TestStepResultStatus.SKIPPED };
  }

  /**
   * Decides the test steps of a test case from what ran: the hooks and step definitions of every
   * attempt so far, so a hook that only a later attempt reached is not lost.
   */
  private plan(run: ScenarioRun, outerFailure: boolean, out: Envelope[]): PlannedStep[] {
    const { binding } = run;
    const planned: PlannedStep[] = [];
    const add = (key: string, step: Omit<TestStep, "id">): void => {
      const id = this.newId();
      planned.push({ key, id, step: { id, ...step } });
    };
    for (const item of run.items) {
      if (item.kind === "hook" && !binding.hooks.some((known) => hookKey(known) === hookKey(item))) {
        binding.hooks.push(item);
      }
      if (item.kind === "step" && item.definitionId !== undefined && !binding.definitions.has(item.pickleStepId)) {
        binding.definitions.set(item.pickleStepId, item.definitionId);
      }
    }
    if (outerFailure) {
      binding.scenarioFailure = true;
    }
    const hooksOf = (role: HookRole, forStep?: string): ExecutedHook[] =>
      binding.hooks.filter((hook) => hook.role === role && hook.forStep === forStep);
    for (const hook of hooksOf("before-case")) {
      add(hookKey(hook), { hookId: hook.hookId });
    }
    for (const step of binding.simple.steps) {
      const pickleStepId = binding.stepIds.get(step.id);
      if (pickleStepId === undefined) {
        continue;
      }
      for (const hook of hooksOf("before-step", step.id)) {
        add(hookKey(hook), { hookId: hook.hookId });
      }
      const definitionId = binding.definitions.get(pickleStepId);
      add(`step:${pickleStepId}`, {
        pickleStepId,
        ...(definitionId !== undefined && this.emittedStepDefinitions.has(definitionId)
          ? { stepDefinitionIds: [definitionId] }
          : {}),
      });
      for (const hook of hooksOf("after-step", step.id)) {
        add(hookKey(hook), { hookId: hook.hookId });
      }
    }
    for (const hook of hooksOf("after-case")) {
      add(hookKey(hook), { hookId: hook.hookId });
    }
    if (binding.scenarioFailure) {
      add(SCENARIO_FAILURE_KEY, { hookId: this.scenarioFailureHook(out) });
    }
    return planned;
  }

  /** The hook behind the synthetic step, written the first time it is needed. */
  private scenarioFailureHook(out: Envelope[]): string {
    this.scenarioFailureHookId ??= this.newId();
    if (!this.scenarioFailureHookWritten) {
      this.scenarioFailureHookWritten = true;
      out.push({
        hook: {
          id: this.scenarioFailureHookId,
          name: "scenario lifecycle",
          sourceReference: {},
          type: HookType.AFTER_TEST_CASE,
        },
      });
    }
    return this.scenarioFailureHookId;
  }

  private resultOf(
    item: Executed | undefined,
    isPendingStep: boolean,
    completed: ScenarioCompletedEvent | undefined
  ): TestStepResult {
    if (!item || item.status === undefined) {
      return {
        duration: toDuration(0),
        status: item ? TestStepResultStatus.UNKNOWN : TestStepResultStatus.SKIPPED,
      };
    }
    const duration = toDuration(item.durationMs ?? 0);
    if (item.status === "passed") {
      return { duration, status: TestStepResultStatus.PASSED };
    }
    if (item.status === "skipped") {
      // Only the step that raised Pending is pending; the ones after it never ran.
      if (isPendingStep) {
        const reason = pendingReasonOf(completed?.metadata);
        return {
          duration,
          status: TestStepResultStatus.PENDING,
          ...(reason !== undefined ? { message: this.redact(reason) } : {}),
        };
      }
      return { duration, status: TestStepResultStatus.SKIPPED };
    }
    return { duration, ...this.failure(item.error) };
  }

  private hookResult(status: string | undefined, durationMs: number | undefined, error: unknown): TestStepResult {
    const duration = toDuration(durationMs ?? 0);
    if (status === "failed") {
      return { duration, ...this.failure(error) };
    }
    return { duration, status: status === "passed" ? TestStepResultStatus.PASSED : TestStepResultStatus.UNKNOWN };
  }

  private failure(error: unknown): Pick<TestStepResult, "status" | "message" | "exception"> {
    if (error === undefined) {
      return { status: TestStepResultStatus.FAILED };
    }
    const type = error instanceof Error ? error.name || error.constructor.name : typeof error;
    const message = this.bound(this.redact(error instanceof Error ? error.message : String(error)), this.maxMessageLength);
    const stackTrace =
      error instanceof Error && error.stack
        ? this.bound(this.redact(error.stack), this.maxStackLength)
        : undefined;
    // A `BeforeRun` or `BeforeAll` hook is named in front of what it threw, as a step is by its pickle step.
    const hook = failedRunHookOf(error);
    const named = hook === undefined ? "" : `${this.redact(describeRunHook(hook))} failed\n`;
    return {
      status: TestStepResultStatus.FAILED,
      message: `${named}${stackTrace ?? message}`,
      exception: { type, message, ...(stackTrace !== undefined ? { stackTrace } : {}) },
    };
  }

  private bound(text: string, limit: number): string {
    return text.length <= limit ? text : `${text.slice(0, limit)}\n[truncated ${text.length - limit} characters]`;
  }

  private reference(uri: string | undefined, line: number | undefined): SourceReference {
    const mapped = uri === undefined ? undefined : this.options.toUri ? this.options.toUri(uri) : uri;
    return {
      ...(mapped !== undefined ? { uri: mapped } : {}),
      ...(line !== undefined ? { location: { line } } : {}),
    };
  }
}

// -------------------------------------------------------------------------------------------
// Helpers

/** Keeps the timestamps of one test case from going backwards. */
class MonotonicClock {
  private last: number;

  constructor(start: number) {
    this.last = start;
  }

  at(milliseconds: number): number {
    this.last = Math.max(this.last, milliseconds);
    return this.last;
  }
}

function isRunKind(kind: string): boolean {
  return kind.endsWith("Feature") || kind.endsWith("Rule") || kind === "setup" || kind === "teardown" || kind === "custom";
}

function isAfterKind(kind: string): boolean {
  return kind.startsWith("after") || kind === "teardown";
}

function roleOfKind(kind: string, hasStep: boolean, hasPickle: boolean): HookRole {
  const after = isAfterKind(kind);
  if (!hasPickle) {
    return after ? "after-run" : "before-run";
  }
  if (hasStep) {
    return after ? "after-step" : "before-step";
  }
  return after ? "after-case" : "before-case";
}

function hookTypeOf(role: HookRole): HookType {
  switch (role) {
    case "before-run":
      return HookType.BEFORE_TEST_RUN;
    case "after-run":
      return HookType.AFTER_TEST_RUN;
    case "before-case":
      return HookType.BEFORE_TEST_CASE;
    case "after-case":
      return HookType.AFTER_TEST_CASE;
    case "before-step":
      return HookType.BEFORE_TEST_STEP;
    case "after-step":
      return HookType.AFTER_TEST_STEP;
  }
}

function runHookKey(hookId: string, descriptor: HookDescriptor): string {
  return `${hookId}|${descriptor.feature?.id ?? ""}|${descriptor.rule?.id ?? ""}`;
}

function hookKey(hook: ExecutedHook): string {
  return `hook:${hook.role}:${hook.hookId}:${hook.forStep ?? ""}`;
}

function findItem(run: ScenarioRun, key: string): Executed | undefined {
  if (key.startsWith("step:")) {
    const pickleStepId = key.slice("step:".length);
    return run.items.find((item) => item.kind === "step" && item.pickleStepId === pickleStepId);
  }
  return run.items.find((item) => item.kind === "hook" && hookKey(item) === key);
}

/** The repetition a started or completed event reports, when it does: a whole number, 0 or more. */
function repetitionOf(repeat: { readonly index?: unknown } | undefined): number | undefined {
  const index = repeat?.index;
  return typeof index === "number" && Number.isInteger(index) && index >= 0 ? index : undefined;
}

/**
 * Whether a repetition with this status ends the scenario's repetitions, the rest not run: the executor's `endsRepeating`,
 * which this package cannot import. A repetition that is `skipped` or `pending` says nothing the next one could change.
 */
function endsRepetition(status: string | undefined): boolean {
  return status === "skipped" || status === "pending";
}

/** What a test case is kept under: its pickle, and for a repeated scenario its repetition. */
function bindingKey(pickleId: string, repetition: number | undefined): string {
  return repetition === undefined ? pickleId : `${pickleId}\u0000${repetition}`;
}

/** The key of a worker in the maps of the main process: a stream with no worker ids has one process. */
function workerKey(workerId: string | undefined): string {
  return workerId ?? "";
}

/** The attempt the executor reports on a scenario's completed event, when it does: a whole number, 0 or more. */
function attemptOf(metadata: ScenarioCompletedEvent["metadata"], counted: number): number {
  const reported = metadata?.attempt;
  return typeof reported === "number" && Number.isInteger(reported) && reported >= 0 ? reported : counted;
}

function pendingReasonOf(metadata: ScenarioCompletedEvent["metadata"]): string | undefined {
  // `Pending(reason)` is recorded on the execution result; an error payload may carry it too.
  for (const holder of [metadata?.error, metadata?.result]) {
    const reason = (holder as { reason?: unknown } | undefined)?.reason;
    if (typeof reason === "string" && reason.length > 0) {
      return reason;
    }
  }
  return undefined;
}

function samePlan(a: readonly PlannedStep[], b: readonly PlannedStep[]): boolean {
  return a.length === b.length && a.every((entry, index) => entry.key === b[index]?.key);
}

/**
 * Reads `path:line:column` (as the executor formats a source reference) without a regular
 * expression, so a long path cannot cause backtracking.
 */
export function parseSourceReference(
  source: string | undefined
): { readonly uri: string; readonly line?: number } | undefined {
  if (source === undefined || source.length === 0) {
    return undefined;
  }
  const lastColon = source.lastIndexOf(":");
  const secondColon = lastColon > 0 ? source.lastIndexOf(":", lastColon - 1) : -1;
  const column = lastColon > 0 ? Number(source.slice(lastColon + 1)) : Number.NaN;
  const line = secondColon > 0 ? Number(source.slice(secondColon + 1, lastColon)) : Number.NaN;
  if (Number.isInteger(line) && Number.isInteger(column) && line > 0) {
    return { uri: source.slice(0, secondColon), line };
  }
  if (Number.isInteger(column) && column > 0 && lastColon > 0) {
    return { uri: source.slice(0, lastColon), line: column };
  }
  return { uri: source };
}

