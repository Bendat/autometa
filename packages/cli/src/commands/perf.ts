/**
 * `autometa perf` (design performance-mode PF34, PF37, PF43): runs the scenarios tagged `@perf` as a load, in this
 * process, against the origins the environment lists in `perf.targets` and nowhere else.
 *
 * Four locks keep a load from being run by accident or at the wrong place: the command is its own (a plain run never
 * loads), the environment must declare `perf` (and `default` cannot), every request is checked against the targets
 * before it is sent (AM3601), and the model must keep within the environment's limits (AM3602). A load with
 * `perf.groups` (D-220) runs each group's model side by side, and keeps their sum within the limits.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { DiagnosticError } from "@autometa/errors";
import { redact, registerEnvironmentSecrets } from "@autometa/env";
import { loadSummaryAttachment, type LoadTeardownFailure } from "@autometa/messages";
import { duration as durationText, figuresComplete, teardownText } from "@autometa/messages/internal";
import { NOT_A_DURATION_CODE, notADuration, parsePerfDuration } from "@autometa/config";
import { releaseConsoleCapture } from "@autometa/executor/internal";
import { resolveProjectCacheDir, resolveProjectRoot, toRelative } from "@autometa/project";
import { toPosix } from "@autometa/project/pure";
import { Command, InvalidArgumentError } from "commander";

import { loadExecutorConfig } from "../loaders/config";
import { ExemplarRecorder } from "../perf/exemplar-recorder";
import { exemplarViewsOf } from "../perf/exemplar-views";
import {
  assignGroups,
  groupHeaderLines,
  groupLimitsLine,
  measuredFromMs,
  resolveLoadGroups,
  type AssignedGroup,
  type ResolvedLoadGroups,
} from "../perf/groups";
import { createLoadRuntime, loadScenarioId } from "../perf/load-runtime";
import { startLoadStream, type LoadStream } from "../perf/load-stream";
import { loadSummaryOf } from "../perf/load-summary";
import { teardownFailuresOfLoad } from "../perf/teardown";
import { describeModel, formatDuration, resolveLoadModel, type ModelOverrides } from "../perf/model";
import { periodHeaderLine, periodPlanOf, resolveLoadPeriods } from "../perf/periods";
import { liveLine, type LiveGroup } from "../perf/live-line";
import { DEFAULT_GROUP, DEFAULT_SEED, graceMsOf, runLoad } from "../perf/run-load";
import type { LoadModel } from "../perf/model";
import type { LoadOutcome, RanLoad } from "../perf/outcome";
import { registerLoadSecrets } from "../perf/secrets";
import { runPooledLoad } from "../perf/pool";
import { selectLoad, type WeightedScenario } from "../perf/selection";
import { SeriesBuilder, seriesPlanOf } from "../perf/series";
import { mostWorkers } from "../perf/split";
import { stepDefinitionsOf, stepExpressionsOf } from "../perf/step-definitions";
import { summaryLines } from "../perf/summary";
import { prepareAndRegister } from "../perf/prepare";
import type { TargetRefusal } from "../perf/targets";
import {
  createStopCheck,
  stopsOnFail,
  checkThresholdNames,
  describeResult,
  evaluateThresholds,
  thresholdLines,
  type StoppingThreshold,
} from "../perf/thresholds";
import { quarantinedKey } from "../runtime/standalone-features";
import { createRunReader, serializedBeforeRuns } from "../runtime/workers/run-scope";
import { resolveFeatureFiles } from "../runtime/standalone-run";
import { buildCatalogue, DEFAULT_MESSAGES_PATH } from "../utils/messages-output";
import { cliVersion } from "../version";
import { reportCommandError } from "../utils/report-command-error";
import { dropAgent } from "../perf/agent-close";
import { loadExitCode } from "./perf-exit-code";
import { UsageError } from "./run";

/** The environment declares no load. Exit code 2. */
export const AM3603 = "AM3603";
/** No scenario is tagged for the load. Exit code 2. */
export const AM3605 = "AM3605";
/** The code of a load given more workers than it has virtual users. */
export const AM3607 = "AM3607";

/** How often a bound with `stopOnFail` is checked while the load runs. */
const THRESHOLD_CHECK_MS = 1000;

/** The exit code of a load whose smoke gate failed: like a run's failures. */
const SMOKE_FAILED_EXIT_CODE = 1;

