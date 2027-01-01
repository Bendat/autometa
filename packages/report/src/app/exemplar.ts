// A load's exemplars (performance-mode PF22): which of them a scenario, an error group or a failed threshold shows, and
// an exemplar's scenario view (D-132) as the report's own scenario view draws one, steps and attachments and all.
import type { LoadExemplar, LoadSummaryRecord, LoadThresholdOutcome } from "@autometa/messages";
import { exampleFor, firstFailedExample } from "@autometa/messages/internal";
import type { ViewAttachment, ViewError, ViewItem, ViewLogEntry } from "@autometa/messages/view";

import { hookKeywordOf, hookPlaceOf } from "../model/hooks.js";
import type { Attachment, ErrorInfo, HookRes, Status, StepDef, StepRes } from "../model/types.js";
import { scenarioIdOf, stepsOf, type ErrorPlace } from "./load-summary.js";

/** A hook's own name in its label, which is its keyword, then `: ` and the name, or the keyword alone or with `hook`. */
const nameIn = (label: string, keyword: string): string => {
  if (label.startsWith(`${keyword}: `)) return label.slice(keyword.length + 2);
  return label === keyword || label === `${keyword} hook` ? "" : label;
};

/**
 * Where an exemplar's failure was, for `errorsGatedAt`: the period it was due in, its scenario, and the step it failed
 * in, the record's step at that place in the scenario with that text. Neither, when the record cannot say.
 */
export function failurePlaceOf(record: LoadSummaryRecord, exemplar: LoadExemplar): ErrorPlace {
  const period = record.periods?.find((each) => exemplar.intendedMs >= each.fromMs && exemplar.intendedMs < each.toMs);
  const steps = (exemplar.view.attempts.at(-1)?.items ?? []).filter((item) => item.kind === "step");
  const at = steps.findIndex((item) => item.status === "failed");
  const failed = steps[at];
  const definition =
    failed && stepsOf(record, scenarioIdOf(exemplar)).find((step) => step.index === at && step.text === failed.text)?.definition;
  return {
    ...(period ? { period: period.name } : {}),
    scenario: exemplar,
    ...(definition === undefined ? {} : { definition }),
  };
}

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

const placeOf = (record: LoadSummaryRecord, at: number | undefined): Example | undefined =>
  at === undefined ? undefined : { at, exemplar: (record.exemplars as readonly LoadExemplar[])[at] as LoadExemplar };

/** The first failure of the load, for a stop that names no scenario. */
export const firstFailure = (record: LoadSummaryRecord): Example | undefined => placeOf(record, firstFailedExample(record));

/** The example a failed bound opens: the choice the terminal makes too (`exampleFor`). */
export const linkedExemplar = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome): Example | undefined =>
  placeOf(record, exampleFor(record, outcome));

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
      // Its kind is what its view says, never where it sits among the steps. A view that does not say shows the label.
      const kind = item.hook;
      const place = kind === undefined ? undefined : hookPlaceOf(kind);
      hooks.push({
        ...shared,
        ...(place === undefined ? {} : { type: place }),
        ...(kind === undefined ? {} : { hook: kind }),
        name: kind === undefined ? item.text : nameIn(item.text, hookKeywordOf(kind)),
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
