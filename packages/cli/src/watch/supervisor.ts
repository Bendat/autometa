import { WatchError } from "./errors";
import type { WatchReport, WatchRequest } from "./protocol";

/**
 * The watch supervisor (D-152): a small long-lived process that watches files and keys and never loads the project's code.
 * Every run, the first and each rerun, is a child process (`autometa run`) it starts and waits for. A change, or a key, that
 * arrives while a run is going is queued and the run is not cancelled: when it ends, one rerun covers everything queued.
 *
 * Everything the supervisor touches is handed in (the file watcher, the keyboard, the child, the output), so a test writes a
 * file, presses a key and ends a run without a file system, a terminal or a process.
 */

/** A key the supervisor answers. `interrupt` is Ctrl-C, which a terminal in raw mode delivers as a key and not as a signal. */
export type WatchKey = "a" | "f" | "enter" | "q" | "interrupt";

/** How a run ended. */
export interface ChildOutcome {
  /** The exit code of the process; `null` when a signal ended it. */
  readonly exitCode: number | null;
  /** What the run said about itself; absent when it ended without saying (a config error, a crash). */
  readonly report?: WatchReport | undefined;
}

/** A run that is going. */
export interface ChildRun {
  readonly done: Promise<ChildOutcome>;
  /** Asks the run to stop as Ctrl-C would. */
  interrupt(): void;
}

export interface SupervisorOptions {
  /** The project root, as the paths below are relative to it. */
  readonly root: string;
  /** Whether a file (from the project root, forward slashes) makes a rerun. */
  readonly isTrigger: (file: string) => boolean;
  /**
   * Starts watching. `onChange` is called with the path of each file that changed; `onError` when the watch fails after it
   * started. It throws when the folder cannot be watched at all (AM3510).
   */
  readonly watcher: (onChange: (file: string) => void, onError: (error: Error) => void) => { close(): void };
  /** Starts a run in a fresh process. */
  readonly run: (request: WatchRequest) => ChildRun;
  /** The keyboard, when stdin is a terminal. */
  readonly keys?: { on(handler: (key: WatchKey) => void): () => void } | undefined;
  /** Whether a file still exists, to tell a deleted file from a changed one. Defaults to: it exists. */
  readonly exists?: ((file: string) => boolean) | undefined;
  readonly output: {
    line(text: string): void;
    /** Clears the screen. Only called when `terminal` is true. */
    clear?(): void;
  };
  /** Standard output is a terminal: the screen is cleared before a rerun. Otherwise a rule line separates the runs. */
  readonly terminal?: boolean | undefined;
  /** How long after the last change a rerun starts. Default 100. */
  readonly debounceMs?: number | undefined;
}

/** How the watch ended. */
export interface WatchOutcome {
  /** 0 after `q`; 130 after Ctrl-C. */
  readonly exitCode: number;
  /** The last run's end, when one ended. */
  readonly last?: ChildOutcome | undefined;
}

export interface Supervisor {
  /** Resolves when the watch ends. Rejects with a {@link WatchError} (AM3510) when the folder cannot be watched. */
  readonly done: Promise<WatchOutcome>;
  /** Ctrl-C as a signal: the running child is told, and the watch ends with 130 once it has ended. */
  interrupt(): void;
}

/** What is waiting to run: the union of everything that arrived while a run was going. */
interface Queue {
  all: boolean;
  readonly files: Set<string>;
  readonly deleted: Set<string>;
  readonly features: Set<string>;
  readonly labels: Set<string>;
}

const newQueue = (): Queue => ({ all: false, files: new Set(), deleted: new Set(), features: new Set(), labels: new Set() });

const requestOf = (queue: Queue): WatchRequest => {
  if (queue.all) {
    return { all: true };
  }
  return {
    ...(queue.files.size > 0 ? { changed: { files: Array.from(queue.files).sort(), deleted: Array.from(queue.deleted).sort() } } : {}),
    ...(queue.features.size > 0 ? { features: Array.from(queue.features).sort() } : {}),
  };
};

const KEYS_LINE = "Watching. a all · f failed · Enter again · q quit";
const NO_KEYS_LINE = "Watching for changes. Ctrl-C stops.";
const RULE = "─".repeat(60);
/** How many changed files the footer names before it says "and n more". */
const NAMED_FILES = 3;

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;

