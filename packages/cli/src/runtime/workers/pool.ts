import { fork, type ChildProcess } from "node:child_process";
import { basename } from "node:path";
import { StringDecoder } from "node:string_decoder";

import { DiagnosticError } from "@autometa/errors";
import { redact, runIdentity, runIdentityEnv } from "@autometa/env";
import { toRelative } from "@autometa/project";
import { toViewError, type ScenarioView } from "@autometa/messages/view";
import pc from "picocolors";

import type { MessagesFormatSpec, MessagesOutput } from "../../utils/messages-output";
import {
  errorContextFor,
  countReport,
  drawReport,
  newCounts,
  type PlannedScenario,
  type RuntimeSession,
} from "../cli-runtime";
import type { LateErrors } from "../late-errors";
import { finishPlanMessages, startPlanMessages } from "../plan-messages";
import { withLateFailures, withProjectRelativeHooks, type StandalonePlan } from "../standalone-run";
import { isNotSelectedReport, type HookFailure, type RuntimeSummary, type ScenarioReport, type WorkerFailure } from "../types";
import { resolveWorkerEntry } from "./entry-path";
import { createOrderedReport } from "./ordered-report";
import { createRunScope } from "./run-scope";
import { createStatusLine, statusLineWanted } from "./status-line";
import {
  PROTOCOL_VERSION,
  reviveError,
  reviveHookFailure,
  reviveLateFailure,
  reviveReport,
  type MainMessage,
  type SerializedBeforeRun,
  type StartedScenario,
  type WorkerInit,
  type WorkerMessage,
} from "./protocol";

/** How long a worker has to exit once it has run its teardown and said so (D-150 item 3). */
export const WORKER_EXIT_GRACE_MS = 2000;

/** How long workers have, after a first Ctrl-C, to finish what they are doing and tear down (D-150 item 6). */
export const WORKER_INTERRUPT_GRACE_MS = 30_000;

/** The code of a worker that ended while it had a feature file. */
export const AM3501 = "AM3501";
/** The code of a worker that did not exit after its teardown. */
export const AM3502 = "AM3502";
/** The code of a worker that could not be started, or that speaks another protocol. */
export const AM3503 = "AM3503";

/** How many of a worker's last lines of output its failure message quotes. */
const LAST_OUTPUT_LINES = 10;

export interface RunWithWorkersOptions {
  readonly plan: StandalonePlan;
  /** How many worker processes to start: at most as many as there are feature files that run in one. */
  readonly workers: number;
  readonly cwd: string;
  readonly projectRoot: string;
  readonly cacheDir: string;
  readonly environment: string;
  /** The config resolved under the profile. */
  readonly executorConfig: unknown;
  /** The names of the variables `reporting.redact` lists. */
  readonly redactNames: readonly string[];
  readonly retries?: number | undefined;
  readonly repeat?: number | undefined;
  readonly strict?: boolean | undefined;
  /** Where a worker's own output, and the warnings, go: once for each line. Defaults to `console.log` and `console.warn`. */
  readonly write?: ((line: string) => void) | undefined;
  readonly warn?: ((line: string) => void) | undefined;
  /** Called when a worker is ready, with how long it took from the start of its process. */
  readonly onWorkerReady?: ((worker: number, startupMs: number) => void) | undefined;
  /** The file `fork` starts. Defaults to the package's own `worker` entry. */
  readonly workerEntry?: string | undefined;
  /** Called with each scenario's view as a worker sends it, before the report draws it: the one place the main process sees what ran in a worker. */
  readonly onScenario?: ((view: ScenarioView) => void) | undefined;
  /**
   * The streams the live status line is drawn on and made room on (D-148 item 3), or `false` for none. By default it is drawn
   * on standard output when that is a terminal and the report is written by the command itself (no `write` was given).
   */
  readonly statusLine?: readonly NodeJS.WriteStream[] | false | undefined;
  /** `--format`, parsed: the Messages stream is written by this process, from the batches the workers send (D-149). */
  readonly formatSpecs?: readonly MessagesFormatSpec[] | undefined;
  /** What takes the rejections and errors nothing handles in this process, and is handed the workers'; they fail the run. */
  readonly late?: LateErrors | undefined;
}

