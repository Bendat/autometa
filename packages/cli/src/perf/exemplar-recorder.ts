/**
 * How a load holds an iteration while it runs, and what it keeps of it (design performance-mode PF22, PF23). The events
 * of a measured iteration are held until it ends and dropped unless it is kept, so the cost is one iteration's events
 * per virtual user and the kept ones. A kept one is a scenario view (D-132), built and masked here, in the process that
 * ran it, before it is stored, sent from a worker or written.
 */
import { redact } from "@autometa/env";
import { isFrameworkStackFile } from "@autometa/errors/node";
import { registerTestListener, type EventDispatcher, type EventEnvelope, type TestEvent } from "@autometa/events";
import { createScenarioViewsWithBodies } from "@autometa/messages/internal";
import {
  type ScenarioView,
  type ViewAttachment,
  type ViewError,
  type ViewFrame,
  type ViewLocation,
  type ViewLogEntry,
} from "@autometa/messages/view";
import { toPosix } from "@autometa/project/pure";

import type { CompletedIteration } from "./driver";
import { ExemplarReservoir, pickExemplars, type ExemplarCandidate } from "./exemplars";
import { currentIteration, loadScenarioId, type Iteration, type IterationResult, type LoadScenario } from "./load-runtime";

/** How much of one kept iteration is kept. */
export const EXEMPLAR_VIEW_LIMITS = {
  logs: 100,
  logChars: 2000,
  logCharsPerView: 16_384,
  bodyChars: 8192,
  bodiesPerView: 32_768,
  messageChars: 4000,
  frames: 30,
} as const;

/** What a view is built from, as the run's own report builds it: the project's root and its step definitions. */
export interface ExemplarViewSource {
  readonly root: string;
  readonly definitions?: (id: string) => ViewLocation | undefined;
}

export interface ExemplarRecorderOptions {
  readonly views: ExemplarViewSource;
  /** The number of the process the iterations run in, from 1. */
  readonly worker: number;
}

/** Where and when an iteration ran, and the error group it failed into. */
export interface IterationPlace {
  readonly group: string;
  /** When it was due and when it started, in ms on the load's clock. */
  readonly intendedMs: number;
  readonly startMs: number;
  readonly errorGroup?: string;
}

const cut = (text: string, chars: number): string => (text.length > chars ? `${text.slice(0, chars)}…` : text);

/**
 * A file of the project, as a view names one; anything else is this machine's own path, which no record holds. Outside
 * is what the run's Messages catalogue calls outside: above the root, rooted, or on a drive.
 */
const inProject = (file: string): boolean => {
  const path = toPosix(file);
  return !(path === ".." || path.startsWith("../") || path.startsWith("/") || /^[A-Za-z]:/u.test(path));
};

const toTenth = (ms: number): number => Math.round(ms * 10) / 10;

/** A frame that names no file outside the project: one that names none at all, or one of the project's. */
const isFrameInProject = (frame: ViewFrame): boolean => frame.location === undefined || inProject(frame.location.file);

/** An error with no file outside the project: its location is left out, and so is a frame of a file outside, whose text names it. */
const boundedError = ({ location, ...error }: ViewError): ViewError => ({
  ...error,
  ...(location && inProject(location.file) ? { location } : {}),
  message: cut(error.message, EXEMPLAR_VIEW_LIMITS.messageChars),
  frames: error.frames
    .filter(isFrameInProject)
    .slice(0, EXEMPLAR_VIEW_LIMITS.frames)
    .map((frame) => ({ ...frame, text: cut(frame.text, EXEMPLAR_VIEW_LIMITS.logChars) })),
});