export interface PerfCommandOptions extends ModelOverrides {
  readonly cwd?: string;
  readonly configPath?: string;
  readonly environment?: string;
  readonly patterns?: readonly string[];
  /** `--tags`: narrows the load further. The `@perf` rule still decides what is in it. */
  readonly tags?: string;
  readonly groups?: readonly string[];
  readonly modules?: readonly string[];
  readonly seed?: number;
  /**
   * `--workers`: how many processes carry the load (PF38). Default `1`, this process. Each worker drives its share of
   * the model, picking with the seed plus its place (the first worker with the seed itself).
   */
  readonly workers?: number;
  /** `--record-assertions`: every iteration records its assertions, whatever `perf.assertionRecords` says. */
  readonly recordAssertions?: boolean;
  /** `--dry-run`: print what the load would run, and run nothing. */
  readonly dryRun?: boolean;
  /**
   * `--format`, with paths relative to the current folder: `json:<path>` writes the load-summary record alone; `messages[:path]` writes
   * the Messages stream (default `reports/run.ndjson`), with the smoke pass as its test cases and the summary at its end.
   */
  readonly formats?: readonly string[];
  /** Where the lines go. Default: `console.log`. */
  readonly write?: (line: string) => void;
  /** Where the live line goes, once a second. Default: overwritten in place on stderr when it is a terminal, else nowhere. */
  readonly live?: (line: string) => void;
  /** Stops the load as Ctrl-C does. Default: the process's SIGINT. */
  readonly interrupt?: AbortSignal;
}

export interface PerfCommandResult {
  readonly exitCode: number;
}

const noLoad = (environment: string, named: boolean): DiagnosticError =>
  new DiagnosticError(
    AM3603,
    named
      ? `The "${environment}" environment declares no load. Add one under environments.${environment}.perf, with the ` +
          `origins it may reach and its model: perf: { targets: ["http://127.0.0.1:4000"], model: { kind: "closed", vus: 5, iterations: 20 } }.`
      : "A load runs in an environment that declares one: pick it with -e <name>, and give it perf under environments.<name>.perf. " +
          "default cannot declare perf, so no run loads a target by accident.",
    { exitCode: 2 }
  );

const noScenario = (): DiagnosticError =>
  new DiagnosticError(
    AM3605,
    "No scenario is in the load. Tag the scenarios to run under load @perf, or @perf:weight=N to weight them; " +
      "a tag on the feature takes in every scenario of it.",
    { exitCode: 2 }
  );

/** What interrupts the command: a signal, heard once `listen` is called, until `dispose`. */
interface Interrupt {
  readonly signal: AbortSignal;
  readonly listen: () => void;
  readonly dispose: () => void;
}

/**
 * The process's Ctrl-C as a signal, heard from `listen`: once the features are registered. Until then Node's own
 * SIGINT ends the process, out of a synchronous loop in a config or step file too, and nothing has been sent.
 */
const sigint = (): Interrupt => {
  const controller = new AbortController();
  const onSignal = () => controller.abort();
  let listening = false;
  return {
    signal: controller.signal,
    listen: () => {
      if (listening) return;
      listening = true;
      process.once("SIGINT", onSignal);
    },
    dispose: () => process.off("SIGINT", onSignal),
  };
};

export async function runPerf(options: PerfCommandOptions = {}): Promise<PerfCommandResult> {
  // Two halves. `options.interrupt` is heard from the very start, before the config loads: one that came already, or
  // that comes while the config or the features load, stops the command before any load starts. An abort is an event,
  // not replayed to a listener added after it, so one already made is read as it is. Ctrl-C is heard only once the
  // features are registered: before that Node's own SIGINT ends the process, as nothing has been sent.
  const interrupt: Interrupt =
    options.interrupt === undefined ? sigint() : { signal: options.interrupt, listen: () => undefined, dispose: () => undefined };
  const stop = new AbortController();
  const onInterrupt = (): void => stop.abort();
  if (interrupt.signal.aborted) onInterrupt();
  else interrupt.signal.addEventListener("abort", onInterrupt, { once: true });
  try {
    return await runPerfWithin(options, interrupt, stop);
  } finally {
    interrupt.signal.removeEventListener("abort", onInterrupt);
    interrupt.dispose();
  }
}

/**
 * Interrupted in the set-up or the smoke pass, with it still running once the grace ran out: `The load did not start: it
 * was interrupted, and its set-up was still running when the 30 s grace ran out, and was abandoned.`
 */
const cutShortText = (outcome: Extract<LoadOutcome, { kind: "cut-short" }>): string => {
  const what = outcome.phase === "set-up" ? "its set-up" : `the smoke iteration of ${outcome.scenario ?? "a scenario"}`;
  return `The load did not start: it was interrupted, and ${what} was still running when the ${durationText(outcome.graceMs)} grace ran out, and was abandoned.`;
};

