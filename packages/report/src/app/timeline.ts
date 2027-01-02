// A scenario on its time axis: a lane for each hook and step, and in it the HTTP exchanges the step recorded. Its
// figures and words are worked out here; `ui/Timeline.tsx` only places them. Only what the steps view shows of a step or
// an exchange is taken: never a body, a header or a value.
import { keywordOf } from "../model/hooks.js";
import { redactLabel } from "../model/redact.js";
import type { Attachment, HookRes, Scenario, Status, StepRes } from "../model/types.js";
import { callOf, foldRepeats, isWrong } from "./exchange.js";
import { fmtMs, STATUS_LABEL } from "./format.js";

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

export interface TimelineLane {
  readonly id: string;
  readonly status: Status;
  readonly keyword: string | undefined;
  readonly text: string;
  /** Absent for a step or hook that did not run: it has a lane and no bar. */
  readonly bar: (Span & { readonly reading: string }) | undefined;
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
    const made = callOf(attachment, items[at + 1]);
    if (!made || attachment.at === undefined) return [];
    const { record, method, path } = made;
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
        wrong: isWrong(record.status),
        flagged: item.status === "passed" && isWrong(record.status),
        startMs,
        durationMs: record.durationMs,
        reading: `${method}${path ? ` ${path}` : ""}, ${outcome}: ${fmtMs(record.durationMs)}, ${from(startMs)}${retried}${error}, in ${said}`,
      },
    ];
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
  const lanes = items.map((item): TimelineLane => {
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
      requests: foldRepeats(calls, (call) => call).map((fold) =>
        "one" in fold ? fold.one : runOf(fold.many, fold.path, said)
      ),
    };
  });
  if (!comparable && lanes.filter((lane) => lane.bar).length < 2) return undefined;
  const spans: Span[] = lanes.flatMap((lane) => [...(lane.bar ? [lane.bar] : []), ...lane.requests]);
  const totalMs = spans.reduce(
    (most, span) => Math.max(most, span.startMs + span.durationMs),
    Math.max(scenario.durationMs, 1)
  );
  return { totalMs, ticks: ticksOf(totalMs), lanes };
}
