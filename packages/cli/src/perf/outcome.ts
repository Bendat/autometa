/**
 * What a load came to (design performance-mode PF4): a smoke pass that failed, or a load that ran, with its figures, its
 * groups' spans, its series and the iterations kept as examples. `run-load` makes it; the summary and the thresholds
 * read it.
 */
import type { LoadEndedWorker, LoadTeardownFailure } from "@autometa/messages";

import type { OpenModelSummary } from "./driver";
import type { ExemplarCandidate } from "./exemplars";
import type { GeneratorSummary } from "./generator-health";
import type { LoadFigures } from "./measurements";
import type { SeriesFigures, SeriesSecond } from "./series";

/** When a group was measured, on the load's clock, and its scenarios by identity. */
export interface GroupSpan {
  readonly name: string;
  readonly scenarios: readonly string[];
  readonly startMs: number;
  /** When its last iteration ended; `startMs` for a group the load was stopped before. */
  readonly endMs: number;
}

/** A load that ran, as the summary and the thresholds read it. */
export type RanLoad = Extract<LoadOutcome, { kind: "ran" }>;

/** A scenario whose warm-up iteration failed: the load did not start. */
export interface SmokeFailure {
  readonly scenario: string;
  readonly error: unknown;
}

export type LoadOutcome =
  | {
      /**
       * Stopped before the load started, with its set-up or a smoke iteration still running once the grace from the
       * stop ran out: that was abandoned, and nothing was measured.
       */
      readonly kind: "cut-short";
      readonly phase: "set-up" | "smoke";
      /** The smoke iteration abandoned: its scenario's full name. */
      readonly scenario?: string;
      readonly graceMs: number;
      readonly teardownFailures?: readonly LoadTeardownFailure[];
    }
  | {
      readonly kind: "smoke-failed";
      readonly failures: readonly SmokeFailure[];
      readonly teardownFailures?: readonly LoadTeardownFailure[];
    }
  | {
      readonly kind: "ran";
      readonly figures: LoadFigures;
      readonly wallMs: number;
      readonly iterations: number;
      /** The iterations that were due on a schedule, and how many never ran: an open model's and a paced closed one's. */
      readonly arrivals?: OpenModelSummary;
      /** Of `arrivals`, the paced closed models' slots. */
      readonly paced?: OpenModelSummary;
      readonly seed: number;
      /** The load was stopped before it ran its course (its signal was cancelled). */
      readonly stopped: boolean;
      /**
       * The iterations still running when a stopped load's grace ran out (PF11, D-228): absent when there were none. Of
       * a worker the grace ended, what it had in flight at its last window: at least that many.
       */
      readonly abandoned?: number;
      /**
       * The workers the main process ended after the grace (D-228), waiting on their iterations (`load`, their counts
       * at least what they had said) or in their tear-down (`teardown`): their tear-down did not run to its end.
       */
      readonly endedWorkers?: readonly LoadEndedWorker[];
      /** What the generator measured of itself over the load (PF25). */
      readonly generator?: GeneratorSummary;
      /** When each group was measured; a load with one model is one group, named `default`. */
      readonly groups: readonly GroupSpan[];
      /** The load over time, once it has run: absent when none was asked for. */
      readonly series?: SeriesFigures;
      /** With `onWindow`: the seconds of the series not yet handed to it. */
      readonly seriesSeconds?: readonly SeriesSecond[];
      /** How far the load's clock has got, on the figures of a load still running: whether a period is open. */
      readonly clockMs?: number;
      /** The duration ceiling kept iterations from starting: the load was stopped there (PF36). */
      readonly cutAtLimit?: true;
      /** The iterations kept in full, for the summary to choose from (PF22). */
      readonly exemplars?: readonly ExemplarCandidate[];
      /** The tear-downs that failed, one by one or already added up by a worker. Absent when every one passed. */
      readonly teardownFailures?: readonly LoadTeardownFailure[];
    };
