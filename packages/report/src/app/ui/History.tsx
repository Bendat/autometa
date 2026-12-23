import { useVirtualizer } from "@tanstack/react-virtual";
import { useMemo, useRef } from "preact/hooks";

import {
  statusOfCode,
  type Flakiness,
  type HistoryPoint,
  type Series,
} from "../../model/history.js";
import { passRateOf } from "../../model/history.js";
import { SEVERITY, type Scenario } from "../../model/types.js";
import {
  fmtDate,
  fmtEnds,
  fmtMs,
  fmtSpan,
  plural,
  STATUS_LABEL,
} from "../format.js";
import {
  density,
  flaky,
  history,
  hOnlyFlaky,
  hQuery,
  hSort,
  run,
  series,
  statusOf,
  type HistorySort,
} from "../state.js";
import { Icon, StatusMark } from "./icons.js";

const labelOf = (code: string): string =>
  code === "-"
    ? "not in the run"
    : STATUS_LABEL[statusOfCode(code) ?? "unknown"];

/** "passed 4, failed 2, passed": the codes with runs of the same one folded, for a text alternative. */
const describeCodes = (codes: string): string => {
  const parts: string[] = [];
  for (let at = 0; at < codes.length; ) {
    let end = at;
    while (end < codes.length && codes[end] === codes[at]) {
      end++;
    }
    const length = end - at;
    parts.push(
      `${labelOf(codes[at] as string).toLowerCase()}${
        length > 1 ? ` ${length} times` : ""
      }`
    );
    at = end;
  }
  return parts.join(", ");
};

/**
 * One cell a run, oldest to newest: the shape of a scenario's history at a glance. Absent runs are
 * hollow. The text alternative says the same in words.
 */
export function Spark({ codes, max = 30 }: { codes: string; max?: number }) {
  const shown = codes.slice(-max);
  return (
    <span
      class="spark"
      role="img"
      aria-label={`The last ${plural(
        shown.length,
        "run"
      )}, oldest to newest: ${describeCodes(shown)}`}
    >
      {[...shown].map((code, at) => (
        <i
          key={at}
          class={code === "-" ? "gap" : `s-${statusOfCode(code) ?? "unknown"}`}
        />
      ))}
    </span>
  );
}

/** A run's pass rate and what it was, in one sentence. */
const runLabel = (point: HistoryPoint): string =>
  `Run ${point.label ?? fmtDate(point.at)}, ${fmtDate(point.at)}, ${fmtMs(
    point.durationMs
  )}, ${Math.round(passRateOf(point.totals) * 10) / 10}% passed, ${
    point.totals.failed ?? 0
  } failed${point.totals.held ? `, ${point.totals.held} held` : ""}`;

