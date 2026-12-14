import type {
  AttachmentEvent,
  HookDescriptor,
  HookKind,
  ScenarioEventMetadata,
  ScenarioStartedEvent,
  StepEventMetadata,
  TestEvent,
} from "@autometa/events";
import {
  generatePickles,
  parseGherkin,
  type SimplePickle,
  type SimplePickleStep,
} from "@autometa/gherkin";

/** The pickles of a feature, the way the executor builds them (uri set, one per example row). */
export function picklesOf(uri: string, source: string): SimplePickle[] {
  const feature = parseGherkin(source);
  feature.uri = uri;
  return generatePickles(feature);
}

export class Clock {
  constructor(private now = 1_700_000_000_000) {}

  tick(milliseconds = 1): number {
    this.now += milliseconds;
    return this.now;
  }

  get current(): number {
    return this.now;
  }
}

interface StepScript {
  readonly status?: "passed" | "failed" | "skipped";
  readonly durationMs?: number;
  readonly error?: unknown;
  readonly definitionId?: string;
}

/**
 * Builds the events the executor emits for one scenario, in the order it emits them. Time moves
 * forward by a millisecond for every event, and by a step's duration while it runs.
 */
export class Script {
  readonly events: TestEvent[] = [];
  private hookCounter = 0;

  constructor(
    readonly pickle: SimplePickle,
    readonly clock: Clock = new Clock()
  ) {}

  private stepAt(index: number): SimplePickleStep {
    const step = this.pickle.steps[index];
    if (!step) {
      throw new Error(`The pickle has no step ${index}`);
    }
    return step;
  }

  private base() {
    return { id: `e${this.events.length}`, timestamp: this.clock.tick() };
  }

  private context() {
    return {
      feature: this.pickle.feature,
      scenario: this.pickle.scenario,
      pickle: this.pickle,
      ...(this.pickle.rule ? { rule: this.pickle.rule } : {}),
    };
  }

  featureStarted(): this {
    this.events.push({ type: "feature.started", feature: this.pickle.feature, ...this.base() });
    return this;
  }

  featureCompleted(): this {
    this.events.push({ type: "feature.completed", feature: this.pickle.feature, ...this.base() });
    return this;
  }

  scenarioStarted(metadata?: ScenarioStartedEvent["metadata"]): this {
    this.events.push({
      type: "scenario.started",
      ...this.context(),
      ...(metadata ? { metadata } : {}),
      ...this.base(),
    });
    return this;
  }

  scenarioCompleted(metadata: ScenarioEventMetadata): this {
    this.events.push({ type: "scenario.completed", ...this.context(), metadata, ...this.base() });
    return this;
  }

  /** One step: started, optional attachments made inside it, completed. */
  step(index: number, script: StepScript = {}, during: () => void = () => undefined): this {
    const step = this.stepAt(index);
    const status = script.status ?? "passed";
    const definition = script.definitionId !== undefined ? { definitionId: script.definitionId } : {};
    const started: StepEventMetadata = { index, args: [], ...definition };
    this.events.push({ type: "step.started", ...this.context(), step, metadata: started, ...this.base() });
    during();
    const durationMs = script.durationMs ?? 0;
    this.clock.tick(durationMs);
    const completed: StepEventMetadata = {
      index,
      status,
      durationMs,
      args: [],
      ...definition,
      ...(script.error !== undefined ? { error: script.error } : {}),
    };
    this.events.push({ type: "step.completed", ...this.context(), step, metadata: completed, ...this.base() });
    return this;
  }

  /** A step that was skipped because an earlier step failed. */
  skipped(index: number, definitionId?: string): this {
    return this.step(index, { status: "skipped", ...(definitionId !== undefined ? { definitionId } : {}) });
  }

