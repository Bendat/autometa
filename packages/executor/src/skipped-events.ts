import type { SimpleFeature, SimplePickleFeatureRef } from "@autometa/gherkin";
import type { ScenarioExecution, ScenarioOutlineExample } from "@autometa/test-builder";
import {
  getEventEmitter,
  TestStatus,
  type ScenarioEventMetadata,
  type ScenarioSkipReason,
} from "@autometa/events";

import { requirePickle } from "./events";

/**
 * Stable code of the warning emitted when the events of a skipped feature could
 * not be delivered.
 */
export const SKIPPED_EVENTS_FAILED_CODE = "AM3102";

/**
 * - `run`: the scenario will run.
 * - `skipped`: the executor skips it and reports it (see `ScenarioEventMetadata.reason`).
 * - `pending`: pending in the plan; the host reports it as todo and nothing is emitted.
 * - `unfocused`: it would run, but another scenario or suite of the feature is focused
 *   (`.only`), so the host skips it. Not reported, and it cannot report anything.
 */
export type SlotState = "run" | "pending" | "skipped" | "unfocused";

/**
 * One scenario or outline example of a feature, in the order the host runner
 * runs it, with what the executor decided to do with it.
 */
export interface ScenarioSlot<World> {
  readonly execution: ScenarioExecution<World>;
  /**
   * Keys of the containers the scenario sits in, innermost first: its outline,
   * then its rule. The feature itself is implied.
   */
  readonly containers: readonly string[];
  readonly state: SlotState;
  /** Set when `state` is `"skipped"`. */
  readonly reason?: ScenarioSkipReason;
}

interface Attachment<World> {
  readonly before: ScenarioSlot<World>[];
  readonly after: ScenarioSlot<World>[];
}

function isExample<World>(
  execution: ScenarioExecution<World>
): execution is ScenarioOutlineExample<World> {
  return execution.type === "example";
}

function warn(message: string): void {
  if (typeof process !== "undefined" && typeof process.emitWarning === "function") {
    process.emitWarning(message, { code: SKIPPED_EVENTS_FAILED_CODE });
    return;
  }
  console.warn(`${SKIPPED_EVENTS_FAILED_CODE}: ${message}`);
}

/**
 * What the executor does with every scenario of one feature, and who reports
 * the ones that will not run.
 *
 * A host runner (Vitest, Jest, Playwright) registers a skipped scenario as a
 * skipped test and never runs it, so there is no code of ours to emit its
 * events from. A skipped scenario is therefore reported by a scenario that does
 * run, as part of that test, which keeps it awaited and inside the host's own
 * hook and timeout handling:
 *
 * - a skipped scenario is reported right after the nearest preceding scenario
 *   that runs, in the same container (outline, then rule, then feature), so
 *   events come out in the order the host runs the tests;
 * - when nothing precedes it, the first scenario that runs reports it just
 *   before its own events.
 *
 * Every skipped scenario has exactly one reporter, so nothing is emitted twice,
 * even when the host spreads a feature's tests over several workers.
 *
 * When no scenario of the feature runs, the host never runs the feature's
 * `beforeAll` / `afterAll` either, so {@link emitWholeFeature} reports the
 * whole feature (started, every skipped scenario, completed) while the feature
 * is being collected.
 */
export class SkipPlan<World> {
  private readonly slots: ScenarioSlot<World>[] = [];
  private readonly byExecution = new Map<ScenarioExecution<World>, ScenarioSlot<World>>();
  private readonly attachments = new Map<ScenarioExecution<World>, Attachment<World>>();
  private readonly emitted = new Set<ScenarioExecution<World>>();
  private finalized = false;
  private focused = false;

  constructor(
    private readonly feature: SimpleFeature,
    private readonly featureRef: SimplePickleFeatureRef
  ) {}

  add(slot: ScenarioSlot<World>): void {
    this.slots.push(slot);
    this.byExecution.set(slot.execution, slot);
  }

  /** What was decided for a scenario. */
  slotFor(execution: ScenarioExecution<World>): ScenarioSlot<World> | undefined {
    return this.byExecution.get(execution);
  }

  get skippedCount(): number {
    return this.slots.filter((slot) => slot.state === "skipped").length;
  }

  /** True when a scenario, or a suite around it, of this feature is focused (`.only`). */
  get hasFocusedScenario(): boolean {
    return this.focused;
  }

  /** Record that something in the feature is focused. Call before `finalize`. */
  markFocused(): void {
    this.focused = true;
  }

  /** True when at least one scenario of the feature will run. */
  get hasRunnable(): boolean {
    return this.slots.some((slot) => slot.state === "run");
  }