/** Interrupted before a load started: nothing was sent, and the command exits as an interrupted load does. */
const interruptedBeforeTheLoad = (write: (line: string) => void): PerfCommandResult => {
  write("The load was interrupted before it started: nothing was sent.");
  return { exitCode: 130 };
};

/** The command, with `stop` aborted by the interrupt as soon as it comes. */
async function runPerfWithin(options: PerfCommandOptions, heard: Interrupt, stop: AbortController): Promise<PerfCommandResult> {
  const interrupt = heard.signal;
  registerEnvironmentSecrets();
  // eslint-disable-next-line no-console -- the command's output
  const out = options.write ?? ((line: string) => console.log(line));
  // Every line the command writes is masked as its records are: a scenario's name or a step's text may hold a secret,
  // dry run or not. The secrets are registered below, before any line could hold one.
  const write = (line: string): void => out(redact(line));
  const cwd = options.cwd ?? process.cwd();
  const { resolved, config, filePath } = await loadExecutorConfig(cwd, {
    ...(options.configPath !== undefined ? { configPath: options.configPath } : {}),
    ...(options.environment !== undefined ? { environment: options.environment } : {}),
    ...(options.tags !== undefined ? { tags: options.tags } : {}),
    ...(options.modules ? { modules: [...options.modules] } : {}),
    ...(options.groups ? { groups: [...options.groups] } : {}),
  });
  const executorConfig = resolved.config;
  const { environment } = resolved;
  const perf = executorConfig.perf;
  if (perf === undefined) {
    throw noLoad(environment, options.environment !== undefined);
  }
  registerLoadSecrets(executorConfig, filePath, environment);
  // Each wait before the load starts ends in the interrupt's answer if it came meanwhile: the config, the features, and
  // their registration below. The smoke pass, once the load has started, ends at a stop as the load does.
  if (interrupt.aborted) return interruptedBeforeTheLoad(write);

  // A load has `perf.model` or `perf.groups` (D-220): one of the two is resolved here.
  const plan = perf.groups ? resolveLoadGroups(perf, options) : undefined;
  const single = plan ? undefined : resolveLoadModel(perf, options);
  const models = plan ? plan.groups.map((group) => group.model) : [(single as NonNullable<typeof single>).model];
  // The one model of a load without groups; a load with them never reads it.
  const model = models[0] as LoadModel;
  const warmUpMs = single?.warmUpMs ?? 0;
  // PF36: what the model asks was checked above; a load with no length of its own is stopped there as it runs.
  const limitMs = (plan ?? (single as NonNullable<typeof single>)).limits.durationMs;
  // Periods (PF53) are refused here, before anything is loaded or sent.
  const periods = resolveLoadPeriods(perf.periods, plan ? plan.endMs : plannedEndOf(warmUpMs, model));
  const periodPlan = periodPlanOf(perf);
  const users = models.reduce((sum, each) => sum + mostWorkers(each), 0);
  const seed = options.seed ?? DEFAULT_SEED;
  const workers = options.workers ?? perf.workers ?? 1;
  // How long the load waits for what is still running when it is stopped, fails or reaches its end (D-228).
  const graceMs = graceMsOf(perf);
  if (workers > users) {
    throw new DiagnosticError(
      AM3607,
      `--workers ${workers} is more workers than the load has virtual users (${users}): each worker carries one at least. ` +
        "Use fewer workers, or more users.",
      { exitCode: 2 }
    );
  }
  const outputs = outputsOf(options.formats ?? []);

  const projectRoot = resolveProjectRoot(filePath);
  const featureFiles = await resolveFeatureFiles({
    cwd,
    projectRoot,
    executorConfig,
    patterns: options.patterns,
    groups: options.groups,
    modules: options.modules,
  });
  if (interrupt.aborted) return interruptedBeforeTheLoad(write);
  // The flag wins over config. Only `"all"` is carried on: the default goes unsaid.
  const recording = options.recordAssertions || perf.assertionRecords === "all" ? { assertionRecords: "all" as const } : {};
  let refusal: TargetRefusal | undefined;
  // Read through a call: the guard sets it from a callback, which narrowing does not see.
  const refusalSoFar = (): TargetRefusal | undefined => refusal;
  const transportName = perf.transport ?? "undici";
  const load = createLoadRuntime(recording);
  // D-210, D-213: held to the targets, with clients created without a transport sending with undici unless
  // perf.transport says fetch, from before the support and step files are imported, as in each worker. A request one
  // sends as it loads is refused too (AM3601), and a client one creates then takes the load's transport. Put back
  // however the command ends, a refused or failed registration included.
  const { prepared, registered } = await prepareAndRegister(
    {
      targets: perf.targets,
      environment,
      transport: transportName,
      onRefused: (refused) => {
        refusal = refused;
        stop.abort();
      },
      // The command does not exit itself: once the grace and the tear-down are over, what is in flight is dropped.
      endAgent: (agent) => dropAgent(agent),
    },
    {
        cwd,
        projectRoot,
        cacheDir: resolveProjectCacheDir(projectRoot),
        config,
        configPath: filePath,
        executorConfig,
        environment,
        featureFiles,
        ...(options.groups ? { groups: [...options.groups] } : {}),
        ...(options.modules ? { modules: [...options.modules] } : {}),
        runtime: load.runtime,
        // Each iteration runs once: a retry would hide the failure a load is there to count.
        retries: 0,
        repeat: 1,
        // Every failure counts in a load, so nothing is held (PF10).
        ignoreQuarantine: true,
    }
  );
  // Registered: from here Ctrl-C stops the load through its grace, rather than ending the process.
  heard.listen();
  try {
    // A request a support or step file sent as it loaded: refused before it was sent, and the command with it.
    const refusedAsLoaded = refusalSoFar();
    if (refusedAsLoaded !== undefined) throw refusedAsLoaded.error;
    if (interrupt.aborted) return interruptedBeforeTheLoad(write);
    const loadFailures = load.loadFailures();
    if (loadFailures.length > 0) {
      for (const failure of loadFailures) write(`${failure.title}: ${failure.error.message}`);
      write("The load did not start: a feature could not be loaded.");
      return { exitCode: SMOKE_FAILED_EXIT_CODE };
    }
    const mix = selectLoad(load.scenarios());
    if (mix.length === 0) {
      throw noScenario();
    }
    // Only the features and rules of the load's scenarios are set up and torn down: an untagged one runs no hook.
    load.keep(mix.map(({ scenario }) => scenario));
    const groups: AssignedGroup[] | undefined = plan ? assignGroups(plan.groups, mix) : undefined;
    checkThresholdNames(perf.thresholds, {
      scenarios: mix.map(({ scenario }) => ({ fullName: scenario.fullName, ...(scenario.uri ? { uri: scenario.uri } : {}) })),
      steps: stepExpressionsOf(registered.plans),
      periods: periods.map((period) => period.name),
    });

    write(`Load: the "${environment}" environment, against ${perf.targets.join(", ")}`);
    const writePeriods = (): void => {
      if (periods.length > 0) write(periodHeaderLine(periods));
    };
    if (groups && plan) {
      for (const line of groupHeaderLines(groups)) write(line);
      writePeriods();
      write(groupLimitsLine(plan));
    } else if (single) {
      write(`Model: ${describeModel(single.model)}`);
      if (single.warmUpMs > 0) {
        write(`Warm-up: ${formatDuration(single.warmUpMs)} of the model, unmeasured`);
      }
      writePeriods();
      const { limits } = single;
      write(`Limits: ${limits.vus} virtual users, ${limits.rate} a second, ${formatDuration(limits.durationMs)}`);
    }
    write(`Transport: ${transportName} (a client given its own transport keeps it)`);
    // Said before the first request, as the transport is: recording every iteration's assertions adds to its latency.
    if (recording.assertionRecords === "all") write("Assertion records: every iteration");
    // The sequence a load picks depends on the seed and the worker count (D-214): the line says how to pick it again.
    write(`Workers: ${workers} · repeat with --seed ${seed} --workers ${workers}`);
    const test = executorConfig.test;
    if ((test?.retries ?? 0) > 0 || (test?.repeat ?? 1) > 1) {
      write("Retries and repeats do not apply to a load: each iteration runs once.");
    }
    for (const { scenario } of mix) {
      if (registered.quarantined.has(quarantinedKey(scenario.uri, scenario.pickleId))) {
        write(`quarantine is ignored under load: ${scenario.fullName}`);
      }
    }
    write(`Mix (seed ${seed}):`);
    // A weight is a share of its group's mix (D-220 b); a load with one model is one mix.
    const writeMix = (scenarios: readonly WeightedScenario[], indent: string): void => {
      const total = scenarios.reduce((sum, { weight }) => sum + weight, 0);
      for (const { scenario, weight } of scenarios) {
        write(`${indent}${((weight / total) * 100).toFixed(1).padStart(5)}%  ${scenario.fullName}`);
      }
    };
    if (groups) {
      for (const group of groups) {
        write(`  ${group.name}`);
        writeMix(group.mix, "    ");
      }
    } else {
      writeMix(mix, "  ");
    }
    if (options.dryRun) {
      write("Dry run: nothing was sent.");
      return { exitCode: 0 };
    }
    write("");

    // A bound with stopOnFail is checked once a second on the figures so far, past its delay, and stops the load once it
    // has failed on every check for its hold (D-207).
    let stoppedBy: StoppingThreshold | undefined;
    const stopping = createStopCheck(perf.thresholds, periods);
    const watch = stopsOnFail(perf.thresholds)
      ? {
          everyMs: THRESHOLD_CHECK_MS,
          check: (soFar: Parameters<typeof stopping>[0]) => {
            const failed = stop.signal.aborted ? undefined : stopping(soFar);
            if (failed !== undefined) {
              stoppedBy = failed;
              stop.abort();
            }
          },
        }
      : undefined;
    // The stream records the set-up, the smoke pass and the tear-down, never the iterations (PF30, D-208).
    let stream: LoadStream | undefined;
    for (const path of outputs.messages) {
      stream = startLoadStream({
        path,
        cwd,
        projectRoot,
        features: featureFiles.map((file) => toRelative(projectRoot, file)),
        catalogue: buildCatalogue(registered.plans, (file) => toRelative(projectRoot, file)),
        environment,
        version: cliVersion,
      });
    }
    let streamSuccess = false;
    const streamAttachments: ReturnType<typeof loadSummaryAttachment>[] = [];
    // The live line: in place on a terminal, cleared before the summary.
    const terminal = options.live === undefined && process.stderr.isTTY === true;
    const liveOut = options.live ?? (terminal ? (line: string) => void process.stderr.write(`\r\x1b[2K${line}`) : undefined);
    // Masked as every line the command writes is.
    const live = liveOut ? (line: string) => liveOut(redact(line)) : undefined;
    let previous: RanLoad | undefined;
    const planned = plan ? groupsPlannedOf(plan) : plannedOf(model);
    // The load over time (PF57): windows from its planned length on its clock, or from the ceiling that would stop it.
    const seriesPlan = seriesPlanOf(
      perf.thresholds,
      mix.map(({ scenario }) => scenario)
    );
    const series = new SeriesBuilder(groups ? groups.map((group) => group.name) : [DEFAULT_GROUP], {
      plannedMs: plan ? plan.endMs : plannedEndOf(warmUpMs, model),
      limitMs,
      everyScenario: seriesPlan.everyScenario,
    });
    const liveGroups = groups?.map(
      (group): LiveGroup => ({
        name: group.name,
        kind: group.model.kind,
        users: mostWorkers(group.model),
        scenarios: group.mix.map(({ scenario }) => loadScenarioId(scenario)),
      })
    );
    const tickLive = (soFar: RanLoad): void => {
      live?.(
        liveLine({ soFar, ...(previous ? { previous } : {}), vus: users, ...planned, ...(liveGroups ? { groups: liveGroups } : {}) })
      );
      previous = soFar;
    };
    // A worker's refused request (PF35), as the guard of this process would have thrown it.
    let pooledRefusal: Error | undefined;
    // A request refused while tearing down fails the command too, after the load has said its figures.
    let teardownRefusal: Error | undefined;
    let refusedInLoad = false;
    // A worker that ended before its share was done (D-214): it stops the load, and the summary names it.
    let lostWorker: { readonly worker: number; readonly error: Error } | undefined;
    // An interrupt while the header was written: nothing has been sent, and the load does not start.
    if (interrupt.aborted) return interruptedBeforeTheLoad(write);
    try {
      const outcome = await runLoad({
        load,
        mix,
        ...(groups ? { groups } : { model, warmUpMs }),
        seed,
        limitMs,
        graceMs,
        signal: stop.signal,
        definitionOf: stepDefinitionsOf(registered.plans),
        // With workers, each keeps its own, and this process's smoke pass is not measured.
        exemplars: new ExemplarRecorder({ views: exemplarViewsOf(projectRoot, registered.plans), worker: 1 }),
        series: { plan: seriesPlan, builder: series },
        ...(periodPlan ? { periods: periodPlan } : {}),
        ...(watch ? { watch } : {}),
        onTick: tickLive,
        onPhase: (phase) => {
          if (phase === "tear-down") refusedInLoad = refusal !== undefined;
          stream?.record(phase !== "warm-up" && phase !== "load");
        },
        ...(workers > 1
          ? {
              drive: async () =>
                runPooledLoad({
                  workers,
                  // This process is the run (D-221): `load.setUp` has run `BeforeRun` here, a worker's run fixture is built
                  // here, and `load.tearDown`, after every worker, runs `AfterRun` and closes the run's fixtures.
                  readRunFixture: createRunReader(write),
                  init: {
                    cwd,
                    configPath: filePath,
                    environment,
                    ...recording,
                    ...(options.tags !== undefined ? { tags: options.tags } : {}),
                    ...(options.groups ? { groups: options.groups } : {}),
                    ...(options.modules ? { modules: options.modules } : {}),
                    featureFiles,
                    ...(registered.bundle ? { bundle: registered.bundle } : {}),
                    mix: mix.map(({ scenario, weight }) => ({ scenario: loadScenarioId(scenario), weight })),
                    warmUpMs,
                    limitMs,
                    beforeRun: await serializedBeforeRuns(),
                  },
                  ...(groups
                    ? {
                        groups: groups.map((group) => ({
                          name: group.name,
                          model: group.model,
                          startAtMs: group.startAtMs,
                          warmUpMs: group.warmUpMs,
                          mix: group.mix.map(({ scenario, weight }) => ({ scenario: loadScenarioId(scenario), weight })),
                        })),
                      }
                    : { model }),
                  seed,
                  graceMs,
                  series,
                  signal: stop.signal,
                  onTick: tickLive,
                  ...(watch ? { watch } : {}),
                  onRefused: (error) => {
                    pooledRefusal ??= error;
                    stop.abort();
                  },
                  onRefusedAtTearDown: (error) => {
                    teardownRefusal ??= error;
                  },
                  onLost: (worker, error) => {
                    lostWorker ??= { worker, error };
                    stop.abort();
                  },
                }),
            }
          : {}),
      });
      if (terminal) process.stderr.write("\r\x1b[2K");
      if (refusal !== undefined) {
        if (refusedInLoad) {
          throw refusal.error;
        }
        teardownRefusal ??= refusal.error;
      }
      if (pooledRefusal !== undefined) {
        throw pooledRefusal;
      }
      if (outcome.kind === "smoke-failed") {
        write("The load did not start: a scenario failed its warm-up iteration, so every iteration would fail.");
        for (const failure of outcome.failures) {
          write(`  ${failure.scenario}: ${failure.error instanceof Error ? failure.error.message : String(failure.error)}`);
        }
        writeTeardownFailures(write, teardownFailuresOfLoad(outcome.teardownFailures ?? []), { figuresComplete: false });
        if (teardownRefusal !== undefined) {
          throw teardownRefusal;
        }
        return { exitCode: SMOKE_FAILED_EXIT_CODE };
      }
      if (outcome.kind === "cut-short") {
        // Only a stop comes before the load: a refusal is thrown above, so this is the interrupt.
        write(cutShortText(outcome));
        writeTeardownFailures(write, teardownFailuresOfLoad(outcome.teardownFailures ?? []), { figuresComplete: false });
        if (teardownRefusal !== undefined) {
          throw teardownRefusal;
        }
        return { exitCode: 130 };
      }
      // Named only when nothing else stopped the load first.
      const limited = outcome.cutAtLimit === true && lostWorker === undefined && stoppedBy === undefined;
      const results = evaluateThresholds(perf.thresholds, outcome, periods);
      // The record says the groups and periods on the terminal too, as the report will read them.
      const record = loadSummaryOf({
        environment,
        targets: perf.targets,
        outcome,
        weights: new Map(mix.map(({ scenario, weight }) => [loadScenarioId(scenario), weight])),
        // A load with one model is recorded as one group of the whole mix.
        groups: (groups ?? [{ name: DEFAULT_GROUP, model, startAtMs: 0, warmUpMs, mix }]).map((group) => ({
          name: group.name,
          model: group.model,
          startAtMs: group.startAtMs,
          warmUpMs: group.warmUpMs,
          scenarios: group.mix.map(({ scenario }) => loadScenarioId(scenario)),
        })),
        thresholds: results,
        periods,
        workers,
        graceMs,
        ...recording,
        ...(lostWorker
          ? { stoppedBy: { worker: lostWorker.worker, error: redact(lostWorker.error.message) } }
          : stoppedBy
          ? { stoppedBy }
          : limited
          ? { stoppedBy: { limit: "duration" as const, durationMs: limitMs } }
          : {}),
      });
      for (const line of summaryLines(outcome, record, outputs.messages.length > 0)) write(line);
      if (lostWorker !== undefined) {
        write("");
        write(`Worker ${lostWorker.worker} stopped the load: ${redact(lostWorker.error.message)}`);
      }
      if (stoppedBy !== undefined) {
        write("");
        write(`A threshold stopped the load: ${describeResult(stoppedBy.result)}, failing for ${formatDuration(stoppedBy.failingMs)}.`);
      }
      if (limited) {
        write("");
        write(
          `The load reached its duration limit, ${formatDuration(limitMs)} (environments.${environment}.perf.limits.duration), ` +
            "so not every iteration ran."
        );
      }
      const teardownFailures = record.teardownFailures ?? [];
      // A worker lost before its share was done took figures with it.
      writeTeardownFailures(write, teardownFailures, { figuresComplete: figuresComplete(record) });
      write("");
      for (const line of thresholdLines(results)) write(line);
      const passed =
        stoppedBy === undefined &&
        lostWorker === undefined &&
        !limited &&
        !interrupt.aborted &&
        teardownFailures.length === 0 &&
        record.endedWorkers.length === 0 &&
        teardownRefusal === undefined &&
        results.every((result) => result.passed);
      if (outputs.json.length > 0 || stream) {
        // Redacted at write time, as every record is: a step's text or an error message may carry a secret.
        const attachment = loadSummaryAttachment(record);
        const body = redact(attachment.body);
        streamAttachments.push({ ...attachment, body });
        streamSuccess = passed;
        for (const path of outputs.json) {
          const target = resolve(cwd, path);
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, `${body}\n`);
          // The file where it was asked for; the line in forward slashes, as every path the CLI prints.
          write(`Wrote the load summary to ${toPosix(path)}`);
        }
      }
      if (teardownRefusal !== undefined) {
        throw teardownRefusal;
      }
      return {
        exitCode: loadExitCode({
          interrupted: interrupt.aborted,
          thresholdsHeld: results.every((result) => result.passed),
          stoppedOnFail: stoppedBy !== undefined,
          incomplete: lostWorker !== undefined || limited,
          teardownFailed: teardownFailures.length > 0,
          endedWorkers: record.endedWorkers.length,
        }),
      };
    } finally {
      stream?.finish({ success: streamSuccess, attachments: streamAttachments });
      // The console is the process's: put it back.
      releaseConsoleCapture();
    }
  } finally {
    // Over the grace and the tear-down, whatever is still in flight was abandoned: cancelled and dropped, so it holds
    // nothing open, and the transport and the guard put back.
    await prepared.release();
  }
}