/** The runs as thin columns, oldest to newest: height is the pass rate. Each links to its CI run when it has one. */
function RunStrip({ points }: { points: readonly HistoryPoint[] }) {
  const ends = fmtEnds(
    (points[0] as HistoryPoint).at,
    (points[points.length - 1] as HistoryPoint).at
  );
  return (
    <ol class="runs" aria-label="Runs, oldest to newest">
      {points.map((point, at) => {
        const last = at === points.length - 1;
        const label = runLabel(point);
        const column = (
          <span class="runcol" aria-hidden="true">
            <i style={{ height: `${passRateOf(point.totals)}%` }} />
          </span>
        );
        return (
          <li key={`${point.id}-${point.at}`} class={last ? "last" : ""}>
            {point.url ? (
              <a
                href={point.url}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={label}
                title={label}
              >
                {column}
              </a>
            ) : (
              <span role="img" aria-label={label} title={label}>
                {column}
              </span>
            )}
            <span class="runlbl" aria-hidden="true">
              {last ? ends[1] : at === 0 ? ends[0] : ""}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

interface Line {
  scenario: Scenario;
  codes: string;
  /** Mean duration over the runs it ran in. */
  average: number;
  found: Flakiness | undefined;
}

const average = (one: Series | undefined): number => {
  if (one === undefined) {
    return 0;
  }
  const ran = one.durations.filter((_, at) => one.codes[at] !== "-");
  return ran.length === 0 ? 0 : ran.reduce((a, b) => a + b, 0) / ran.length;
};

const SORTS: [HistorySort, string][] = [
  ["problems", "Problems first"],
  ["flaky", "Most flaky"],
  ["failing", "Failing longest"],
  ["slow", "Slowest on average"],
  ["name", "Name"],
];

/** Worst current status first, then how long it has failed, then how flaky it is. */
const problemsFirst = (a: Line, b: Line): number =>
  SEVERITY.indexOf(statusOf(a.scenario)) -
    SEVERITY.indexOf(statusOf(b.scenario)) ||
  (b.found?.failingFor ?? 0) - (a.found?.failingFor ?? 0) ||
  (b.found?.score ?? 0) - (a.found?.score ?? 0) ||
  (b.found?.flips ?? 0) - (a.found?.flips ?? 0) ||
  a.scenario.name.localeCompare(b.scenario.name);

const COMPARE: Record<HistorySort, (a: Line, b: Line) => number> = {
  problems: problemsFirst,
  flaky: (a, b) =>
    (b.found?.score ?? 0) - (a.found?.score ?? 0) ||
    (b.found?.flips ?? 0) - (a.found?.flips ?? 0) ||
    problemsFirst(a, b),
  failing: (a, b) =>
    (b.found?.failingFor ?? 0) - (a.found?.failingFor ?? 0) ||
    problemsFirst(a, b),
  slow: (a, b) => b.average - a.average || problemsFirst(a, b),
  name: (a, b) => a.scenario.name.localeCompare(b.scenario.name),
};

export function HistoryPage() {
  const current = run.value;
  const points = history.value;
  const height = density.value === "compact" ? 28 : 36;
  const query = hQuery.value;
  const sort = hSort.value;
  const only = hOnlyFlaky.value;
  const all = useMemo<Line[]>(
    () =>
      (current?.scenarios ?? []).map((scenario) => {
        const one = series.value.get(scenario.key);
        return {
          scenario,
          codes: one?.codes ?? "",
          average: average(one),
          found: flaky.value.get(scenario.key),
        };
      }),
    [current, points]
  );
  const lines = useMemo(() => {
    const term = query.trim().toLowerCase();
    return all
      .filter(
        (line) =>
          (!only || line.found?.flaky) &&
          (term === "" || line.scenario.name.toLowerCase().includes(term))
      )
      .sort(COMPARE[sort]);
  }, [all, query, sort, only]);
  const parent = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: lines.length,
    getScrollElement: () => parent.current,
    estimateSize: () => height,
    overscan: 12,
  });
  if (!current || points.length === 0) {
    return null;
  }
  const first = points[0] as HistoryPoint;
  const newest = points[points.length - 1] as HistoryPoint;
  const flakyCount = all.filter((line) => line.found?.flaky).length;
  if (points.length === 1) {
    return (
      <div class="hist single sheet">
        <div class="sec-head">
          <h2>History</h2>
          <span class="muted">1 run, {fmtDate(first.at)}</span>
        </div>
        <RunStrip points={points} />
        <p class="muted">
          This is the first run in the history. Build the next report from the
          same history file and this tab will show how each scenario has gone
          from run to run, which ones flip between pass and fail, and the trend
          in pass rate, failures and time.
        </p>
      </div>
    );
  }
  return (
    <div class="hist sheet">
      <div class="sec-head">
        <h2>History</h2>
        <span class="muted">
          {plural(points.length, "run")}, {fmtSpan(first.at, newest.at)}
        </span>
      </div>
      <RunStrip points={points} />
      <div class="histbar" role="search">
        <label class="field sm">
          <span class="sr">Filter scenarios by name</span>
          <input
            id="hq"
            type="search"
            placeholder="Filter by name"
            value={query}
            onInput={(event) =>
              (hQuery.value = (event.target as HTMLInputElement).value)
            }
          />
        </label>
        <label class="sr" for="hs">
          Sort scenarios
        </label>
        <select
          id="hs"
          class="chip"
          value={sort}
          onChange={(event) =>
            (hSort.value = (event.target as HTMLSelectElement)
              .value as HistorySort)
          }
        >
          {SORTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <button
          class="chip"
          aria-pressed={only}
          onClick={() => (hOnlyFlaky.value = !only)}
        >
          Flaky only
        </button>
        <span class="muted small" aria-live="polite">
          {plural(lines.length, "scenario")} · {flakyCount} flaky
        </span>
      </div>
      <div
        ref={parent}
        class="hscroll"
        role="table"
        tabIndex={0}
        aria-label="Scenario history"
        aria-rowcount={lines.length + 1}
      >
        <div role="rowgroup" class="hheadgroup">
          <div class="hhead" role="row" aria-rowindex={1}>
            <span role="columnheader">
              <span class="sr">Now</span>
            </span>
            <span role="columnheader">Scenario</span>
            <span role="columnheader">Status per run, oldest to newest</span>
            <span role="columnheader" class="r">
              Flips
            </span>
            <span role="columnheader" class="r">
              Fails
            </span>
            <span role="columnheader" class="r">
              Avg time
            </span>
          </div>
        </div>
        <div
          class="hspace"
          style={{ height: virtual.getTotalSize() }}
          role="rowgroup"
        >
          {virtual.getVirtualItems().map((item) => {
            const line = lines[item.index] as Line;
            const { scenario, found } = line;
            const quiet =
              !found?.flips &&
              !found?.failures &&
              statusOf(scenario) === "passed";
            return (
              <div
                key={scenario.key}
                class={`hrow ${quiet ? "quiet" : ""}`}
                role="row"
                aria-rowindex={item.index + 2}
                style={{ top: item.start, height }}
              >
                <span role="cell">
                  <StatusMark status={statusOf(scenario)} size={14} />
                </span>
                <span role="cell" class="hname">
                  <a href={`#/s/${scenario.key}`} title={scenario.name}>
                    {scenario.name}
                  </a>
                  {found?.flaky && (
                    <span
                      class="flk"
                      title={`Flaky: ${found.flips} flips in ${found.runs} runs`}
                    >
                      <Icon name="flaky" size={12} label="flaky" />
                    </span>
                  )}
                </span>
                <span role="cell">
                  <Spark codes={line.codes} />
                </span>
                <span role="cell" class={`num r ${found?.flips ? "" : "zero"}`}>
                  {found?.flips ?? 0}
                </span>
                <span
                  role="cell"
                  class={`num r ${found?.failures ? "" : "zero"}`}
                >
                  {found?.failures ?? 0}
                </span>
                <span role="cell" class="num r">
                  {line.average ? fmtMs(line.average) : ""}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      {lines.length === 0 && (
        <p class="empty">
          {only
            ? "No scenario is flaky in this history."
            : "No scenario matches the filter."}
        </p>
      )}
    </div>
  );
}

/**
 * What the history says about one scenario, in a line: its runs, whether it just broke or has been
 * broken a while, whether it is flaky, and when it last passed.
 */
export function HistoryLine({ scenario }: { scenario: Scenario }) {
  const one = series.value.get(scenario.key);
  const found = flaky.value.get(scenario.key);
  const points = history.value;
  if (one === undefined || found === undefined || points.length < 2) {
    return null;
  }
  const lastPass =
    found.lastPass === undefined ? undefined : points[found.lastPass];
  const sentences: string[] = [];
  if (found.failingFor !== undefined && found.runs >= 2) {
    if (found.failingFor === 1 && found.lastPass !== undefined) {
      sentences.push("New since the last run.");
    } else if (found.failingFor > 1) {
      sentences.push(`Failing for ${found.failingFor} runs.`);
    }
  }
  if (found.flaky) {
    sentences.push(
      `Flaky: ${plural(found.flips, "flip")} between pass and fail in ${plural(
        found.runs,
        "run"
      )}.`
    );
  }
  if (found.failingFor !== undefined) {
    sentences.push(
      lastPass
        ? `Last passed ${
            lastPass.label ? `in run ${lastPass.label} ` : ""
          }on ${fmtDate(lastPass.at)}.`
        : "It has not passed in the recorded history."
    );
  }
  if (sentences.length === 0) {
    return null;
  }
  return (
    <p class="why-hist">
      <Spark codes={one.codes} />
      <span>{sentences.join(" ")}</span>
    </p>
  );
}
