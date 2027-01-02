// A scenario on its time axis: a lane for each hook and step, and in it the assertions the step made and the HTTP
// exchanges it recorded. Its figures and words are worked out here; `ui/Timeline.tsx` only places them. Only what the
// steps view shows of a step, an assertion or an exchange is taken: never a body, a header or a value.
import { keywordOf } from "../model/hooks.js";
import { redactLabel } from "../model/redact.js";
import type { Attachment, HookRes, Scenario, Status, StepRes } from "../model/types.js";
import { assertionOf } from "./assertions.js";
import { isTranscriptOf, parse, pathOfTranscript, type HttpRecord } from "./exchange.js";
import { fmtMs, STATUS_LABEL } from "./format.js";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "./media-types.js";

/** A stretch of the axis, in milliseconds from its start. */
export interface Span {
  readonly startMs: number;
  readonly durationMs: number;
}

export interface TimelineExchange extends Span {
  readonly id: string;
  readonly method: string;
  readonly path: string | undefined;
  /** The response's status, or undefined when none arrived. */
  readonly status: number | undefined;
  /** An error status, or no response: what a folded run marks, so that it can be found among the others. */
  readonly wrong: boolean;
  /** One of those in a step that passed: worth a look. A failed step already says so, by its mark. */
  readonly flagged: boolean;
  /** What the bar says when it is read. */
  readonly reading: string;
}

/** Calls in a row to one method and path, shown as one line until it is unfolded. The span is first start to last end. */
export interface TimelineRun extends Span {
  readonly id: string;
  readonly method: string;
  readonly path: string;
  readonly calls: readonly TimelineExchange[];
  readonly slowestMs: number;
  /** How many of the calls are `wrong`. */
  readonly wrong: number;
  readonly reading: string;
}

export const isRun = (request: TimelineExchange | TimelineRun): request is TimelineRun => "calls" in request;

/** Fewer calls in a row than this stay a line each. */
const FOLD_FROM = 3;

/**
 * An assertion at its time on the step's own track, or several passed ones shown as one. It ends when its record was
 * attached, and lasts only as long as the record says it did.
 */
export interface TimelineAssertion extends Span {
  readonly id: string;
  readonly verdict: "passed" | "failed" | "soft";
  /** How many assertions the mark stands for: more than one only for passed ones. */
  readonly count: number;
  /** How many places right of its time it is drawn, so that failures at one instant stay apart. */
  readonly nudge: number;
  readonly reading: string;
}

export interface TimelineLane {
  readonly id: string;
  readonly status: Status;
  readonly keyword: string | undefined;
  readonly text: string;
  /** Absent for a step or hook that did not run: it has a lane and no bar. */
  readonly bar: (Span & { readonly reading: string }) | undefined;
  readonly assertions: readonly TimelineAssertion[];
  /** The lane's HTTP requests, in the order they were recorded, repeated ones folded. */
  readonly requests: readonly (TimelineExchange | TimelineRun)[];
}

export interface TimelineView {
  readonly totalMs: number;
  /** Round times from the start, for the axis. */
  readonly ticks: readonly number[];
  readonly lanes: readonly TimelineLane[];
}

const ran = (item: StepRes | HookRes): item is (StepRes | HookRes) & { startedAt: number } =>
  item.startedAt !== undefined && (item.durationMs > 0 || (item.status !== "skipped" && item.status !== "unknown"));

const isStep = (item: StepRes | HookRes): item is StepRes => "isBackground" in item;

/**
 * The steps and hooks in the order they ran. A step that did not run follows the step before it, as the steps view
 * lists it; a hook that did not run comes last.
 */
function inOrder(scenario: Scenario): (StepRes | HookRes)[] {
  const items: (StepRes | HookRes)[] = [...scenario.hooks, ...scenario.steps]
    .filter(ran)
    .sort((a, b) => a.startedAt - b.startedAt || (a.order ?? 0) - (b.order ?? 0));
  scenario.steps.forEach((step, at) => {
    if (ran(step)) return;
    const before = scenario.steps[at - 1];
    items.splice(before ? items.indexOf(before) + 1 : 0, 0, step);
  });
  return [...items, ...scenario.hooks.filter((hook) => !ran(hook))];
}

/** "from the start", or "starting after 15 ms". */
const from = (ms: number): string => (ms < 1 ? "from the start" : `starting after ${fmtMs(ms)}`);