/** What failed in tearing down, after the figures: the line the report says too, and each error under it. */
function writeTeardownFailures(
  write: (line: string) => void,
  failures: readonly LoadTeardownFailure[],
  options: { readonly figuresComplete?: boolean } = {}
): void {
  if (failures.length > 0) {
    write("");
  }
  for (const failure of failures) {
    write(teardownText(failure, options));
    for (const line of failure.error.split("\n")) write(`  ${line}`);
  }
}

/** When a load with one model is due to end, on its clock (warm-up, then the model), when the model says. */
const plannedEndOf = (warmUpMs: number, model: LoadModel): number | undefined => {
  const { plannedMs } = plannedOf(model);
  return plannedMs === undefined ? undefined : warmUpMs + plannedMs;
};

/** A load's planned length, for the live line: a closed model's duration, an open model's stages. */
const plannedOf = (model: LoadModel): { plannedMs?: number } => {
  if (model.kind === "open") return { plannedMs: model.stages.reduce((sum, stage) => sum + stage.durationMs, 0) };
  return model.durationMs !== undefined ? { plannedMs: model.durationMs } : {};
};

/** A load with groups' planned measured length: from the first measured schedule to the last group's end. */
const groupsPlannedOf = ({ groups, endMs }: ResolvedLoadGroups): { plannedMs?: number } =>
  endMs === undefined ? {} : { plannedMs: endMs - Math.min(...groups.map(measuredFromMs)) };