  /** Decide which scenario reports each skipped scenario. Call once, after every slot is added. */
  finalize(): void {
    if (this.finalized) {
      return;
    }
    this.finalized = true;

    const runners = this.slots
      .map((slot, index) => ({ slot, index }))
      .filter(({ slot }) => slot.state === "run");

    this.slots.forEach((slot, index) => {
      if (slot.state !== "skipped") {
        return;
      }
      for (const container of [...slot.containers, "feature"]) {
        const candidates = runners.filter(
          (runner) => container === "feature" || runner.slot.containers.includes(container)
        );
        if (candidates.length === 0) {
          continue;
        }
        const previous = [...candidates].reverse().find((runner) => runner.index < index);
        if (previous) {
          this.attachmentOf(previous.slot.execution).after.push(slot);
          return;
        }
        const next = candidates.find((runner) => runner.index > index);
        if (next) {
          this.attachmentOf(next.slot.execution).before.push(slot);
          return;
        }
      }
    });
  }

  /**
   * Report the skipped scenarios that come before `execution`. Call at the start
   * of the test body of a scenario that runs.
   */
  async emitBefore(execution: ScenarioExecution<World>): Promise<void> {
    await this.emitAll(this.attachments.get(execution)?.before);
  }

  /**
   * Report the skipped scenarios that follow `execution`. Call after the
   * scenario's own events.
   */
  async emitAfter(execution: ScenarioExecution<World>): Promise<void> {
    await this.emitAll(this.attachments.get(execution)?.after);
  }

  /**
   * Report a feature none of whose scenarios run: `feature.started`, every
   * skipped scenario, `feature.completed`. The work starts immediately and is not
   * awaited; use {@link reportWholeFeature} to wait. Nothing here can fail a
   * test (there is none), so an error from a strict listener becomes a warning.
   */
  emitWholeFeature(): void {
    void this.reportWholeFeature();
  }

  /**
   * Same as {@link emitWholeFeature}, for a runtime that can wait: resolves when every
   * listener has finished, and never rejects.
   */
  reportWholeFeature(): Promise<void> {
    const emitter = getEventEmitter();
    return (async () => {
      await emitter.featureStarted({ feature: this.featureRef });
      await this.emitAll(this.slots.filter((slot) => slot.state === "skipped"));
      await emitter.featureCompleted({ feature: this.featureRef });
    })().catch((error: unknown) => {
      warn(
        `Could not deliver the events of feature "${this.featureRef.name}"` +
          `${this.featureRef.uri ? ` (${this.featureRef.uri})` : ""}, which has no scenario that runs: ` +
          `${error instanceof Error ? error.message : String(error)}`
      );
    });
  }

  private attachmentOf(execution: ScenarioExecution<World>): Attachment<World> {
    let attachment = this.attachments.get(execution);
    if (!attachment) {
      attachment = { before: [], after: [] };
      this.attachments.set(execution, attachment);
    }
    return attachment;
  }

  private async emitAll(slots: readonly ScenarioSlot<World>[] | undefined): Promise<void> {
    for (const slot of slots ?? []) {
      // A retried test must not report its skipped neighbours twice. A scenario counts as
      // reported only once every listener has handled it: when a strict listener throws, the
      // test fails, and the retry reports the scenario again, so it fails again.
      if (this.emitted.has(slot.execution)) {
        continue;
      }
      await this.emitSkipped(slot);
      this.emitted.add(slot.execution);
    }
  }

  /**
   * Emit the events of one skipped scenario, in the order a scenario that ran
   * reports them, without steps or hooks.
   */
  private async emitSkipped(slot: ScenarioSlot<World>): Promise<void> {
    const { execution, reason } = slot;
    const emitter = getEventEmitter();
    const pickle = requirePickle(this.feature, execution.gherkin.id);
    // The execution's own result stays "pending" (never run): reporting must not change the plan.
    const metadata: ScenarioEventMetadata = {
      result: { status: "skipped", ...(reason !== undefined ? { reason } : {}) },
      status: "skipped",
      ...(reason !== undefined ? { reason } : {}),
      durationMs: 0,
    };
    // It made no attempt. Only the completed events carry the outcome.
    const completedMetadata: ScenarioEventMetadata = { ...metadata, outcome: { status: "skipped", attempts: 0 } };
    const rule = pickle.rule ? { rule: pickle.rule } : {};

    if (isExample(execution)) {
      await emitter.exampleStarted({
        feature: pickle.feature,
        scenarioOutline: execution.outline.outline,
        example: execution.exampleGroup,
        pickle,
        ...rule,
      });
    }

    await emitter.scenarioStarted({
      feature: pickle.feature,
      scenario: pickle.scenario,
      pickle,
      ...rule,
    });

    await emitter.statusChanged({
      status: TestStatus.SKIPPED,
      feature: pickle.feature,
      scenario: pickle.scenario,
      pickle,
      ...rule,
      metadata,
    });

    await emitter.scenarioCompleted({
      feature: pickle.feature,
      scenario: pickle.scenario,
      pickle,
      ...rule,
      metadata: completedMetadata,
    });

    if (isExample(execution)) {
      await emitter.exampleCompleted({
        feature: pickle.feature,
        scenarioOutline: execution.outline.outline,
        example: execution.exampleGroup,
        pickle,
        ...rule,
        metadata: completedMetadata,
      });
    }
  }
}