function exchangesOf(
  item: StepRes | HookRes,
  attachments: Record<string, Attachment>,
  origin: number,
  said: string
): TimelineExchange[] {
  const items = item.attachments.flatMap((id) => attachments[id] ?? []);
  return items.flatMap((attachment, at): TimelineExchange[] => {
    if (attachment.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE || attachment.at === undefined) return [];
    const record = parse(attachment) as Partial<HttpRecord> | undefined;
    if (typeof record?.method !== "string" || typeof record.durationMs !== "number") return [];
    const next = items[at + 1];
    const raw = record.template ?? pathOfTranscript(next && isTranscriptOf(attachment, next) ? next : undefined);
    const path = raw === undefined ? undefined : redactLabel(raw);
    const method = redactLabel(record.method);
    // The record is attached as the response ends, so the request started that much before it. The two clocks
    // differ by a little, which is not to put a bar before its own step.
    const startMs = Math.max((item.startedAt ?? origin) - origin, attachment.at - record.durationMs - origin);
    const outcome = record.status === undefined ? "no response" : `status ${record.status}`;
    const retried = (record.attempts ?? 1) > 1 ? `, ${record.attempts} attempts` : "";
    const error = record.error ? `, ${redactLabel(record.error.type)}` : "";
    return [
      {
        id: attachment.id,
        method,
        path,
        status: record.status,
        wrong: record.status === undefined || record.status >= 400,
        flagged: item.status === "passed" && (record.status === undefined || record.status >= 400),
        startMs,
        durationMs: record.durationMs,
        reading: `${method}${path ? ` ${path}` : ""}, ${outcome}: ${fmtMs(record.durationMs)}, ${from(startMs)}${retried}${error}, in ${said}`,
      },
    ];
  });
}

/** Marks closer than this share of the axis would be drawn over one another. */
const OVERLAP = 0.008;
/** A step with this many assertions has its passed neighbours shown as one, however far apart they are. */
const DENSE_FROM = 20;

function assertionsOf(
  item: StepRes | HookRes,
  attachments: Record<string, Attachment>,
  origin: number,
  said: string
): TimelineAssertion[] {
  if (!ran(item)) return [];
  const first = item.startedAt - origin;
  // The two clocks differ by a little, which is not to put a mark outside its own step.
  const within = (ms: number): number => Math.min(first + item.durationMs, Math.max(first, ms));
  return item.attachments.flatMap((id): TimelineAssertion[] => {
    const attachment = attachments[id];
    const row = assertionOf(attachment);
    // The row that counts what was left out stands for no one moment.
    if (!row || row.omitted || attachment?.at === undefined) return [];
    const endMs = within(attachment.at - origin);
    const lasted = typeof row.durationMs === "number" && row.durationMs > 0 ? row.durationMs : 0;
    const startMs = within(endMs - lasted);
    const verdict = row.passed ? "passed" : row.mode === "soft" ? "soft" : "failed";
    const name = redactLabel(row.label ?? (row.folded ? "each element" : row.matcher));
    const how = verdict === "soft" ? "soft failure" : verdict;
    const when = lasted ? `, ${how}, took ${fmtMs(lasted)}, ${from(startMs)}` : `, ${how} at ${fmtMs(endMs)}`;
    const reading = `${name}${when}, in ${said}`;
    return [{ id, verdict, count: 1, nudge: 0, startMs, durationMs: endMs - startMs, reading }];
  });
}

const endOf = (span: Span): number => span.startMs + span.durationMs;

function groupOf(marks: readonly TimelineAssertion[], said: string): TimelineAssertion {
  const [first] = marks as [TimelineAssertion];
  const startMs = marks.reduce((least, mark) => Math.min(least, mark.startMs), first.startMs);
  const until = marks.reduce((most, mark) => Math.max(most, endOf(mark)), startMs);
  return {
    ...first,
    id: `group-${first.id}`,
    count: marks.length,
    startMs,
    durationMs: until - startMs,
    reading: `${marks.length} assertions passed, between ${fmtMs(startMs)} and ${fmtMs(until)}, in ${said}`,
  };
}

/**
 * Shows neighbouring passed assertions as one where they would overlap, or all of them in a dense step. A failure is
 * never merged, and parts the passed ones either side of it.
 */
function grouped(marks: readonly TimelineAssertion[], total: number, said: string): TimelineAssertion[] {
  const dense = marks.length >= DENSE_FROM;
  const runs: TimelineAssertion[][] = [];
  for (const mark of [...marks].sort((a, b) => a.startMs - b.startMs)) {
    const run = runs[runs.length - 1];
    const previous = run?.[run.length - 1];
    const joins =
      previous?.verdict === "passed" &&
      mark.verdict === "passed" &&
      (dense || mark.startMs - endOf(previous) < total * OVERLAP);
    if (run && joins) run.push(mark);
    else runs.push([mark]);
  }
  // Failures that would cover one another are set side by side, each still to be pointed at.
  let failure: TimelineAssertion | undefined;
  return runs.map((run) => {
    const [first] = run as [TimelineAssertion];
    if (run.length > 1) return groupOf(run, said);
    if (first.verdict === "passed") return first;
    const covers = failure !== undefined && first.startMs - failure.startMs < total * OVERLAP;
    failure = covers ? { ...first, nudge: (failure as TimelineAssertion).nudge + 1 } : first;
    return failure;
  });
}

