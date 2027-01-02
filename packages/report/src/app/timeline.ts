// A scenario on its time axis: a lane for each hook and step, and in it the HTTP exchanges the step recorded. Its
// figures and words are worked out here; `ui/Timeline.tsx` only places them. Only what the steps view shows of a step or
// an exchange is taken: never a body, a header or a value.
import { keywordOf } from "../model/hooks.js";
import { redactLabel } from "../model/redact.js";
import type { Attachment, HookRes, Scenario, Status, StepRes } from "../model/types.js";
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
  /** An error status, or no response, in a step that passed: worth a look. A failed step already says so. */
  readonly flagged: boolean;
  /** What the bar says when it is read. */
  readonly reading: string;
}

export interface TimelineLane {
  readonly id: string;
  readonly status: Status;
  readonly keyword: string | undefined;
  readonly text: string;
  /** Absent for a step or hook that did not run: it has a lane and no bar. */
  readonly bar: (Span & { readonly reading: string }) | undefined;
  readonly exchanges: readonly TimelineExchange[];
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
        flagged: item.status === "passed" && (record.status === undefined || record.status >= 400),
        startMs,
        durationMs: record.durationMs,
        reading: `${method}${path ? ` ${path}` : ""}, ${outcome}: ${fmtMs(record.durationMs)}, ${from(startMs)}${retried}${error}, in ${said}`,
      },
    ];
  });
}

/** A step of 1, 2 or 5 times a power of ten that cuts `total` into no more than six parts. */
function ticksOf(total: number): number[] {
  const magnitude = 10 ** Math.floor(Math.log10(total / 6));
  const step = ([1, 2, 5, 10].find((each) => total / (each * magnitude) <= 6) ?? 10) * magnitude;
  return Array.from({ length: Math.floor(total / step + 1e-9) + 1 }, (_, at) => at * step);
}

/**
 * The scenario's timeline, or undefined when there is nothing to compare: fewer than two timed items (steps and hooks
 * that ran, and HTTP exchanges).
 */
export function timelineOf(scenario: Scenario, attachments: Record<string, Attachment>): TimelineView | undefined {
  const items = inOrder(scenario);
  const origin = items.filter(ran).reduce((first, item) => Math.min(first, item.startedAt), scenario.startedAt);
  const lanes = items.map((item): TimelineLane => {
    const keyword = isStep(item) ? item.keyword.trim() : keywordOf(item);
    const text = redactLabel(isStep(item) ? item.text : item.name);
    const said = isStep(item) ? `${keyword} ${text}` : `${keyword === undefined ? "" : `${keyword} `}hook ${text}`;
    const startMs = ran(item) ? item.startedAt - origin : 0;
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
      exchanges: exchangesOf(item, attachments, origin, said),
    };
  });
  const spans: Span[] = lanes.flatMap((lane) => [...(lane.bar ? [lane.bar] : []), ...lane.exchanges]);
  if (spans.length < 2) return undefined;
  const totalMs = spans.reduce(
    (most, span) => Math.max(most, span.startMs + span.durationMs),
    Math.max(scenario.durationMs, 1)
  );
  return { totalMs, ticks: ticksOf(totalMs), lanes };
}
