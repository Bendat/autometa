import type { ExecutorConfig } from "@autometa/config";
import { loadEnvPool, registerEnvironmentSecrets, registerMaskNames, registerPoolSecrets } from "@autometa/env";
import { startWorkerMessages, type WorkerMessages } from "@autometa/messages";
import type { ViewLocation } from "@autometa/messages/view";

import { createCliRuntime, type ReportSink, type RuntimeSession } from "../cli-runtime";
import { prepareFeatureRegistration, type FeatureRegistrar } from "../standalone-features";
import { WORKERS_HOST, configureHttpLogging, rememberDefinitionLocations } from "../standalone-run";
import {
  PROTOCOL_VERSION,
  serializeError,
  serializeHookFailure,
  serializeReport,
  type FeatureMessages,
  type MainMessage,
  type WorkerInit,
  type WorkerMessage,
} from "./protocol";

/** What a worker process talks through: Node's IPC channel to the process that forked it. */
export interface WorkerChannel {
  send(message: WorkerMessage, done?: () => void): void;
  /** Called for each message of the main process. */
  onMessage(handler: (message: MainMessage) => void): void;
  /** Called when the channel closes. */
  onClose(handler: () => void): void;
  /** Closes the channel. A worker that has nothing else running then ends on its own. */
  close(): void;
}

/**
 * The part of a run a worker process does (D-144): it is handed the main process's model and bundle, registers each
 * feature file it is given as it is given it, runs it in file order and sends what the file's scenarios made to the
 * main process. A worker never plans, compiles or writes the terminal. Everything a worker keeps for its own life (the
 * suite tree's worker scope, `BeforeAll`) lives in this process, and ends when the main process says `end`.
 */
export function runWorker(channel: WorkerChannel, processUptimeMs: () => number): void {
  let session: RuntimeSession | undefined;
  let registrar: FeatureRegistrar | undefined;
  let checkpoint: (() => ReturnType<ReturnType<typeof createCliRuntime>["checkpoint"]>) | undefined;
  let definitionLocations: Map<string, ViewLocation> | undefined;
  /** The worker's half of the Messages stream, when the run writes one (D-149). */
  let messages: WorkerMessages | undefined;
  /** The file being run: what the sink and the messages are about. */
  let current = -1;
  let ended = false;
  /** Messages are handled one at a time, in the order they arrive. */
  let queue: Promise<void> = Promise.resolve();

  const sink: ReportSink = {
    scenario: (view) => channel.send({ type: "view", index: current, view }),
    failure: (name, error) => channel.send({ type: "failure", index: current, name, error }),
    end: () => undefined,
  };

  const start = async (init: WorkerInit): Promise<void> => {
    registerEnvironmentSecrets();
    if (init.redactNames.length > 0) {
      registerPoolSecrets(init.redactNames, loadEnvPool({ root: init.projectRoot, environment: init.environment }));
    }
    const executorConfig = init.executorConfig as ExecutorConfig;
    if (executorConfig.reporting?.mask) {
      registerMaskNames(executorConfig.reporting.mask);
    }
    const locations = new Map<string, ViewLocation>();
    definitionLocations = locations;
    const created = createCliRuntime({
      ...(init.dryRun ? { dryRun: true } : {}),
      root: init.projectRoot,
      definitions: (id) => locations.get(id),
    });
    checkpoint = created.checkpoint;
    configureHttpLogging(executorConfig.logging);
    if (init.messages) {
      // Registered before any scenario runs, so the stream has every event of this worker. Each scenario goes to the main
      // process as one batch when it completes; the main process appends it to the file.
      messages = startWorkerMessages({
        context: init.messages,
        workerId: String(init.number),
        send: (envelopes) => channel.send({ type: "envelopes", envelopes }),
      });
    }
    session = created.openSession({
      sink,
      focused: init.focused,
      onScenarioStart: (scenario) =>
        channel.send({ type: "scenario-started", index: current, scenario: { name: scenario.name, fullName: scenario.fullName } }),
      onReport: (report) => channel.send({ type: "scenario", index: current, report: serializeReport(report) }),
    });
    registrar = await prepareFeatureRegistration({
      cwd: init.cwd,
      projectRoot: init.projectRoot,
      cacheDir: init.cacheDir,
      executorConfig,
      environment: init.environment,
      runtime: created.runtime,
      model: init.model,
      host: WORKERS_HOST,
      ...(init.bundle ? { bundle: init.bundle } : {}),
      ...(init.dryRun ? { dryRun: true } : {}),
      ...(init.retries !== undefined ? { retries: init.retries } : {}),
      ...(init.repeat !== undefined ? { repeat: init.repeat } : {}),
      ...(init.strict ? { strict: true } : {}),
    });
    channel.send({ type: "ready", version: PROTOCOL_VERSION, startupMs: Math.round(processUptimeMs()) });
  };

  const runFile = async (index: number, file: string, feature?: FeatureMessages): Promise<void> => {
    if (!session || !registrar || !checkpoint || !definitionLocations) {
      throw new Error("The worker was asked to run a file before it was started.");
    }
    current = index;
    if (feature) {
      messages?.adoptFeature(feature.uri, feature.envelopes);
    }
    const from = checkpoint();
    const registered = await registrar.register(file);
    const to = checkpoint();
    if (registered.failure) {
      // The main process registered the same feature and it did not fail there: the two processes disagree about it.
      throw registered.failure.error;
    }
    if (registered.plan) {
      rememberDefinitionLocations(definitionLocations, registered.plan);
    }
    await session.runCallbacks({ from, to });
    await session.runFiles({ from, to });
    channel.send({ type: "file-done", index, hookFailures: session.takeHookFailures().map(serializeHookFailure) });
  };

  const end = async (): Promise<void> => {
    if (session) {
      await session.runProcessEnd();
    }
    const hookFailures = (session?.takeHookFailures() ?? []).map(serializeHookFailure);
    // Whatever the teardown hooks wrote goes before `ended`, so the main process has it before it closes the stream.
    messages?.finish();
    session?.finish();
    ended = true;
    // The channel closes once the message is out; a worker with nothing else running then exits by itself, and one that
    // holds a handle open does not: the main process kills it after a moment (AM3502).
    channel.send({ type: "ended", hookFailures }, () => channel.close());
  };

  const handle = async (message: MainMessage): Promise<void> => {
    try {
      switch (message.type) {
        case "hello":
          // A main process that speaks another protocol reads the version in `ready` and stops the run (AM3503).
          await start(message.init);
          return;
        case "run":
          await runFile(message.index, message.file, message.messages);
          return;
        case "end":
          await end();
          return;
        case "abort":
          return;
      }
    } catch (error) {
      channel.send({ type: "load-error", index: current, error: serializeError(error) });
    }
  };

  channel.onMessage((message) => {
    // An abort must reach the file that is running, so it does not wait in the queue.
    if (message.type === "abort") {
      session?.abort();
      return;
    }
    queue = queue.then(() => handle(message));
  });
  channel.onClose(() => {
    // The main process went away without ending this worker: nothing is waiting for what it would do.
    if (!ended) {
      process.exit(1);
    }
  });
}