  hook(
    kind: HookKind,
    options: {
      readonly hookId: string;
      readonly name?: string;
      readonly source?: string;
      readonly step?: number;
      readonly status?: "passed" | "failed";
      readonly durationMs?: number;
      readonly error?: unknown;
      readonly during?: () => void;
    }
  ): this {
    const descriptor: HookDescriptor = {
      kind,
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.source !== undefined ? { source: options.source } : {}),
      feature: this.pickle.feature,
      ...(this.pickle.rule ? { rule: this.pickle.rule } : {}),
      scenario: this.pickle.scenario,
      pickle: this.pickle,
      ...(options.step !== undefined ? { step: this.stepAt(options.step) } : {}),
    };
    this.hookEvents(descriptor, options);
    return this;
  }

  /** A hook that belongs to no scenario: a feature or rule hook. */
  featureHook(
    kind: HookKind,
    options: {
      readonly hookId: string;
      readonly name?: string;
      readonly status?: "passed" | "failed";
      readonly durationMs?: number;
      readonly error?: unknown;
      readonly during?: () => void;
    }
  ): this {
    const descriptor: HookDescriptor = {
      kind,
      ...(options.name !== undefined ? { name: options.name } : {}),
      feature: this.pickle.feature,
    };
    this.hookEvents(descriptor, options);
    return this;
  }

  private hookEvents(
    descriptor: HookDescriptor,
    options: {
      readonly hookId: string;
      readonly status?: "passed" | "failed";
      readonly durationMs?: number;
      readonly error?: unknown;
      readonly during?: () => void;
    }
  ): void {
    this.hookCounter += 1;
    const scope = {
      feature: this.pickle.feature,
      ...(descriptor.rule ? { rule: descriptor.rule } : {}),
      ...(descriptor.scenario ? { scenario: descriptor.scenario } : {}),
      ...(descriptor.step ? { step: descriptor.step } : {}),
      ...(descriptor.pickle ? { pickle: descriptor.pickle } : {}),
    };
    this.events.push({
      type: "hook.started",
      hook: descriptor,
      ...scope,
      metadata: { hookId: options.hookId },
      ...this.base(),
    });
    options.during?.();
    const durationMs = options.durationMs ?? 0;
    this.clock.tick(durationMs);
    this.events.push({
      type: "hook.completed",
      hook: descriptor,
      ...scope,
      metadata: {
        hookId: options.hookId,
        status: options.status ?? "passed",
        durationMs,
        ...(options.error !== undefined ? { error: options.error } : {}),
      },
      ...this.base(),
    });
  }

  /** An attachment made in the step or hook that is running (call it from `during`). */
  attach(
    body: string,
    mediaType: string,
    options: {
      readonly name?: string;
      readonly fileName?: string;
      readonly encoding?: "identity" | "base64";
      readonly step?: number;
      readonly hook?: { readonly kind: HookKind; readonly hookId: string };
      readonly scenarioLevel?: boolean;
      readonly runLevelHook?: boolean;
    } = {}
  ): this {
    const event: AttachmentEvent = {
      type: "attachment",
      body,
      encoding: options.encoding ?? "identity",
      mediaType,
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.fileName !== undefined ? { fileName: options.fileName } : {}),
      feature: this.pickle.feature,
      ...(options.runLevelHook ? {} : { pickle: this.pickle, scenario: this.pickle.scenario }),
      ...(options.step !== undefined ? { step: this.stepAt(options.step) } : {}),
      ...(options.hook
        ? {
            hook: { kind: options.hook.kind, feature: this.pickle.feature },
            metadata: { hookId: options.hook.hookId },
          }
        : {}),
      ...this.base(),
    };
    this.events.push(event);
    return this;
  }
}

/** An error with a fixed stack, so golden files do not depend on the machine that wrote them. */
export function failure(message: string, name = "Error"): Error {
  const error = new Error(message);
  error.name = name;
  error.stack = `${name}: ${message}\n    at run (src/steps/bar.steps.ts:12:9)`;
  return error;
}
