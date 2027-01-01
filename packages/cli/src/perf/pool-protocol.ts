/**
 * What `autometa perf` and its worker processes say to each other (design performance-mode PF38, PF26). Plain JSON over
 * Node's IPC channel. Internal: it is not API. A worker is started with `AUTOMETA_PERF_WORKER=1`, so the entry knows
 * which protocol it speaks, and a worker of another version refuses the load (AM3503).
 */
import type { LoadTeardownFailure } from "@autometa/messages";

import type { RunBundle } from "../runtime/standalone-features";
import type { FixtureReply, SerializedBeforeRun, SerializedError } from "../runtime/workers/protocol";
import type { FixtureReadRequest } from "../runtime/workers/run-link";
import type { GeneratorSummary } from "./generator-health";
import type { ExemplarCandidate } from "./exemplars";
import type { LoadFigures } from "./measurements";
import type { OpenModelSummary } from "./driver";
import type { GroupSpan } from "./outcome";
import type { LoadModel } from "./model";
import type { SeriesSecond } from "./series";

export const PERF_PROTOCOL_VERSION = 10;

/** The environment variable that makes the worker entry a load's worker. */
export const PERF_WORKER_ENV_VAR = "AUTOMETA_PERF_WORKER";

/** A worker's share of one group of a load (PF49). */
export interface LoadWorkerGroup {
  readonly name: string;
  readonly model: LoadModel;
  readonly startAtMs: number;
  readonly warmUpMs: number;
  /** The group's scenarios by identity, and their weights within it. */
  readonly mix: readonly { readonly scenario: string; readonly weight: number }[];
}

/** What a worker is handed once: where the project is, what the main process compiled, and its share of the load. */
export interface LoadWorkerInit {
  /** The worker's number, from 1. */
  readonly number: number;
  readonly cwd: string;
  /** The config file, absolute, and how the main process read it. */
  readonly configPath: string;
  readonly environment: string;
  readonly tags?: string;
  readonly groups?: readonly string[];
  readonly modules?: readonly string[];
  /** The feature files the main process registered, absolute. */
  readonly featureFiles: readonly string[];
  /** The main process's bundle, which the worker imports instead of compiling the project again. */
  readonly bundle?: RunBundle;
  /** Every iteration records its assertions, by `perf.assertionRecords` or `--record-assertions`. */
  readonly assertionRecords?: "all";
  /** The scenarios of the load by identity (`loadScenarioId`), and their weights: the worker finds the same ones. */
  readonly mix: readonly { readonly scenario: string; readonly weight: number }[];
  /** The worker's share of the model; absent with `loadGroups`. */
  readonly model?: LoadModel;
  /** The worker's share of each group it carries any of; present for a load with groups, and then maybe empty. */
  readonly loadGroups?: readonly LoadWorkerGroup[];
  /** The ceiling on the load's length (PF36), for a share with no length of its own. */
  readonly limitMs?: number;
  readonly seed: number;
  readonly warmUpMs: number;
  /** How long a stopped or failed share waits for its iterations (D-228): the load's grace, the same in every worker. */
  readonly graceMs?: number;
  /** The `BeforeRun` hooks, which ran in the main process before any worker was started (D-221). */
  readonly beforeRun: readonly SerializedBeforeRun[];
}

/** What a worker ran, sent when its share is done: its last window's figures, the rest having gone as windows. */
export interface LoadWorkerDone {
  readonly figures: LoadFigures;
  readonly iterations: number;
  /** The seconds of the load over time (PF57) not sent as windows. */
  readonly series?: readonly SeriesSecond[];
  /** The arrivals and drops not sent with a window, as its figures are. */
  readonly arrivals?: OpenModelSummary;
  /** Of those, the paced closed models' slots. */
  readonly paced?: OpenModelSummary;
  readonly generator?: GeneratorSummary;
  /** When this worker measured each group it carries. */
  readonly groups?: readonly GroupSpan[];
  /** The duration ceiling stopped this worker's share (PF36). */
  readonly cutAtLimit?: true;
  /** The iterations this worker kept in full (PF22), masked, for the main process to choose from. */
  readonly exemplars?: readonly ExemplarCandidate[];
  /** The iterations still running when its own grace ran out (D-228): absent when none. */
  readonly abandoned?: number;
}

export type LoadMainMessage =
  | { readonly type: "load"; readonly version: number; readonly init: LoadWorkerInit }
  /** Every worker is ready: start the share now. */
  | { readonly type: "start" }
  /** Start no more iterations: a stop, a refused target, Ctrl-C. */
  | { readonly type: "stop" }
  /** Answers the `fixture-read` with the same `id`, as a run's main process answers its workers. */
  | ({ readonly type: "fixture"; readonly id: number } & FixtureReply);

export type LoadWorkerMessage =
  | { readonly type: "ready"; readonly version: number }
  /** Asks for a run fixture's value, which the main process builds (D-221). */
  | FixtureReadRequest
  /** What the worker measured in the last second (PF26). */
  | {
      readonly type: "window";
      readonly figures: LoadFigures;
      readonly iterations: number;
      /** The seconds of the load over time (PF57) that ended since the last window. */
      readonly series: readonly SeriesSecond[];
      /** The arrivals and drops since the last window (PF8), for a `dropped` bound's stopOnFail. */
      readonly arrivals?: OpenModelSummary;
      /** Of those, the paced closed models' slots: how a lost worker's totals are told apart. */
      readonly paced?: OpenModelSummary;
      /** The iterations running as the window ended: at least what the worker abandons if the grace ends it (D-228). */
      readonly inFlight: number;
    }
  /** A request to an origin the load does not list was refused (PF35): the main process stops the load. */
  | { readonly type: "refused"; readonly error: SerializedError }
  /** The worker's share is over and these are its last figures: sent before its tear-down, so nothing there can lose them. */
  | { readonly type: "done"; readonly done: LoadWorkerDone }
  /** Its tear-down is over, and what failed in it, masked and added up (PF15). The last thing a worker says. */
  | { readonly type: "torn-down"; readonly failures: readonly LoadTeardownFailure[] }
  /** The worker could not run its share: the project did not load the same, or its set-up threw. */
  | {
      readonly type: "failed";
      readonly error: SerializedError;
      /** Its load failed and these iterations were still running when its grace ran out (D-228). */
      readonly abandoned?: number;
    };