/** What a worker is doing, as far as the main process knows. */
interface Slot {
  readonly number: number;
  /**
   * The worker number the process has in the run (`run.worker`): the slot's own for the first process, and a new one for a
   * process that replaces one that ended, so no two processes of a run make the same `unique` values.
   */
  worker: number;
  child: ChildProcess | undefined;
  /** `starting`: forked, not ready. `ready`: waiting for a file or running one. `ending`: told to end. `gone`: the process is over. */
  state: "starting" | "ready" | "ending" | "gone";
  /** The feature file it has, as its index in the plan. */
  index: number | undefined;
  /** How many scenarios of that file it has reported. */
  reported: number;
  /** The scenario it is running, until its report comes. */
  inFlight: StartedScenario | undefined;
  /** Whether it said it ended after its teardown. */
  ended: boolean;
  /** Whether it waits, idle, for the serial phase to be allowed to begin (the workers that were ended are still tearing down). */
  parked: boolean;
  /** Its last lines of output, for a failure. */
  readonly output: string[];
  exit: { readonly code: number | null; readonly signal: NodeJS.Signals | null } | undefined;
  disconnected: boolean;
  killTimer: NodeJS.Timeout | undefined;
}

const sleepless = (): void => undefined;

/** The worker's failure as the stream writes it: the code in front of the message, and a stack that is only that. */
const streamError = (error: Error): Error => {
  const text = `${AM3501}: ${error.message}`;
  const written = new Error(text);
  written.name = error.name;
  written.stack = `${error.name}: ${text}`;
  return written;
};

/**
 * Splits a stream into lines: what is written without a line end waits for the rest. One decoder for the stream's whole
 * life, so that a character whose bytes arrive in two chunks is one character, not two replacement characters (which would
 * also stop a secret that holds it from being masked).
 */
const lineSplitter = (onLine: (line: string) => void): { push(chunk: Buffer | string): void; flush(): void } => {
  const decoder = new StringDecoder("utf8");
  let rest = "";
  return {
    push(chunk) {
      rest += typeof chunk === "string" ? chunk : decoder.write(chunk);
      const lines = rest.split(/\r?\n/u);
      rest = lines.pop() ?? "";
      lines.forEach(onLine);
    },
    flush() {
      rest += decoder.end();
      if (rest.length > 0) {
        onLine(rest);
        rest = "";
      }
    },
  };
};