/** What `--format` asks for: anything but `json:<path>` and `messages[:path]` is refused before the load starts. */
function outputsOf(formats: readonly string[]): { json: string[]; messages: string[] } {
  const outputs = { json: [] as string[], messages: [] as string[] };
  for (const format of formats) {
    const json = /^json:(.+)$/u.exec(format);
    const messages = /^messages(?::(.+))?$/u.exec(format);
    if (json?.[1]) {
      outputs.json.push(json[1]);
    } else if (messages) {
      outputs.messages.push(messages[1] ?? DEFAULT_MESSAGES_PATH);
    } else {
      throw new UsageError(
        `autometa perf writes json:<path> (the load-summary record, alone) and messages[:path] (the Messages stream), not "${format}".`
      );
    }
  }
  if (outputs.messages.length > 1) {
    throw new UsageError("autometa perf writes one Messages stream: give messages[:path] once.");
  }
  return outputs;
}

const positiveInteger = (name: string) => (value: string): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new InvalidArgumentError(`${name} is a whole number, 1 or more.`);
  }
  return parsed;
};

const positiveNumber = (name: string) => (value: string): number => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new InvalidArgumentError(`${name} is a number above 0.`);
  }
  return parsed;
};

const duration = (value: string): string => {
  if (parsePerfDuration(value) === undefined) {
    throw new InvalidArgumentError(`${NOT_A_DURATION_CODE}: ${notADuration(value)}.`);
  }
  return value;
};

