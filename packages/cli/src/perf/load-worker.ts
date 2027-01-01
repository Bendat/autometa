/**
 * A worker process's part of a load (design performance-mode PF38): it registers the project the main process compiled,
 * finds the same scenarios, and drives its share of the model with its own clock, sending what it measured each second
 * (PF26). The main process ran the smoke gate; each worker runs its own set-up and tear-down, and
 * reaches the run's own (`run` fixtures, `BeforeRun`, `AfterRun`) in the main process (D-221). Like the main process, it
 * sends only to the load's targets (PF35), and with undici unless `perf.transport` says fetch (D-213).
 */
import { DiagnosticError } from "@autometa/errors";
import { releaseConsoleCapture } from "@autometa/executor/internal";
import { installDefaultTransport } from "@autometa/http/internal";
import { createUndiciTransport } from "@autometa/http/undici";
import { resolveProjectCacheDir, resolveProjectRoot } from "@autometa/project";
// undici ships CommonJS only: a default import, destructured, is what every ES module loader can read.
import undici from "undici";

import { registerEnvironmentSecrets } from "@autometa/env";
import { loadExecutorConfig } from "../loaders/config";
import { registerFeatures } from "../runtime/standalone-features";
import { closeAgent } from "./agent-close";
import { exemplarViewsOf } from "./exemplar-views";
import { serializeError } from "../runtime/workers/protocol";
import { createRunLink } from "../runtime/workers/run-link";
import { ExemplarRecorder } from "./exemplar-recorder";
import { createLoadRuntime, loadScenarioId, type LoadScenario } from "./load-runtime";
import { periodPlanOf } from "./periods";
import { mergeTeardownFailures } from "./teardown";
import { PERF_PROTOCOL_VERSION, type LoadMainMessage, type LoadWorkerInit, type LoadWorkerMessage } from "./pool-protocol";
import { LoadFailure, runLoad } from "./run-load";
import type { LoadOutcome } from "./outcome";
import { seriesPlanOf } from "./series";
import { stepDefinitionsOf } from "./step-definitions";
import { registerLoadSecrets } from "./secrets";
import { installTargetGuard } from "./targets";

/** The code of a worker that could not be started, or that speaks another protocol (as the run's pool says). */
const AM3503 = "AM3503";

export interface LoadWorkerChannel {
  send(message: LoadWorkerMessage, done?: () => void): void;
  onMessage(handler: (message: LoadMainMessage) => void): void;
  onClose(handler: () => void): void;
}

/** The scenarios the main process named, found among this process's: a project that registers otherwise is refused. */
function mixOf(
  init: LoadWorkerInit,
  mix: LoadWorkerInit["mix"],
  scenarios: readonly LoadScenario[]
): { scenario: LoadScenario; weight: number }[] {
  return mix.map(({ scenario: name, weight }) => {
    const scenario = scenarios.find((candidate) => loadScenarioId(candidate) === name);
    if (!scenario) {
      throw new DiagnosticError(AM3503, `Worker ${init.number} did not find the scenario "${name}" the main process loaded.`, { exitCode: 1 });
    }
    return { scenario, weight };
  });
}