const describeEnd = (exit: Slot["exit"]): string => {
  if (exit === undefined) {
    return "its channel closed";
  }
  return exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code ?? "unknown"}`;
};

/**
 * How many worker processes a run forks: never more than it has feature files that run in parallel, because one worker runs
 * the serial files after them (D-146), and at least one. The summary shows this number, not the number asked for.
 */
export function workersToFork(plan: StandalonePlan, requested: number): number {
  const parallel = plan.features.filter((feature) => feature.failure === undefined && feature.serial !== true).length;
  return Math.max(1, Math.min(requested, parallel));
}

/**
 * Runs the plan with worker processes (D-144) and writes the Messages stream the run asked for (D-149): the head and the end
 * of the stream here, each scenario as the batch its worker sent. See `runPool` for the run itself.
 *
 * @throws DiagnosticError AM3503 when a worker cannot be started, or a worker's load error as it was thrown there.
 */
export async function runWithWorkers(options: RunWithWorkersOptions): Promise<RuntimeSummary> {
  const messages = startPlanMessages(options.plan, {
    cwd: options.cwd,
    projectRoot: options.projectRoot,
    formatSpecs: options.formatSpecs ?? [],
  });
  let summary: RuntimeSummary;
  try {
    summary = await runPool(options, messages);
  } catch (error) {
    messages?.finish({ success: false });
    throw error;
  }
  finishPlanMessages(messages, summary);
  return summary;
}

/**
 * Runs the plan with worker processes (D-144): a queue of feature files in file order, a pool of processes that each ask
 * for the next one, one terminal report in the order the files were handed out (D-148), and a summary built from the
 * reports the workers sent. The main process has registered every feature already; it runs only the features that
 * failed alone in its own process, and everything else in the workers.
 *
 * @throws DiagnosticError AM3503 when a worker cannot be started, or a worker's load error as it was thrown there.
 */
async function runPool(options: RunWithWorkersOptions, messages: MessagesOutput | undefined): Promise<RuntimeSummary> {
  const { plan, projectRoot } = options;
  const write = options.write ?? ((line: string) => console.log(line));
  const warn = options.warn ?? ((line: string) => console.warn(line));
  const entry = options.workerEntry ?? resolveWorkerEntry();
  const startedAt = performance.now();

  // The serial files (D-146) are handed out last, one at a time and alone, so the report writes them last too.
  const serial = new Set(plan.features.flatMap((feature, index) => (feature.serial ? [index] : [])));
  const inFileOrder = [...plan.features.keys()];
  const handout = [...inFileOrder.filter((index) => !serial.has(index)), ...inFileOrder.filter((index) => serial.has(index))];

  const report = plan.createReport();
  const ordered = createOrderedReport(plan.features.length, report, handout);
  const reports: ScenarioReport[][] = plan.features.map(() => []);
  const hookFailures: HookFailure[][] = plan.features.map(() => []);
  /** The After hooks that end a worker's life (`AfterAll`, the end of the suite tree's worker scope): no file owns them. */
  const workerHookFailures: HookFailure[] = [];
  const workerFailures: WorkerFailure[] = [];
  /** What the status line counts: the scenarios reported so far, and the feature files handed out. */
  const live = newCounts();
  let handedOut = 0;

  // The main process's own session draws what workers never reported, and runs the features that failed alone.
  let current = -1;
  const session: RuntimeSession = plan.openSession({
    sink: {
      scenario: (view) => ordered.scenario(current, view),
      failure: (name, error) => ordered.failure(current, name, error),
      end: sleepless,
    },
    focused: plan.focused,
    onReport: (scenarioReport) => {
      reports[current]?.push(scenarioReport);
      countReport(live, scenarioReport);
    },
  });

  // The run's hooks and fixtures are this process's (D-147 items 3 and 4).
  const runScope = createRunScope(plan, session, warn, (hook, error) =>
    // No file has written yet, so this goes straight to the report, above what the workers report.
    report.failure(redact(hook), toViewError(error, errorContextFor(projectRoot)))
  );
  let beforeRun: readonly SerializedBeforeRun[] = [];
  /** The environment as it is once `BeforeRun` is over, which every worker starts with, a replacement too (D-147 item 6). */
  let workerEnv: NodeJS.ProcessEnv = process.env;

  // Features that failed to load alone (AM2108) run here: they have no scenario to run.
  const queue: number[] = [];
  for (const [index, feature] of plan.features.entries()) {
    if (feature.failure) {
      current = index;
      handedOut += 1;
      await session.runCallbacks(feature.range);
      await session.runFiles(feature.range);
      hookFailures[index]?.push(...session.takeHookFailures());
      ordered.done(index);
    } else {
      queue.push(index);
    }
  }
  // The parallel files first, the serial files after them: each group stays in file order (the sort is stable).
  queue.sort((a, b) => Number(serial.has(a)) - Number(serial.has(b)));

  const workerCount = workersToFork(plan, options.workers);
  const slots: Slot[] = [];
  let stopping: "interrupted" | undefined;
  let fatal: Error | undefined;
  let settle: (() => void) | undefined;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });

  const init = (number: number): WorkerInit => ({
    number,
    cwd: options.cwd,
    projectRoot,
    cacheDir: options.cacheDir,
    environment: options.environment,
    executorConfig: JSON.parse(JSON.stringify(options.executorConfig ?? {})) as unknown,
    model: plan.model,
    ...(plan.bundle ? { bundle: { path: plan.bundle.path, outDir: plan.bundle.outDir } } : {}),
    focused: plan.focused,
    ...(options.retries !== undefined ? { retries: options.retries } : {}),
    ...(options.repeat !== undefined ? { repeat: options.repeat } : {}),
    ...(options.strict ? { strict: true } : {}),
    redactNames: options.redactNames,
    ...(messages ? { messages: messages.workers.workerContext() } : {}),
    beforeRun,
  });

  const send = (slot: Slot, message: MainMessage): void => {
    if (slot.child?.connected) {
      slot.child.send(message, (error) => {
        // The channel closed under the message: the process is going, and its end is handled when it is seen.
        void error;
      });
    }
  };

  const finishIfDone = (): void => {
    if (slots.every((slot) => slot.state === "gone") && (queue.length === 0 || stopping !== undefined || fatal !== undefined)) {
      settle?.();
    }
  };

  const killAll = (signal: NodeJS.Signals = "SIGKILL"): void => {
    for (const slot of slots) {
      if (slot.child && slot.state !== "gone") {
        slot.child.kill(signal);
      }
    }
  };

  const fail = (error: Error): void => {
    fatal ??= error;
    queue.length = 0;
    killAll();
    // A worker that is killed reports its end as the others do; the run stops on the first error.
    settle?.();
  };

  /**
   * The next file for a worker. A serial file waits until no other worker has a file (D-146 item 2): the worker that finds
   * the others done is the one that runs it, and the workers that ask while another still runs a file are ended, so what is
   * left is one worker, alone, with the serial files one after another in file order.
   */
  const takeNext = (slot: Slot): number | undefined | "wait" => {
    const head = queue[0];
    if (head === undefined) {
      return undefined;
    }
    if (!serial.has(head)) {
      return queue.shift();
    }
    const others = slots.filter((other) => other !== slot);
    if (others.some((other) => other.index !== undefined)) {
      return undefined;
    }
    // A worker that was ended is alone only once its teardown is over (`ended`) or it is gone: its AfterAll hooks and fixture
    // cleanups may still hold a port or a database, and a serial file runs with nothing else in use (D-146).
    if (others.some((other) => other.state === "ending" && !other.ended)) {
      return "wait";
    }
    return queue.shift();
  };

  /** Lets the idle workers that wait for the serial phase look again: a worker that was ended has finished with its teardown. */
  const resume = (): void => {
    for (const slot of slots) {
      if (slot.parked && slot.state === "ready") {
        slot.parked = false;
        assign(slot);
      }
    }
  };

  const assign = (slot: Slot): void => {
    const next = stopping === undefined && fatal === undefined ? takeNext(slot) : undefined;
    if (next === "wait") {
      slot.parked = true;
      slot.index = undefined;
      return;
    }
    if (next === undefined) {
      slot.state = "ending";
      slot.index = undefined;
      send(slot, { type: "end" });
      return;
    }
    slot.parked = false;
    slot.index = next;
    handedOut += 1;
    statusLine.refresh();
    slot.reported = 0;
    slot.inFlight = undefined;
    const feature = plan.features[next];
    if (feature) {
      // The worker maps the file's scenarios against the pickles the main process wrote for it (D-149 item 2).
      const uri = toRelative(projectRoot, feature.file);
      send(slot, {
        type: "run",
        index: next,
        file: feature.file,
        ...(messages ? { messages: { uri, envelopes: messages.workers.featureEnvelopes(uri) } } : {}),
      });
    }
  };

  const lastOutput = (slot: Slot): string =>
    slot.output.length === 0 ? "" : `\nIts last output:\n${slot.output.map((line) => `  ${line}`).join("\n")}`;

  /** What a worker's end costs: the scenario it was running fails with AM3501, the rest of its file is skipped (D-150 item 1). */
  const accountFor = (slot: Slot): void => {
    const ended = describeEnd(slot.exit);
    const index = slot.index;
    const file = index === undefined ? undefined : toRelative(projectRoot, plan.features[index]?.file ?? "");
    const flight = slot.inFlight;
    const message = (what: string): string =>
      `Worker ${slot.number} ended while ${what} (${ended}).${lastOutput(slot)}\nRun with --workers 1 to see it in one process.`;
    const error = new DiagnosticError(AM3501, message(flight ? "this scenario was running" : `it had ${file ?? "a feature file"}`), { exitCode: 1 });
    workerFailures.push({ worker: slot.number, ...(file ? { file } : {}), ended, error });

    const feature = index === undefined ? undefined : plan.features[index];
    if (index === undefined || feature === undefined) {
      // No file: nothing was lost but the run hooks the worker had started and did not finish.
      messages?.workers.workerEnded({ workerId: String(slot.number), error: streamError(error) });
      return;
    }
    const scenarios: readonly PlannedScenario[] = session.scenarios(feature.range);
    const emit = (planned: PlannedScenario, result: ScenarioReport): void => {
      reports[index]?.push(result);
      countReport(live, result);
      ordered.scenario(index, drawReport(projectRoot, result, planned.suites, file));
    };
    let at = slot.reported;
    const running = flight !== undefined ? scenarios[at] : undefined;
    if (running) {
      emit(running, { name: running.name, fullName: running.fullName, path: running.path, status: "failed", error });
      at += 1;
    }
    for (const planned of scenarios.slice(at)) {
      emit(planned, {
        name: planned.name,
        fullName: planned.fullName,
        path: planned.path,
        status: "skipped",
        // One the run had not selected stays one.
        reason: planned.reason === "tag-filter" ? planned.reason : "worker-ended",
      });
    }
    // The stream says what the terminal says: the scenario that was running failed with this error, the rest of the file was
    // skipped, and a run hook the worker left open ended (D-149, D-150 item 1).
    messages?.workers.workerEnded({
      workerId: String(slot.number),
      uri: file ?? "",
      ...(running ? { inFlight: running.name } : {}),
      unstarted: scenarios.slice(at).map((planned) => planned.name),
      error: streamError(error),
    });
    ordered.done(index);
  };

  const spawn = (slot: Slot): void => {
    slot.state = "starting";
    slot.parked = false;
    slot.index = undefined;
    slot.inFlight = undefined;
    slot.ended = false;
    slot.exit = undefined;
    slot.disconnected = false;
    slot.output.length = 0;
    let child: ChildProcess;
    try {
      // The run's id and the process's own number: what `run` and `unique` read in a suite (U1).
      const env = { ...workerEnv, ...runIdentityEnv({ id: runIdentity().id, worker: slot.worker }) };
      child = fork(entry, [], { cwd: options.cwd, env, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    } catch (error) {
      fail(new DiagnosticError(AM3503, `Worker ${slot.number} could not be started: ${error instanceof Error ? error.message : String(error)}`, { exitCode: 1 }));
      slot.state = "gone";
      return;
    }
    slot.child = child;

    const prefix = pc.dim(`[${slot.number}]`);
    const toLine = (print: (line: string) => void) =>
      lineSplitter((line) => {
        const text = redact(line);
        slot.output.push(`[${slot.number}] ${text}`);
        if (slot.output.length > LAST_OUTPUT_LINES) {
          slot.output.shift();
        }
        print(`${prefix} ${text}`);
      });
    const out = toLine(write);
    const err = toLine((line) => (options.write ? write(line) : console.error(line)));
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));

    child.on("message", (raw) => onMessage(slot, raw as WorkerMessage));
    child.on("error", (error) => {
      if (slot.state === "starting") {
        fail(new DiagnosticError(AM3503, `Worker ${slot.number} could not be started: ${error.message}`, { exitCode: 1 }));
      }
    });
    const over = (): void => {
      // What the worker sent before it ended has been read once the process is over and its channel has closed.
      if (slot.exit === undefined || !slot.disconnected) {
        return;
      }
      out.flush();
      err.flush();
      clearTimeout(slot.killTimer);
      const before = slot.state;
      slot.state = "gone";
      // A worker that was ended, and has gone, is done with its teardown, whether it said so or crashed in it.
      resume();
      // A run that stopped, or a worker that said it ended, costs nothing more: the worker that ended on its own is done, and
      // one the main process killed (Ctrl-C twice, or the run stopping on an error) is not a failure of the suite.
      if (fatal !== undefined || stopping !== undefined || slot.ended) {
        finishIfDone();
        return;
      }
      if (before === "starting") {
        fail(
          new DiagnosticError(
            AM3503,
            `Worker ${slot.number} could not be started (${describeEnd(slot.exit)}).${lastOutput(slot)}\nRun with --workers 1 to run in this process.`,
            { exitCode: 1 }
          )
        );
        return;
      }
      accountFor(slot);
      // A new worker takes its place, when files are left to run. It is a new process with its own number in the run.
      if (queue.length > 0) {
        slot.worker = nextWorker;
        nextWorker += 1;
        spawn(slot);
        return;
      }
      finishIfDone();
    };
    child.on("exit", (code, signal) => {
      slot.exit = { code, signal };
      over();
    });
    child.on("disconnect", () => {
      slot.disconnected = true;
      over();
    });
    send(slot, { type: "hello", version: PROTOCOL_VERSION, init: init(slot.number) });
  };

  function onMessage(slot: Slot, message: WorkerMessage): void {
    switch (message.type) {
      case "ready": {
        if (message.version !== PROTOCOL_VERSION) {
          fail(
            new DiagnosticError(
              AM3503,
              `Worker ${slot.number} speaks version ${message.version} of the worker protocol and this process speaks ${PROTOCOL_VERSION}. ` +
                "Two copies of @autometa/cli are in use: run the command with the one the project installs.",
              { exitCode: 1 }
            )
          );
          return;
        }
        slot.state = "ready";
        options.onWorkerReady?.(slot.number, message.startupMs);
        assign(slot);
        return;
      }
      case "view":
        options.onScenario?.(message.view);
        ordered.scenario(message.index, message.view);
        return;
      case "failure":
        ordered.failure(message.index, message.name, message.error);
        return;
      case "fixture-read":
        void runScope.read(message.fixture).then((reply) => send(slot, { type: "fixture", id: message.id, ...reply }));
        return;
      case "scenario-started":
        slot.inFlight = message.scenario;
        return;
      case "scenario": {
        slot.inFlight = undefined;
        slot.reported += 1;
        const scenarioReport = reviveReport(message.report);
        reports[message.index]?.push(scenarioReport);
        countReport(live, scenarioReport);
        return;
      }
      case "late":
        options.late?.add(reviveLateFailure(message.failure));
        return;
      case "envelopes":
        messages?.workers.append(message.envelopes);
        return;
      case "file-done":
        hookFailures[message.index]?.push(...message.hookFailures.map(reviveHookFailure));
        ordered.done(message.index);
        slot.index = undefined;
        assign(slot);
        statusLine.refresh();
        return;
      case "ended":
        slot.ended = true;
        workerHookFailures.push(...message.hookFailures.map(reviveHookFailure));
        resume();
        // It has run its teardown: it has a moment to leave (D-150 item 3).
        slot.killTimer = setTimeout(() => {
          if (slot.state !== "gone" && slot.child) {
            warn(
              `${AM3502} warning: Worker ${slot.number} did not exit ${WORKER_EXIT_GRACE_MS / 1000} seconds after its teardown, so it was killed. ` +
                "Something it started (a server, a connection, a timer) is still open: close it in an AfterAll hook or a fixture's cleanup."
            );
            slot.child.kill("SIGKILL");
          }
        }, WORKER_EXIT_GRACE_MS);
        slot.killTimer.unref?.();
        return;
      case "load-error": {
        const error = reviveError(message.error);
        const code = (error as { code?: unknown }).code;
        const exitCode = (error as { exitCode?: unknown }).exitCode;
        fail(
          typeof code === "string"
            ? new DiagnosticError(code, error.message, { exitCode: typeof exitCode === "number" ? exitCode : 3, cause: error })
            : error
        );
        return;
      }
    }
  }

  // Ctrl-C: the first asks the workers to stop and tear down, the second kills them (D-150 item 6). The workers ignore the
  // terminal's own signal, so what happens is decided here.
  let interrupts = 0;
  let graceTimer: NodeJS.Timeout | undefined;
  /** Resolved by a second Ctrl-C: the run's own set-up and teardown are not waited for any longer. */
  let giveUp: () => void = sleepless;
  const forced = new Promise<void>((resolve) => {
    giveUp = resolve;
  });
  const onInterrupt = (): void => {
    interrupts += 1;
    if (interrupts === 1) {
      stopping = "interrupted";
      queue.length = 0;
      for (const slot of slots) {
        send(slot, { type: "abort" });
      }
      // A worker that waits for the serial phase has nothing left to wait for: it is ended with the others.
      resume();
      graceTimer = setTimeout(() => killAll(), WORKER_INTERRUPT_GRACE_MS);
      graceTimer.unref?.();
      finishIfDone();
      return;
    }
    killAll();
    settle?.();
    giveUp();
  };
  process.on("SIGINT", onInterrupt);

  // The numbers 1 to the worker count are the first processes'; a process that replaces one that ended gets the next.
  let nextWorker = workerCount + 1;

  // One live line below the output, on a terminal (D-148 item 3).
  const statusStreams = options.statusLine ?? (options.write === undefined && statusLineWanted(process.stdout) ? [process.stdout, process.stderr] : false);
  const statusLine = createStatusLine({
    streams: statusStreams === false ? [] : statusStreams,
    enabled: statusStreams !== false && statusStreams.length > 0,
    snapshot: () => ({
      started: handedOut,
      total: plan.features.length,
      workers: workerCount,
      passed: live.passed,
      failed: live.failed,
      running: slots.flatMap((slot) => (slot.index === undefined ? [] : [basename(plan.features[slot.index]?.file ?? "")])),
    }),
  });

  try {
    await Promise.race([
      runScope.setUp(() => stopping !== undefined).then((outcomes) => {
        beforeRun = outcomes;
      }),
      forced,
    ]);
    workerEnv = { ...process.env };
    // A run that was stopped while `BeforeRun` ran starts no worker.
    if (stopping === undefined) {
      for (let number = 1; number <= workerCount; number += 1) {
        const slot: Slot = {
          number,
          worker: number,
          child: undefined,
          state: "starting",
          index: undefined,
          reported: 0,
          inFlight: undefined,
          ended: false,
          parked: false,
          output: [],
          exit: undefined,
          disconnected: false,
          killTimer: undefined,
        };
        slots.push(slot);
        spawn(slot);
      }
    }
    finishIfDone();
    await settled;
  } finally {
    clearTimeout(graceTimer);
    for (const slot of slots) {
      clearTimeout(slot.killTimer);
    }
    killAll();
    // Whatever is still held is written, in file order: a run that stops early reports what it has.
    ordered.flush();
    statusLine.stop();
    // The workers are over, so the run is: `AfterRun` and the run fixtures' cleanups, however the run ended.
    await Promise.race([runScope.tearDown(), forced]);
    process.off("SIGINT", onInterrupt);
    workerHookFailures.push(...session.takeHookFailures());
    session.finish();
  }

  const lateFailures = (await options.late?.collect()) ?? [];
  if (fatal) {
    throw fatal;
  }

  const counts = newCounts();
  const all = reports.flat();
  for (const scenarioReport of all) {
    countReport(counts, scenarioReport);
  }
  const hooks = [...hookFailures.flat(), ...workerHookFailures];
  const { success, ...tally } = counts;
  const summary: RuntimeSummary = {
    ...tally,
    durationMs: performance.now() - startedAt,
    success: success && hooks.length === 0 && workerFailures.length === 0 && stopping === undefined,
    scenarios: all.filter((report) => !isNotSelectedReport(report)),
    ...(hooks.length > 0 ? { hookFailures: hooks } : {}),
    ...(workerFailures.length > 0 ? { workerFailures } : {}),
    ...(stopping !== undefined ? { aborted: true as const } : {}),
  };
  // The hooks' call sites are absolute where a worker's executor wrote them: people read them from the project root, as
  // a run in one process shows them.
  return withLateFailures(withProjectRelativeHooks(summary, projectRoot), lateFailures);
}