const nonNegativeInteger = (value: string): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new InvalidArgumentError("a seed is a whole number, 0 or more.");
  }
  return parsed;
};

const collect = (value: string, previous: string[]): string[] => [...previous, value];

export function registerPerfCommand(program: Command): Command {
  return program
    .command("perf")
    .description("Run the scenarios tagged @perf as a load against the environment's perf.targets (standalone runtime)")
    .argument("[paths...]", "Feature files, folders or glob patterns to take the load's scenarios from (default: the whole project)")
    .option("-e, --environment <environment>", "The environment whose perf block declares the load")
    .option("-c, --config <path>", "Path to Autometa config file (e.g. autometa.config.ts)")
    .option("-t, --tags <expression>", "Narrow the load further with a tag expression; @perf still decides what is in it")
    .option("-g, --group <group>", "Filter module groups to include", collect, [] as string[])
    .option("-m, --module <module>", "Filter modules to include", collect, [] as string[])
    .option("--vus <n>", "Virtual users: a closed model's users, an open model's most", positiveInteger("--vus"))
    .option("--rate <n>", "An open model's arrivals a second, held steady", positiveNumber("--rate"))
    .option("--duration <duration>", "How long the load runs: 30s, 5m", duration)
    .option("--iterations <n>", "A closed model's iterations for each virtual user", positiveInteger("--iterations"))
    .option("--seed <n>", "The seed the mix is picked with (default 1)", nonNegativeInteger)
    .option("--workers <n>", "How many processes carry the load, each with its share of the model (default 1)", positiveInteger("--workers"))
    .option("--record-assertions", "Record the assertions of every iteration, not the smoke pass's alone: latencies include the cost")
    .option(
      "--format <format>",
      "json:<path> writes the load-summary record alone; messages[:path] the Messages stream (default reports/run.ndjson). " +
        "Paths are relative to the current folder",
      collect,
      [] as string[]
    )
    .option("--dry-run", "Print the load's environment, model and mix, and send nothing")
    .action(
      async (
        patterns: string[],
        flags: {
          environment?: string;
          config?: string;
          tags?: string;
          group?: string[];
          module?: string[];
          vus?: number;
          rate?: number;
          duration?: string;
          iterations?: number;
          seed?: number;
          workers?: number;
          format?: string[];
          recordAssertions?: boolean;
          dryRun?: boolean;
        }
      ) => {
        try {
          const { exitCode } = await runPerf({
            ...(patterns.length > 0 ? { patterns } : {}),
            ...(flags.environment !== undefined ? { environment: flags.environment } : {}),
            ...(flags.config !== undefined ? { configPath: flags.config } : {}),
            ...(flags.tags !== undefined ? { tags: flags.tags } : {}),
            ...(flags.group && flags.group.length > 0 ? { groups: flags.group } : {}),
            ...(flags.module && flags.module.length > 0 ? { modules: flags.module } : {}),
            ...(flags.vus !== undefined ? { vus: flags.vus } : {}),
            ...(flags.rate !== undefined ? { rate: flags.rate } : {}),
            ...(flags.duration !== undefined ? { duration: flags.duration } : {}),
            ...(flags.iterations !== undefined ? { iterations: flags.iterations } : {}),
            ...(flags.seed !== undefined ? { seed: flags.seed } : {}),
            ...(flags.workers !== undefined ? { workers: flags.workers } : {}),
            ...(flags.format && flags.format.length > 0 ? { formats: flags.format } : {}),
            ...(flags.recordAssertions ? { recordAssertions: true } : {}),
            ...(flags.dryRun ? { dryRun: true } : {}),
          });
          process.exitCode = exitCode;
        } catch (error) {
          // What the command stops on is masked as every line it writes is: a scenario's name or a step's text in an
          // error (AM3604, AM3606), or a worker's error sent over to it, may hold a secret.
          if (error instanceof UsageError) {
            // eslint-disable-next-line no-console -- CLI error reporting
            console.error(redact(`error: ${error.message}`));
            process.exitCode = 2;
            return;
          }
          reportCommandError(error, { redact });
        }
      }
    );
}