const normalise = (file: string): string => file.replace(/\\/gu, "/").replace(/^\.\//u, "");

export function createSupervisor(options: SupervisorOptions): Supervisor {
  const { output } = options;
  const debounceMs = options.debounceMs ?? 100;
  const exists = options.exists ?? (() => true);

  let running: ChildRun | undefined;
  let queue: Queue | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let runs = 0;
  let stopping: number | undefined;
  let failure: WatchError | undefined;
  let last: ChildOutcome | undefined;
  let lastRequest: WatchRequest | undefined;
  let lastLabels: readonly string[] = [];
  const changedSince = new Set<string>();
  const failed = new Set<string>();
  let watcher: { close(): void } | undefined;
  let stopKeys: (() => void) | undefined;

  let resolveDone!: (outcome: WatchOutcome) => void;
  let rejectDone!: (error: Error) => void;
  const done = new Promise<WatchOutcome>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const stopListening = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    changedSince.clear();
    queue = undefined;
    watcher?.close();
    watcher = undefined;
    stopKeys?.();
    stopKeys = undefined;
  };

  const conclude = (): void => {
    if (failure) {
      rejectDone(failure);
    } else {
      resolveDone({ exitCode: stopping ?? 0, last });
    }
  };

  const footer = (request: WatchRequest, report: WatchReport | undefined, labels: readonly string[]): void => {
    output.line("");
    const files = request.changed?.files ?? [];
    if (report !== undefined && !report.nothing && (files.length > 0 || labels.length > 0)) {
      const named = files.slice(0, NAMED_FILES).join(", ");
      const more = files.length > NAMED_FILES ? ` and ${files.length - NAMED_FILES} more` : "";
      const parts = [
        ...(files.length > 0 ? [`Changed: ${named}${more}`] : []),
        ...(labels.length > 0 ? [`Rerun: ${labels.join(", ")}`] : []),
      ];
      output.line(`${parts.join("; ")} (${plural(report.ran.length, "feature")})`);
    }
    output.line(options.keys ? KEYS_LINE : NO_KEYS_LINE);
  };

  const start = (): void => {
    const current = queue ?? newQueue();
    queue = undefined;
    const request = requestOf(current);
    if (runs > 0) {
      if (options.terminal) {
        output.clear?.();
      } else {
        output.line(RULE);
      }
    }
    runs += 1;
    lastRequest = request;
    lastLabels = Array.from(current.labels);
    let child: ChildRun;
    try {
      child = options.run(request);
    } catch (error) {
      output.line(`Could not start a run: ${error instanceof Error ? error.message : String(error)}`);
      child = { done: Promise.resolve({ exitCode: 1 }), interrupt: () => undefined };
    }
    running = child;
    void child.done.then((outcome) => ended(outcome, request, lastLabels));
  };

  const ended = (outcome: ChildOutcome, request: WatchRequest, labels: readonly string[]): void => {
    running = undefined;
    last = outcome;
    const { report } = outcome;
    if (report) {
      for (const feature of report.ran) {
        failed.delete(feature);
      }
      for (const feature of report.failed) {
        failed.add(feature);
      }
    }
    if (stopping !== undefined || failure !== undefined) {
      conclude();
      return;
    }
    if (queue) {
      start();
      return;
    }
    footer(request, report, labels);
  };

  /** Starts the queue now if nothing runs; otherwise it waits for the run to end. */
  const kick = (waiting: string): void => {
    if (stopping !== undefined || failure !== undefined) {
      return;
    }
    if (running) {
      output.line(waiting);
      return;
    }
    start();
  };

  const flush = (): void => {
    timer = undefined;
    if (changedSince.size === 0) {
      return;
    }
    const target = (queue ??= newQueue());
    for (const file of changedSince) {
      target.files.add(file);
      if (!exists(file)) {
        target.deleted.add(file);
      }
    }
    const count = changedSince.size;
    changedSince.clear();
    kick(`${plural(count, "changed file")} queued; ${count === 1 ? "it reruns" : "they rerun"} when this run ends.`);
  };

  const onChange = (file: string): void => {
    const name = normalise(file);
    if (stopping !== undefined || failure !== undefined || !options.isTrigger(name)) {
      return;
    }
    changedSince.add(name);
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    timer = setTimeout(flush, debounceMs);
  };

  const onError = (error: Error): void => {
    if (failure !== undefined || stopping !== undefined) {
      return;
    }
    failure = new WatchError(options.root, error);
    stopListening();
    if (!running) {
      conclude();
    }
  };

  const stop = (code: number): void => {
    if (stopping === undefined) {
      stopping = code;
      stopListening();
      if (!running) {
        conclude();
        return;
      }
      if (code === 130) {
        running.interrupt();
      } else {
        output.line("Stopping when this run ends.");
      }
      return;
    }
    // Ctrl-C a second time reaches the run again.
    if (code === 130) {
      stopping = 130;
      running?.interrupt();
    }
  };

  const onKey = (key: WatchKey): void => {
    switch (key) {
      case "q":
        stop(0);
        return;
      case "interrupt":
        stop(130);
        return;
      case "a": {
        const target = (queue ??= newQueue());
        target.all = true;
        target.labels.add("every feature");
        kick("Queued: it runs when this run ends.");
        return;
      }
      case "f": {
        if (failed.size === 0) {
          output.line("No feature failed in the last run.");
          return;
        }
        const target = (queue ??= newQueue());
        for (const feature of failed) {
          target.features.add(feature);
        }
        target.labels.add("the features that failed");
        kick("Queued: it runs when this run ends.");
        return;
      }
      case "enter": {
        const target = (queue ??= newQueue());
        const ran = last?.report?.ran ?? [];
        if (lastRequest?.all === true || (ran.length === 0 && lastRequest === undefined)) {
          target.all = true;
        } else if (ran.length > 0) {
          for (const feature of ran) {
            target.features.add(feature);
          }
        } else {
          for (const file of lastRequest?.changed?.files ?? []) {
            target.files.add(file);
          }
          for (const file of lastRequest?.changed?.deleted ?? []) {
            target.deleted.add(file);
          }
          for (const feature of lastRequest?.features ?? []) {
            target.features.add(feature);
          }
        }
        target.labels.add("the last set");
        kick("Queued: it runs when this run ends.");
      }
    }
  };

  try {
    watcher = options.watcher(onChange, onError);
  } catch (error) {
    failure = new WatchError(options.root, error);
    conclude();
    return { done, interrupt: () => undefined };
  }
  stopKeys = options.keys?.on(onKey);
  queue = newQueue();
  queue.all = true;
  start();

  return { done, interrupt: () => stop(130) };
}
