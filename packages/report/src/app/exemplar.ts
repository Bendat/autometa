// A load's exemplars (performance-mode PF22): which of them a scenario, an error group or a failed threshold shows, and
// an exemplar's scenario view (D-132) as the report's own scenario view draws one, steps and attachments and all.
import type { LoadExemplar, LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";
import type { ViewAttachment, ViewError, ViewItem, ViewLogEntry } from "@autometa/messages/view";

import type { Attachment, ErrorInfo, HookRes, Status, StepDef, StepRes } from "../model/types.js";
import { metricKind, namesIt, scenarioIdOf } from "./load-summary.js";

/** An exemplar and its place in the record, which names it. */
export interface Example {
  readonly at: number;
  readonly exemplar: LoadExemplar;
}

const all = (record: LoadSummaryRecord): Example[] => (record.exemplars ?? []).map((exemplar, at) => ({ at, exemplar }));

export const exemplarsFor = (record: LoadSummaryRecord, places: readonly number[]): Example[] =>
  all(record).filter(({ at }) => places.includes(at));

/** A scenario's exemplars, in the record's order: its slowest, its failures, its typical one. */
export const scenarioExemplars = (record: LoadSummaryRecord, scenario: string): Example[] =>
  all(record).filter(({ exemplar }) => scenarioIdOf(exemplar) === scenario);

/** An error group as `errorGroupsOf` reads it: its key in the record's `errors`. */
export const groupExemplars = (record: LoadSummaryRecord, group: { where: string; message: string }): Example[] => {
  const key = group.where ? `${group.where}: ${group.message}` : group.message;
  return all(record).filter(({ exemplar }) => exemplar.errorGroup === key);
};

const failed = ({ exemplar }: Example): boolean => exemplar.errorGroup !== undefined;
const earliest = (examples: readonly Example[]): Example | undefined =>
  [...examples].sort((a, b) => a.exemplar.startMs - b.exemplar.startMs)[0];
const slowest = (examples: readonly Example[]): Example | undefined =>
  [...examples].sort((a, b) => b.exemplar.latencyMs - a.exemplar.latencyMs)[0];

/** The first failure of the load, for a stop that names no scenario. */
export const firstFailure = (record: LoadSummaryRecord): Example | undefined => earliest(all(record).filter(failed));

/**
 * The example a failed bound opens: of a scenario's bound on a time, its slowest; of a bound on errors (a scenario's,
 * a step's or the run's), the first that failed. Other bounds, and a bound nothing was kept for, open none.
 */
export function linkedExemplar(record: LoadSummaryRecord, outcome: LoadThresholdOutcome): Example | undefined {
  const errors = metricKind(outcome.metric) !== "time";
  const period = record.periods?.find((each) => each.name === outcome.period);
  const inPeriod = all(record).filter(
    ({ exemplar }) => !period || (exemplar.intendedMs >= period.fromMs && exemplar.intendedMs < period.toMs)
  );
  if (outcome.target === "scenario") {
    const mine = inPeriod.filter(({ exemplar }) => namesIt(outcome, exemplar.scenario, exemplar.uri));
    return errors ? earliest(mine.filter(failed)) : slowest(mine);
  }
  if (!errors) return undefined;
  if (outcome.target === "run") return earliest(inPeriod.filter(failed));
  if (outcome.target !== "step") return undefined;
  const places = record.steps
    .filter((step) => step.definition !== undefined && step.definition === outcome.name)
    .map((step) => `${step.scenario} › ${step.keyword} ${step.text}: `);
  return earliest(inPeriod.filter(({ exemplar }) => places.some((place) => exemplar.errorGroup?.startsWith(place))));
}

/** A recorded view as the report's scenario view draws it. */
export interface ExemplarScenario {
  readonly keyword: string;
  readonly steps: StepRes[];
  readonly hooks: HookRes[];
  readonly attachments: Record<string, Attachment>;
  /** What was logged outside any step or hook. */
  readonly loose: string[];
  /** A failure no step or hook owns. */
  readonly error?: ErrorInfo | undefined;
  readonly definitionOf: (step: StepRes) => StepDef | undefined;
}

const errorOf = (error: ViewError): ErrorInfo => ({
  type: error.name,
  message: error.message,
  stack: error.frames.length > 0 ? error.frames.map((frame) => frame.text).join("\n") : undefined,
});

const statusOf = (status: ViewItem["status"]): Status => (status === "running" ? "unknown" : (status as Status));

/** A log entry's media type, as the Messages stream writes it (D-134). */
const logType = ({ level, source }: ViewLogEntry): string =>
  `text/x.cucumber.log+plain${level === "info" ? "" : `;level=${level}`}${source === "log" ? "" : `;source=${source}`}`;

const fileOf = (attachment: ViewAttachment): string | undefined => attachment.fileName ?? attachment.name;

export function exemplarScenario(view: LoadExemplar["view"], stepDefs: Iterable<StepDef>): ExemplarScenario {
  const attachments: Record<string, Attachment> = {};
  let sequence = 0;
  const add = (mediaType: string, body: string, fileName?: string): string => {
    sequence += 1;
    const id = `x${sequence}`;
    attachments[id] = { id, mediaType, fileName, body, base64: false };
    return id;
  };
  const logsOf = (logs: readonly ViewLogEntry[]): string[] => logs.map((entry) => add(logType(entry), entry.text));
  const attachedOf = (list: readonly ViewAttachment[]): string[] =>
    list.map((attachment) =>
      attachment.body === undefined
        ? add("text/plain", `${attachment.mediaType}, ${attachment.bytes} bytes: not kept with the load`, fileOf(attachment))
        : add(attachment.mediaType, attachment.body, fileOf(attachment))
    );

  // An iteration runs once, so its view has one attempt.
  const attempt = view.attempts.at(-1);
  const items = attempt?.items ?? [];
  const firstStep = items.findIndex((item) => item.kind === "step");
  const steps: StepRes[] = [];
  const hooks: HookRes[] = [];
  const definitions = new Map<string, StepDef>();
  const known = [...stepDefs];
  items.forEach((item, at) => {
    const shared = {
      id: `i${at}`,
      status: statusOf(item.status),
      durationMs: item.durationMs ?? 0,
      ...(item.error ? { error: errorOf(item.error) } : {}),
      attachments: [...logsOf(item.logs), ...attachedOf(item.attachments)],
    };
    if (item.kind === "hook") {
      const named = item.text.indexOf(": ");
      hooks.push({
        ...shared,
        type: firstStep < 0 || at < firstStep ? "before" : "after",
        name: named >= 0 ? item.text.slice(named + 2) : "",
      });
      return;
    }
    const { definition } = item;
    if (definition) {
      // The run's own definition, which has the expression; else where the view says it is.
      definitions.set(
        shared.id,
        known.find((each) => each.uri === definition.file && each.line === definition.line) ?? {
          id: shared.id,
          expression: "",
          type: "",
          uri: definition.file,
          line: definition.line,
        }
      );
    }
    steps.push({
      ...shared,
      keyword: item.keyword ?? "",
      text: item.text,
      line: item.location?.line,
      isBackground: item.origin === "background",
    });
  });
  return {
    keyword: view.keyword,
    steps,
    hooks,
    attachments,
    loose: logsOf(attempt?.logs ?? []),
    ...(attempt?.error ? { error: errorOf(attempt.error) } : {}),
    definitionOf: (step) => definitions.get(step.id),
  };
}