/** The view with its long parts cut, in the order they ran: the first log entries and bodies are the ones kept. */
export function boundedView(view: ScenarioView): ScenarioView {
  let logsLeft: number = EXEMPLAR_VIEW_LIMITS.logs;
  let logCharsLeft: number = EXEMPLAR_VIEW_LIMITS.logCharsPerView;
  let bodiesLeft: number = EXEMPLAR_VIEW_LIMITS.bodiesPerView;
  let dropped = 0;
  const logsOf = (entries: readonly ViewLogEntry[]): ViewLogEntry[] => {
    const kept: ViewLogEntry[] = [];
    for (const entry of entries) {
      const text = cut(entry.text, EXEMPLAR_VIEW_LIMITS.logChars);
      if (logsLeft === 0 || text.length > logCharsLeft) {
        // Once one does not fit, none after it is kept: the log reads in order, with no holes.
        logsLeft = 0;
        dropped += 1;
        continue;
      }
      logsLeft -= 1;
      logCharsLeft -= text.length;
      kept.push({ ...entry, text });
    }
    return kept;
  };
  const attachmentOf = (attachment: ViewAttachment): ViewAttachment => {
    const { body, ...listed } = attachment;
    if (body === undefined) return listed;
    // JSON cut in two is no longer JSON, so a JSON body is kept whole or not at all.
    const json = /json/u.test(attachment.mediaType);
    if (json && body.length > EXEMPLAR_VIEW_LIMITS.bodyChars) return listed;
    const kept = cut(body, Math.min(EXEMPLAR_VIEW_LIMITS.bodyChars, bodiesLeft));
    if (bodiesLeft <= 0 || (json && kept !== body)) return listed;
    bodiesLeft -= Math.min(body.length, EXEMPLAR_VIEW_LIMITS.bodyChars);
    return { ...listed, body: kept };
  };
  const attempts = view.attempts.map((attempt) => {
    const items = attempt.items.map(({ location, definition, ...item }) => ({
      ...item,
      ...(location && inProject(location.file) ? { location } : {}),
      ...(definition && inProject(definition.file) ? { definition } : {}),
      logs: logsOf(item.logs),
      attachments: item.attachments.map(attachmentOf),
      ...(item.error ? { error: boundedError(item.error) } : {}),
    }));
    return {
      ...attempt,
      items,
      logs: logsOf(attempt.logs),
      ...(attempt.error ? { error: boundedError(attempt.error) } : {}),
    };
  });
  const last = attempts.at(-1);
  if (dropped > 0 && last) {
    const at = last.logs.at(-1)?.at ?? 0;
    last.logs.push({ level: "info", source: "log", text: `${dropped} more log ${dropped === 1 ? "entry" : "entries"} not kept`, at });
  }
  return { ...view, attempts };
}

export class ExemplarRecorder {
  private readonly buffers = new Map<Iteration, EventEnvelope<TestEvent>[]>();
  private readonly ended = new WeakSet<Iteration>();
  private readonly reservoir = new ExemplarReservoir();

  constructor(private readonly options: ExemplarRecorderOptions) {}

  /** Holds the events of each measured iteration until `record` says it has ended. */
  listen(dispatcher?: EventDispatcher): () => void {
    return registerTestListener(
      {
        onEvent: (envelope) => {
          const iteration = currentIteration();
          if (!iteration?.timed || this.ended.has(iteration)) return;
          const buffer = this.buffers.get(iteration);
          if (buffer) buffer.push(envelope);
          else this.buffers.set(iteration, [envelope]);
        },
      },
      { name: "autometa performance mode exemplars", ...(dispatcher ? { dispatcher } : {}) }
    );
  }

  /** Keeps the iteration if it qualifies, and drops what was held of it either way. */
  record(done: CompletedIteration<LoadScenario, IterationResult>, place: IterationPlace): void {
    const { iteration } = done.result;
    const events = this.buffers.get(iteration);
    this.buffers.delete(iteration);
    this.ended.add(iteration);
    if (!events) return;
    const failed = "error" in done.result;
    this.reservoir.offer(
      loadScenarioId(done.item),
      {
        scenario: redact(done.item.fullName),
        ...(done.item.uri !== undefined ? { uri: redact(done.item.uri) } : {}),
        ...(place.errorGroup !== undefined ? { errorGroup: redact(place.errorGroup) } : {}),
        group: redact(place.group),
        worker: this.options.worker,
        vu: done.vu,
        intendedMs: toTenth(place.intendedMs),
        startMs: toTenth(place.startMs),
        latencyMs: toTenth(Math.max(0, done.latencyMs)),
        serviceMs: toTenth(Math.max(0, done.serviceMs)),
        outcome: failed ? "failed" : (done.result.outcome ?? "passed"),
      },
      () => this.viewOf(events)
    );
  }

  /** How many iterations have events held now. */
  get buffered(): number {
    return this.buffers.size;
  }

  /** What this process holds, for a load that ran in it. */
  candidates(): ExemplarCandidate[] {
    return this.reservoir.candidates();
  }

  /** What a worker sends: its own pick, so no more than a load keeps crosses to the main process. */
  picked(): ExemplarCandidate[] {
    return pickExemplars(this.reservoir.candidates(), (id) => this.reservoir.medianOf(id)).map(({ id, exemplar }) => ({
      id,
      exemplar,
    }));
  }

  private viewOf(events: readonly EventEnvelope<TestEvent>[]): ScenarioView | undefined {
    let view: ScenarioView | undefined;
    const listener = createScenarioViewsWithBodies({
      onScenario: (built) => {
        view = built;
      },
      root: this.options.views.root,
      ...(this.options.views.definitions ? { definitions: this.options.views.definitions } : {}),
      isFrameworkFile: isFrameworkStackFile,
      redact,
    });
    for (const envelope of events) void listener.onEvent?.(envelope);
    return view && boundedView(view);
  }
}