export function runLoadWorker(channel: LoadWorkerChannel): void {
  const stop = new AbortController();
  let start: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  const fail = (error: unknown): void => {
    const abandoned = error instanceof LoadFailure && error.abandoned > 0 ? { abandoned: error.abandoned } : {};
    channel.send({ type: "failed", error: serializeError(error), ...abandoned }, () => process.exit(1));
  };

  /** Resolves once the message has left, so the process can end after it. */
  const sent = (message: LoadWorkerMessage): Promise<void> => new Promise((resolve) => channel.send(message, resolve));
  // The run's fixtures and `BeforeRun` / `AfterRun` are the main process's (D-221), reached as a run's workers reach them.
  const link = createRunLink((request) => channel.send(request));

  const run = async (init: LoadWorkerInit): Promise<void> => {
    registerEnvironmentSecrets();
    const { resolved, config, filePath } = await loadExecutorConfig(init.cwd, {
      configPath: init.configPath,
      environment: init.environment,
      ...(init.tags !== undefined ? { tags: init.tags } : {}),
      ...(init.groups ? { groups: [...init.groups] } : {}),
      ...(init.modules ? { modules: [...init.modules] } : {}),
    });
    const executorConfig = resolved.config;
    const perf = executorConfig.perf;
    if (perf === undefined) {
      throw new DiagnosticError(AM3503, `Worker ${init.number} found no perf in the "${init.environment}" environment.`, { exitCode: 1 });
    }
    registerLoadSecrets(executorConfig, filePath, resolved.environment);
    const projectRoot = resolveProjectRoot(filePath);
    // The main process's answer, not this config's: `--record-assertions` is known only there.
    const load = createLoadRuntime(init.assertionRecords ? { assertionRecords: init.assertionRecords } : {});
    const registered = await registerFeatures({
      cwd: init.cwd,
      projectRoot,
      cacheDir: resolveProjectCacheDir(projectRoot),
      config,
      configPath: filePath,
      executorConfig,
      environment: resolved.environment,
      featureFiles: [...init.featureFiles],
      ...(init.groups ? { groups: [...init.groups] } : {}),
      ...(init.modules ? { modules: [...init.modules] } : {}),
      ...(init.bundle ? { bundle: init.bundle } : {}),
      runtime: load.runtime,
      host: { name: "a load with workers", wholeRun: false, worker: "one worker process", run: link.host(init.beforeRun) },
      retries: 0,
      repeat: 1,
      ignoreQuarantine: true,
    });
    const loadFailure = load.loadFailures()[0];
    if (loadFailure) {
      throw loadFailure.error;
    }
    const found = load.scenarios();
    // Each worker reads the periods from its own config, as the main process does: nothing about them is sent.
    const periods = periodPlanOf(perf);
    const mix = mixOf(init, init.mix, found);
    const loadGroups = init.loadGroups?.map((group) => ({ ...group, mix: mixOf(init, group.mix, found) }));
    // As in the main process: only the suites of the share's scenarios are set up and torn down.
    load.keep((loadGroups ? loadGroups.flatMap((group) => group.mix) : mix).map(({ scenario }) => scenario));

    const agent = (perf.transport ?? "undici") === "undici" ? new undici.Agent() : undefined;
    const restoreTransport = agent ? installDefaultTransport(() => createUndiciTransport({ dispatcher: agent })) : () => undefined;
    const guard = installTargetGuard({
      targets: perf.targets,
      environment: resolved.environment,
      onRefused: (refused) => {
        channel.send({ type: "refused", error: serializeError(refused.error) });
        stop.abort();
      },
    });
    try {
      // Each worker masks what it keeps, with the secrets it registered above, before any of it is sent (PF23).
      const exemplars = new ExemplarRecorder({ views: exemplarViewsOf(projectRoot, registered.plans), worker: init.number });
      /** The share's last figures, sent before anything is torn down. */
      const sendFigures = async (outcome: LoadOutcome): Promise<void> => {
        if (outcome.kind !== "ran") {
          throw new Error("A worker's share ran a smoke gate");
        }
        await sent({
          type: "done",
          done: {
            figures: outcome.figures,
            iterations: outcome.iterations,
            ...(outcome.seriesSeconds ? { series: outcome.seriesSeconds } : {}),
            ...(outcome.arrivals ? { arrivals: outcome.arrivals } : {}),
            ...(outcome.paced ? { paced: outcome.paced } : {}),
            ...(outcome.generator ? { generator: outcome.generator } : {}),
            groups: outcome.groups,
            ...(outcome.cutAtLimit ? { cutAtLimit: true } : {}),
            exemplars: exemplars.picked(),
            ...(outcome.abandoned ? { abandoned: outcome.abandoned } : {}),
          },
        });
      };
      const outcome = await runLoad({
        load,
        exemplars,
        beforeTearDown: sendFigures,
        // Ready once its set-up has run: the pool starts every worker's clock together, when all are ready.
        afterSetUp: async () => {
          channel.send({ type: "ready", version: PERF_PROTOCOL_VERSION });
          await started;
        },
        ...(loadGroups ? { groups: loadGroups } : { mix, ...(init.model ? { model: init.model } : {}), warmUpMs: init.warmUpMs }),
        seed: init.seed,
        ...(init.graceMs !== undefined ? { graceMs: init.graceMs } : {}),
        ...(periods ? { periods } : {}),
        ...(init.limitMs !== undefined ? { limitMs: init.limitMs } : {}),
        smoke: false,
        // The plan is of the whole load's scenarios, so every worker keeps the same p95s.
        series: { plan: seriesPlanOf(perf.thresholds, mix.map(({ scenario }) => scenario)) },
        signal: stop.signal,
        definitionOf: stepDefinitionsOf(registered.plans),
        onWindow: (window) => channel.send({ type: "window", ...window }),
      });
      await sent({ type: "torn-down", failures: mergeTeardownFailures(outcome.teardownFailures ?? []) });
    } finally {
      // The console is the process's: put it back.
      releaseConsoleCapture();
      guard.uninstall();
      restoreTransport();
      // A request the grace abandoned can hold the client open: it closes within a bound, then is destroyed.
      if (agent) await closeAgent(agent);
    }
  };

  channel.onMessage((message) => {
    if (message.type === "load") {
      if (message.version !== PERF_PROTOCOL_VERSION) {
        fail(
          new DiagnosticError(
            AM3503,
            `A load's worker speaks protocol ${PERF_PROTOCOL_VERSION}, and the main process ${message.version}: two copies of @autometa/cli disagree.`,
            { exitCode: 1 }
          )
        );
        return;
      }
      run(message.init).then(() => process.exit(0), fail);
    } else if (message.type === "fixture") {
      link.answer(message);
    } else if (message.type === "start") {
      start();
    } else if (message.type === "stop") {
      stop.abort();
      start();
    }
  });
  // The main process has gone: start nothing more, and end once the iterations running have.
  channel.onClose(() => {
    stop.abort();
    start();
  });
}