function runOf(calls: readonly TimelineExchange[], path: string, said: string): TimelineRun {
  const [first] = calls as [TimelineExchange];
  const startMs = calls.reduce((least, call) => Math.min(least, call.startMs), first.startMs);
  const durationMs = calls.reduce((most, call) => Math.max(most, call.startMs + call.durationMs), startMs) - startMs;
  const slowestMs = calls.reduce((most, call) => Math.max(most, call.durationMs), 0);
  const wrong = calls.filter((call) => call.wrong).length;
  return {
    id: `run-${first.id}`,
    method: first.method,
    path,
    calls,
    startMs,
    durationMs,
    slowestMs,
    wrong,
    reading: `${calls.length} ${first.method} ${path} requests over ${fmtMs(durationMs)}, ${from(startMs)}, slowest ${fmtMs(
      slowestMs
    )}, ${wrong} flagged, in ${said}`,
  };
}

/** Folds each run of calls with one method and path. Only neighbours: paths that take turns stay apart, in their order. */
function folded(calls: readonly TimelineExchange[], said: string): (TimelineExchange | TimelineRun)[] {
  const runs: TimelineExchange[][] = [];
  for (const call of calls) {
    const run = runs[runs.length - 1];
    const last = run?.[0];
    // A call whose path the stream does not say cannot be told to be the same as another.
    if (run && last && call.path !== undefined && last.path === call.path && last.method === call.method) run.push(call);
    else runs.push([call]);
  }
  return runs.flatMap((run): (TimelineExchange | TimelineRun)[] => {
    const path = run[0]?.path;
    return run.length >= FOLD_FROM && path !== undefined ? [runOf(run, path, said)] : run;
  });
}

/** A step of 1, 2 or 5 times a power of ten that cuts `total` into no more than six parts. */
function ticksOf(total: number): number[] {
  const magnitude = 10 ** Math.floor(Math.log10(total / 6));
  const step = ([1, 2, 5, 10].find((each) => total / (each * magnitude) <= 6) ?? 10) * magnitude;
  return Array.from({ length: Math.floor(total / step + 1e-9) + 1 }, (_, at) => at * step);
}

/**
 * The scenario's timeline, or undefined when it would say nothing the steps view does not: fewer than two steps or hooks
 * ran, and no step or hook made two requests.
 */
export function timelineOf(scenario: Scenario, attachments: Record<string, Attachment>): TimelineView | undefined {
  const items = inOrder(scenario);
  const origin = items.filter(ran).reduce((first, item) => Math.min(first, item.startedAt), scenario.startedAt);
  let comparable = false;
  const read = items.map((item): TimelineLane & { readonly said: string } => {
    const keyword = isStep(item) ? item.keyword.trim() : keywordOf(item);
    const text = redactLabel(isStep(item) ? item.text : item.name);
    const said = isStep(item) ? `${keyword} ${text}` : `${keyword === undefined ? "" : `${keyword} `}hook ${text}`;
    const startMs = ran(item) ? item.startedAt - origin : 0;
    const calls = exchangesOf(item, attachments, origin, said);
    comparable ||= calls.length >= 2;
    return {
      id: item.id,
      status: item.status,
      keyword,
      text,
      bar: ran(item)
        ? {
            startMs,
            durationMs: item.durationMs,
            reading: `${said}: ${fmtMs(item.durationMs)}, ${from(startMs)}, ${STATUS_LABEL[
              item.status
            ].toLowerCase()}`,
          }
        : undefined,
      assertions: assertionsOf(item, attachments, origin, said),
      requests: folded(calls, said),
      said,
    };
  });
  if (!comparable && read.filter((lane) => lane.bar).length < 2) return undefined;
  const spans: Span[] = read.flatMap((lane) => [...(lane.bar ? [lane.bar] : []), ...lane.requests]);
  const totalMs = spans.reduce(
    (most, span) => Math.max(most, span.startMs + span.durationMs),
    Math.max(scenario.durationMs, 1)
  );
  // What overlaps depends on the whole axis, so passed assertions are grouped once its length is known.
  const lanes = read.map(({ said, assertions, ...lane }): TimelineLane => ({
    ...lane,
    assertions: grouped(assertions, totalMs, said),
  }));
  return { totalMs, ticks: ticksOf(totalMs), lanes };
}
