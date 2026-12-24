/**
 * Which of a load's examples (design performance-mode PF22) a failed bound or a scenario shows, and how the terminal
 * names one: asked by the report's cards and by the terminal summary of `autometa perf`, so they cannot differ. Strings
 * and order only, from a load-summary record.
 */
import type { LoadExemplar, LoadSummaryRecord, LoadThresholdOutcome } from "../media-types.js";
import { metricKind, namesIt, scenarioIdOf } from "./index.js";

/** A call as an exchange record names it (`@autometa/http`'s ledger). */
export interface ExchangeNaming {
  readonly method: string;
  readonly template?: string;
  readonly operationId?: string;
  readonly step?: { readonly keyword: string; readonly text: string };
}

/** `operationId`, else `METHOD template`, else the step and the method: without a spec the record has no path. */
export const operationKey = (record: ExchangeNaming): string => {
  if (record.operationId !== undefined) return record.operationId;
  if (record.template !== undefined) return `${record.method} ${record.template}`;
  return record.step ? `${record.step.keyword} ${record.step.text} › ${record.method}` : `${record.method} (outside a step)`;
};

/** An example and its place in the record's `exemplars`, which names it. */
interface Placed {
  readonly at: number;
  readonly exemplar: LoadExemplar;
}

type ScenarioEntry = LoadSummaryRecord["scenarios"][number];

const placed = (record: LoadSummaryRecord): Placed[] => (record.exemplars ?? []).map((exemplar, at) => ({ at, exemplar }));

const failed = ({ exemplar }: Placed): boolean => exemplar.errorGroup !== undefined;
const earliest = (examples: readonly Placed[]): number | undefined =>
  [...examples].sort((a, b) => a.exemplar.startMs - b.exemplar.startMs)[0]?.at;
const slowest = (examples: readonly Placed[]): number | undefined =>
  [...examples].sort((a, b) => b.exemplar.latencyMs - a.exemplar.latencyMs)[0]?.at;

/** The steps an example ran: a skipped one did not run. */
const ranSteps = (exemplar: LoadExemplar) =>
  exemplar.view.attempts.flatMap((attempt) => attempt.items).filter((item) => item.kind === "step" && item.status !== "skipped");

/** The record's steps of a definition's expression. */
const stepsOf = (record: LoadSummaryRecord, definition: string | undefined) =>
  record.steps.filter((step) => step.definition !== undefined && step.definition === definition);

const ranStep = (record: LoadSummaryRecord, definition: string | undefined, exemplar: LoadExemplar): boolean =>
  stepsOf(record, definition).some(
    (step) =>
      scenarioIdOf(step) === scenarioIdOf(exemplar) &&
      ranSteps(exemplar).some((item) => item.text === step.text && item.keyword?.trim() === step.keyword.trim())
  );

const calledOperation = (key: string | undefined, exemplar: LoadExemplar): boolean =>
  ranSteps(exemplar).some((item) =>
    item.attachments.some((attachment) => {
      if (attachment.mediaType !== "application/vnd.autometa.http-exchange+json" || attachment.body === undefined) return false;
      try {
        return operationKey(JSON.parse(attachment.body) as ExchangeNaming) === key;
      } catch {
        return false;
      }
    })
  );

function choose(record: LoadSummaryRecord, outcome: LoadThresholdOutcome, among: readonly Placed[]): number | undefined {
  const time = metricKind(outcome.metric) === "time";
  // A rate or a count of drops is about no iteration's own doing.
  if (!time && outcome.metric !== "errors" && outcome.metric !== "errorRate") return undefined;
  const period = record.periods?.find((each) => each.name === outcome.period);
  const about = among.filter(({ exemplar }) => {
    if (period && (exemplar.intendedMs < period.fromMs || exemplar.intendedMs >= period.toMs)) return false;
    if (outcome.target === "scenario") return namesIt(outcome, exemplar.scenario, exemplar.uri);
    if (outcome.target === "step") return ranStep(record, outcome.name, exemplar);
    if (outcome.target === "operation") return calledOperation(outcome.name, exemplar);
    return true;
  });
  if (time) return slowest(about);
  if (outcome.target === "step") {
    const places = stepsOf(record, outcome.name).map((step) => `${step.scenario} › ${step.keyword} ${step.text}: `);
    const there = about.filter(({ exemplar }) => places.some((place) => exemplar.errorGroup?.startsWith(place)));
    return earliest(there) ?? slowest(about);
  }
  // A call can fail an operation's bound without failing its iteration.
  if (outcome.target === "operation") return earliest(about.filter(failed)) ?? slowest(about);
  return earliest(about.filter(failed));
}

/**
 * The example a failed bound opens: of a bound on a time, the slowest of what it bounds (a scenario, the iterations that
 * ran the step or called the operation, or the run); of a bound on errors, the first that failed there.
 */
export const exampleFor = (record: LoadSummaryRecord, outcome: LoadThresholdOutcome): number | undefined =>
  choose(record, outcome, placed(record));

/** The load's first failure, for a stop that names no scenario. */
export const firstFailedExample = (record: LoadSummaryRecord): number | undefined => earliest(placed(record).filter(failed));

/**
 * The example a scenario names: the one a failed bound on it, on its steps or on their calls shows, else its first
 * failure. None for a scenario with no failed iteration and no such bound.
 */
export function scenarioExample(record: LoadSummaryRecord, entry: ScenarioEntry): number | undefined {
  const mine = placed(record).filter(({ exemplar }) => scenarioIdOf(exemplar) === scenarioIdOf(entry));
  for (const outcome of record.thresholds) {
    if (outcome.passed || outcome.target === "run") continue;
    const found = choose(record, outcome, mine);
    if (found !== undefined) return found;
  }
  return entry.errors > 0 ? earliest(mine.filter(failed)) : undefined;
}

/**
 * The terminal's line for an example; `figure` is its latency as the summary writes one. `report` says whether the run
 * writes the Messages stream a report is built from: without it, the line says how to get one.
 */
export const exampleLine = (exemplar: Pick<LoadExemplar, "worker" | "vu">, figure: string, report = true): string =>
  `Example: worker ${exemplar.worker}, VU ${exemplar.vu}, ${figure} · ${
    report ? "open it in the report" : "write the report with --format messages:<path> to open it"
  }`;
