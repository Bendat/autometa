/**
 * A minimal event-based reporter, registered through `events` in
 * `autometa.config.ts`. It turns step and scenario events into JSON lines,
 * the way a test-management or dashboard reporter would.
 *
 * Every handler below is typed by `registerTestListener`: `event.metadata` is
 * `StepEventMetadata` on step events and `ScenarioEventMetadata` on scenario
 * and example events, so no casts are needed.
 *
 * The reporter writes to the file named by `STEP_REPORT_FILE` and does
 * nothing when it is unset.
 */
import { appendFileSync } from "node:fs";

import {
  registerTestListener,
  type ScenarioEventMetadata,
  type ScenarioEventStatus,
  type ScenarioSkipReason,
  type StepCompletedEvent,
  type StepEventStatus,
  type StepStartedEvent,
} from "@autometa/autometa/events";

export interface ReportedError {
  readonly name: string;
  readonly message: string;
}

/** `feature.started` and `feature.completed`: reported even when every scenario is skipped. */
export interface FeatureReportRecord {
  readonly kind: "feature.started" | "feature.completed";
  readonly feature: string;
  readonly uri: string | undefined;
}

export type StepReportRecord =
  | {
      readonly kind: "scenario.started";
      readonly feature: string;
      readonly rule?: string;
      readonly scenario: string;
    }
  | {
      readonly kind: "step.started";
      readonly scenario: string;
      readonly index: number | undefined;
      readonly keyword: string;
      readonly text: string;
      readonly args: readonly unknown[] | undefined;
    }
  | {
      readonly kind: "step.completed";
      readonly scenario: string;
      readonly index: number | undefined;
      readonly keyword: string;
      readonly text: string;
      readonly args: readonly unknown[] | undefined;
      readonly status: StepEventStatus | undefined;
      readonly durationMs: number | undefined;
      readonly error?: ReportedError;
    }
  | {
      readonly kind: "scenario.completed" | "example.completed";
      readonly scenario: string;
      readonly status: ScenarioEventStatus | undefined;
      /** Why the executor skipped the scenario; only set when it never ran. */
      readonly reason?: ScenarioSkipReason;
      readonly durationMs: number | undefined;
      readonly error?: ReportedError;
    };

const reportFile = process.env.STEP_REPORT_FILE;

function write(record: StepReportRecord | FeatureReportRecord): void {
  if (reportFile) {
    appendFileSync(reportFile, `${JSON.stringify(record)}\n`);
  }
}

function describeError(error: unknown): ReportedError | undefined {
  if (error === undefined) {
    return undefined;
  }
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { name: typeof error, message: String(error) };
}

function stepFields(event: StepStartedEvent | StepCompletedEvent) {
  return {
    scenario: event.pickle.name,
    index: event.metadata?.index,
    keyword: event.step.keyword.trim(),
    text: event.step.text,
    args: event.metadata?.args,
  };
}

function scenarioOutcome(scenario: string, metadata: ScenarioEventMetadata | undefined) {
  const error = describeError(metadata?.error);
  return {
    scenario,
    status: metadata?.status,
    ...(metadata?.reason !== undefined ? { reason: metadata.reason } : {}),
    durationMs: metadata?.durationMs,
    ...(error ? { error } : {}),
  };
}

if (reportFile) {
  registerTestListener({
    onFeatureStarted({ event }) {
      write({ kind: "feature.started", feature: event.feature.name, uri: event.feature.uri });
    },

    onFeatureCompleted({ event }) {
      write({ kind: "feature.completed", feature: event.feature.name, uri: event.feature.uri });
    },

    onScenarioStarted({ event }) {
      write({
        kind: "scenario.started",
        feature: event.feature.name,
        ...(event.rule ? { rule: event.rule.name } : {}),
        scenario: event.pickle.name,
      });
    },

    onStepStarted({ event }) {
      write({ kind: "step.started", ...stepFields(event) });
    },

    onStepCompleted({ event }) {
      const error = describeError(event.metadata?.error);
      write({
        kind: "step.completed",
        ...stepFields(event),
        status: event.metadata?.status,
        durationMs: event.metadata?.durationMs,
        ...(error ? { error } : {}),
      });
    },

    onScenarioCompleted({ event }) {
      write({ kind: "scenario.completed", ...scenarioOutcome(event.pickle.name, event.metadata) });
    },

    onExampleCompleted({ event }) {
      write({ kind: "example.completed", ...scenarioOutcome(event.pickle.name, event.metadata) });
    },
  });
}
