// A large spec on the Coverage tab, by area (D-176). A spec of AREA_THRESHOLD operations or more is
// grouped into areas (a tag when the spec's tags mean something, else the start of the path), and the
// areas are ranked by need: the ones the run touched that still have gaps, least covered first; the
// complete ones in one line; the untouched folded away. Every figure is a count of fields of the
// coverage document; the headline says what the run did where it went, and the whole API on a quieter line.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";

import {
  areasOf,
  distinctOperations,
  gapWords,
  methodFigures,
  orderOperations,
  rankAreas,
  readsAndWrites,
  statusClasses,
  touchedFigure,
  type Area,
  type Grouping,
  type Share,
} from "../../model/coverage-areas.js";
import type { CoverageDoc, OperationCoverage } from "../../model/coverage.js";
import { coverageTrend } from "../../model/history.js";
import { plural } from "../format.js";
import { history } from "../state.js";
import {
  Donut,
  OperationDetail,
  StatusChips,
  reducedMotion,
} from "./CoverageParts.js";
import { Icon } from "./icons.js";

const number = (value: number): string => value.toLocaleString("en");
const percent = (share: Share): number =>
  share.total === 0 ? 0 : Math.round((100 * share.called) / share.total);

// ---- the headline -------------------------------------------------------------------------------------

function Trend({ label }: { label: string }) {
  const trend = coverageTrend(history.value, label);
  if (trend === undefined) {
    return null;
  }
  const { percents, delta } = trend;
  const width = 168;
  const height = 40;
  const low = Math.min(...percents) - 4;
  const high = Math.max(...percents) + 4;
  const points = percents.map((value, at) => [
    Math.round(((at * (width - 8)) / (percents.length - 1) + 4) * 10) / 10,
    Math.round(
      (height - 4 - ((value - low) * (height - 8)) / (high - low)) * 10
    ) / 10,
  ]);
  const last = points.at(-1) ?? [0, 0];
  const first = Math.round(percents[0] ?? 0);
  const now = Math.round(percents.at(-1) ?? 0);
  const change =
    delta === 0
      ? "no change since last run"
      : `${delta > 0 ? "+" : ""}${delta} ${
          Math.abs(delta) === 1 ? "pt" : "pts"
        } since last run`;
  return (
    <div class="cv-trend">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Coverage of the areas this run touched over the last ${percents.length} runs: ${first}% to ${now}%`}
      >
        <path
          d={`M${points.map(([x, y]) => `${x} ${y}`).join(" L")}`}
          fill="none"
          class="cv-line"
          stroke-width="1.6"
          stroke-linejoin="round"
          stroke-linecap="round"
        />
        <circle cx={last[0]} cy={last[1]} r="3" class="cv-dot-now" />
      </svg>
      <span class="muted cv-trend-note">{change}</span>
    </div>
  );
}

function countsLine(gaps: number, complete: number, untouched: number): string {
  return [
    gaps > 0
      ? `${plural(gaps, "area")} ${gaps === 1 ? "has" : "have"} gaps`
      : "",
    complete > 0 ? `${complete} complete` : "",
    untouched > 0 ? `${untouched} not touched` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

// ---- the rows -----------------------------------------------------------------------------------------

/** One cell a operation: filled when every status was seen, half when some were, empty when never called. */
const cellClass = (op: OperationCoverage): string =>
  op.state === "full" ? "hf" : op.state === "partial" ? "hp" : "hn";
const CELL_WORDS: Record<OperationCoverage["state"], string> = {
  full: "every declared status seen",
  partial: "called, some statuses not seen",
  "not-hit": "never called",
};

function Strip({ operations }: { operations: readonly OperationCoverage[] }) {
  return (
    <span class="cv-strip" aria-hidden="true">
      {operations.map((op, at) => (
        <i
          key={`${op.id}-${at}`}
          class={`hc ${cellClass(op)}`}
          title={`${op.method} ${op.path} · ${CELL_WORDS[op.state]}`}
        />
      ))}
    </span>
  );
}

function Calls({ op, most }: { op: OperationCoverage; most: number }) {
  if (op.state === "not-hit") {
    return null;
  }
  const width = Math.max(4, Math.round((64 * op.exchanges) / most));
  return (
    <span class="cv-calls">
      <span class="cv-cb" style={{ width: `${width}px` }} aria-hidden="true" />
      <span class="muted">{plural(op.exchanges, "call")}</span>
    </span>
  );
}

function Legend() {
  return (
    <ul class="cv-akey" aria-label="Key to the strip and the chips">
      <li>
        <i class="hc hf" aria-hidden="true" />
        all statuses seen
      </li>
      <li>
        <i class="hc hp" aria-hidden="true" />
        some seen
      </li>
      <li>
        <i class="hc hn" aria-hidden="true" />
        never called
      </li>
      <li class="cv-keysep" aria-hidden="true" />
      <li>
        <span class="cv-chip seen" aria-hidden="true">
          200
        </span>{" "}
        seen
      </li>
      <li>
        <span class="cv-chip unseen" aria-hidden="true">
          400
        </span>{" "}
        not seen
      </li>
    </ul>
  );
}

function Classes({ operations }: { operations: readonly OperationCoverage[] }) {
  const classes = statusClasses(operations);
  if (classes.length === 0) {
    return null;
  }
  return (
    <span class="cv-classes">
      {classes.map((entry, at) => (
        <span key={entry.class}>
          {at > 0 && " "}
          <span class={`cv-cls ${entry.seen === 0 ? "none" : ""}`}>
            <b>{entry.class}</b>{" "}
            <span class="cv-abar sm" aria-hidden="true">
              <span
                style={{ width: `${(100 * entry.seen) / entry.declared}%` }}
              />
            </span>{" "}
            <span class="muted">
              {entry.seen}/{entry.declared}
              {entry.seen === 0 && " · none seen"}
            </span>
          </span>
        </span>
      ))}
    </span>
  );
}

interface RowProps {
  area: Area;
  /** The operations of the area to list: all of them, or the ones a search and filter let through. */
  shown: readonly OperationCoverage[];
  rowId: string;
  open: boolean;
  toggle: () => void;
  openOps: ReadonlySet<string>;
  toggleOp: (id: string) => void;
  doc: CoverageDoc;
}

function AreaRow({
  area,
  shown,
  rowId,
  open,
  toggle,
  openOps,
  toggleOp,
  doc,
}: RowProps) {
  const { figures } = area;
  const ordered = useMemo(() => orderOperations(shown), [shown]);
  const most = Math.max(1, ...ordered.map((op) => op.exchanges));
  return (
    <div class={`cv-area ${open ? "open" : ""}`}>
      <button
        id={`${rowId}-h`}
        class="cv-ahead"
        aria-expanded={open}
        aria-controls={`${rowId}-b`}
        onClick={toggle}
      >
        <span class="chev" aria-hidden="true">
          <Icon name="chevron" size={14} />
        </span>
        <span class="cv-atitle">
          <span class="cv-aname mono">{area.name}</span>
          {area.group !== undefined && (
            <span class="cv-agroup muted">{area.group}</span>
          )}
        </span>
        <span class="cv-acount">
          <b>{figures.called}</b> of {figures.total} called
        </span>
        <span class="cv-abar" aria-hidden="true">
          <span
            style={{
              width: `${
                figures.total === 0 ? 0 : (100 * figures.called) / figures.total
              }%`,
            }}
          />
        </span>
        <span class="cv-agap muted">{gapWords(figures)}</span>
        <span class="cv-hov">
          <Strip operations={area.operations} />
        </span>
      </button>
      {open && (
        <div
          id={`${rowId}-b`}
          class="cv-abody"
          role="region"
          aria-labelledby={`${rowId}-h`}
        >
          <div class="cv-bodyhead">
            <Classes operations={area.operations} />
            <Legend />
          </div>
          <div class="cv-tablewrap">
            <table class="cv-aops">
              <caption class="sr">Operations of {area.name}</caption>
              <tbody>
                {ordered.map((op, at) => {
                  const isOpen = openOps.has(op.id);
                  const id = `${rowId}-o${at}`;
                  return [
                    <tr
                      key={`${op.id}-${at}`}
                      class={`cv-aop s-${op.state} ${isOpen ? "open" : ""}`}
                    >
                      <td class="cv-m method">{op.method}</td>
                      <td class="cv-p">
                        <button
                          class="cv-opbtn"
                          data-op={op.id}
                          aria-expanded={isOpen}
                          aria-controls={`${id}-d`}
                          onClick={() => toggleOp(op.id)}
                        >
                          <span class="chev" aria-hidden="true">
                            <Icon name="chevron" size={14} />
                          </span>
                          <code class="plain">{op.path}</code>
                          {op.deprecated && (
                            <span class="cv-tag">deprecated</span>
                          )}
                          <span class="sr"> {op.id}</span>
                        </button>
                      </td>
                      <td class="cv-st">
                        <StatusChips op={op} neverCalled="words" />
                      </td>
                      <td class="cv-cl">
                        <Calls op={op} most={most} />
                      </td>
                    </tr>,
                    isOpen && (
                      <tr key={`${op.id}-${at}-d`} class="cv-drow">
                        <td colSpan={4} id={`${id}-d`}>
                          <OperationDetail op={op} findings={doc.findings} />
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- the view -----------------------------------------------------------------------------------------

const matchesQuery = (op: OperationCoverage, query: string): boolean => {
  const haystack = `${op.method} ${op.path} ${op.id} ${op.tags.join(
    " "
  )}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => haystack.includes(term));
};

export function AreaView({
  doc,
  index,
  label,
  openOps,
  toggleOp,
  reveal,
  revealed,
}: {
  doc: CoverageDoc;
  index: number;
  /** The key the history keeps this document's figure under. */
  label: string;
  openOps: ReadonlySet<string>;
  toggleOp: (id: string) => void;
  /** An operation to bring into view, opened from a finding. */
  reveal: string | null;
  revealed: () => void;
}) {
  const { grouping, areas } = useMemo(
    () => areasOf(doc.operations, doc.tagGroups),
    [doc]
  );
  const ranked = useMemo(() => rankAreas(areas), [areas]);
  const touchedAreas = useMemo(
    () => [...ranked.gaps, ...ranked.complete],
    [ranked]
  );
  const figure = touchedFigure(touchedAreas.length > 0 ? touchedAreas : areas);
  const touchedOps = useMemo(
    () =>
      touchedAreas.length > 0
        ? distinctOperations(touchedAreas)
        : distinctOperations(areas),
    [touchedAreas, areas]
  );
  const methods = useMemo(() => methodFigures(touchedOps), [touchedOps]);
  const split = useMemo(() => readsAndWrites(touchedOps), [touchedOps]);

  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [notFull, setNotFull] = useState(false);
  const [everyArea, setEveryArea] = useState(false);
  const [panel, setPanel] = useState(false);
  const [openAreas, setOpenAreas] = useState<ReadonlySet<string>>(
    new Set(ranked.gaps[0] ? [ranked.gaps[0].name] : [])
  );
  const [completeShown, setCompleteShown] = useState<ReadonlySet<string>>(
    new Set()
  );
  const [untouchedOpen, setUntouchedOpen] = useState(touchedAreas.length === 0);
  const [focusOp, setFocusOp] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const filtering = query.trim() !== "" || picked.size > 0 || notFull;
  const passes = (op: OperationCoverage): boolean =>
    (picked.size === 0 || picked.has(op.method.toUpperCase())) &&
    (!notFull || op.state !== "full") &&
    matchesQuery(op, query);
  const flip = <T,>(set: ReadonlySet<T>, value: T): Set<T> => {
    const next = new Set(set);
    if (!next.delete(value)) {
      next.add(value);
    }
    return next;
  };
  const clear = (): void => {
    setQuery("");
    setPicked(new Set());
    setNotFull(false);
  };

  // An operation opened from a finding is shown whatever the filters say, in its own area, which is opened
  // wherever it was folded.
  useEffect(() => {
    if (reveal === null) {
      return;
    }
    clear();
    const home = [...ranked.gaps, ...ranked.complete, ...ranked.untouched].find(
      (area) => area.operations.some((op) => op.id === reveal)
    );
    if (home !== undefined) {
      setOpenAreas((current) => new Set(current).add(home.name));
      if (ranked.complete.includes(home)) {
        setCompleteShown((current) => new Set(current).add(home.name));
      }
      if (ranked.untouched.includes(home)) {
        setUntouchedOpen(true);
      }
    }
    setFocusOp(reveal);
    revealed();
  }, [reveal]);
  useEffect(() => {
    if (focusOp === null) {
      return;
    }
    const button = [
      ...(root.current?.querySelectorAll<HTMLElement>(".cv-opbtn") ?? []),
    ].find((candidate) => candidate.getAttribute("data-op") === focusOp);
    button?.focus?.({ preventScroll: true });
    button?.scrollIntoView?.({
      block: "nearest",
      behavior: reducedMotion() ? "auto" : "smooth",
    });
    setFocusOp(null);
  }, [focusOp]);

  const rowFor = (area: Area, forceOpen = false) => {
    const shown = filtering ? area.operations.filter(passes) : area.operations;
    if (filtering && shown.length === 0) {
      return null;
    }
    const at = areas.indexOf(area);
    return (
      <AreaRow
        key={`${area.name}-${at}`}
        area={area}
        shown={shown}
        rowId={`cv${index}-a${at}`}
        open={forceOpen || openAreas.has(area.name)}
        toggle={() => setOpenAreas(flip(openAreas, area.name))}
        openOps={openOps}
        toggleOp={toggleOp}
        doc={doc}
      />
    );
  };

  const matching = filtering
    ? distinctOperations(areas).filter(passes).length
    : 0;
  const whole = doc.measures.operations;
  const statuses = doc.measures.statuses;
  const allTouched = ranked.untouched.length === 0;
  const nothingTouched = touchedAreas.length === 0;
  const sentence = nothingTouched
    ? `No operation of the ${number(figure.total)} was called`
    : `${number(figure.called)} of the ${number(
        figure.total
      )} operations in the areas this run touched were called`;
  const scope = [
    everyArea ? "all areas" : "touched areas only",
    notFull ? "not fully covered" : "",
  ]
    .filter(Boolean)
    .join(", ");
  const filterOn = notFull || everyArea;
  const grouped: Record<Grouping, string> = {
    tag: "Area (by tag)",
    path: "Area (by path)",
  };
  const ordered = everyArea
    ? [...ranked.gaps, ...ranked.complete, ...ranked.untouched]
    : ranked.gaps;
  return (
    <div class="cv-scale" ref={root}>
      <div class="cv-head2">
        <Donut
          size={88}
          covered={figure.called}
          total={figure.total}
          label={
            nothingTouched
              ? `${figure.called} of ${figure.total} operations called`
              : `${figure.called} of ${figure.total} operations called in the areas this run touched`
          }
        >
          {`${percent(figure)}%`}
        </Donut>
        <div class="cv-headtxt">
          <p class="cv-sentence">{sentence}</p>
          <p class="cv-counts muted">
            {countsLine(
              ranked.gaps.length,
              ranked.complete.length,
              ranked.untouched.length
            )}
          </p>
          <p class="cv-whole muted">
            {allTouched || nothingTouched
              ? `Statuses ${number(statuses.covered)} of ${number(
                  statuses.total
                )} seen`
              : `Whole API: ${number(whole.covered)} of ${number(
                  whole.total
                )} operations (${
                  whole.percent === null ? 0 : Math.round(whole.percent)
                }%) · statuses ${number(statuses.covered)} of ${number(
                  statuses.total
                )}`}
          </p>
          {doc.findings.length > 0 && (
            <p class="cv-whole muted">
              <a
                href="#cv-findings"
                onClick={(event) => {
                  event.preventDefault();
                  (event.currentTarget as HTMLElement)
                    .closest(".cv-spec")
                    ?.querySelector(".cv-findings")
                    ?.scrollIntoView?.({
                      behavior: reducedMotion() ? "auto" : "smooth",
                    });
                }}
              >
                {doc.findings.length} seen but not in the spec
              </a>
            </p>
          )}
        </div>
        <Trend label={label} />
      </div>

      <div class="cv-tools" role="search">
        <label class="field sm cv-search">
          <span class="sr">Filter operations</span>
          <Icon name="search" size={14} />
          <input
            type="search"
            placeholder="Filter operations, e.g. loans or PATCH"
            value={query}
            onInput={(event) =>
              setQuery((event.target as HTMLInputElement).value)
            }
          />
        </label>
        <button
          class={`btn cv-filter-btn ${filterOn ? "on" : ""}`}
          aria-expanded={panel}
          aria-controls={`cv${index}-filters`}
          onClick={() => setPanel(!panel)}
        >
          <Icon name="filter" size={14} />
          Filter
        </button>
        <span class="muted cv-scope">{scope}</span>
      </div>
      {panel && (
        <div class="cv-filters" id={`cv${index}-filters`}>
          <div class="cv-fgroup" role="group" aria-label="Operations shown">
            <span class="muted">Show</span>
            <div class="seg">
              <button aria-pressed={!notFull} onClick={() => setNotFull(false)}>
                Every operation
              </button>
              <button aria-pressed={notFull} onClick={() => setNotFull(true)}>
                Not fully covered
              </button>
            </div>
          </div>
          <div class="cv-fgroup" role="group" aria-label="Areas shown">
            <span class="muted">Areas</span>
            <div class="seg">
              <button
                aria-pressed={!everyArea}
                onClick={() => setEveryArea(false)}
              >
                Touched by this run
              </button>
              <button
                aria-pressed={everyArea}
                onClick={() => setEveryArea(true)}
              >
                All areas
              </button>
            </div>
          </div>
        </div>
      )}

      <div class="cv-methods" role="group" aria-label="Show only these methods">
        {methods.map((entry) => (
          <button
            key={entry.method}
            class="cv-mth"
            aria-pressed={picked.has(entry.method)}
            title={`Show only ${entry.method} operations`}
            onClick={() => setPicked(flip(picked, entry.method))}
          >
            <span class="cv-mname method">{entry.method}</span>
            <span class="cv-mbar" aria-hidden="true">
              <span style={{ width: `${percent(entry)}%` }} />
            </span>
            <span class="cv-mshare muted">
              {entry.called}/{entry.total}
            </span>
          </button>
        ))}
        <span class="cv-rw muted">
          {`reads ${
            split.reads.total === 0 ? "–" : `${percent(split.reads)}%`
          } · writes ${
            split.writes.total === 0 ? "–" : `${percent(split.writes)}%`
          } called`}
        </span>
      </div>

      {filtering && (
        <p class="cv-foundrow" role="status">
          <span class="cv-found">
            {matching === 0
              ? "No operation matches"
              : matching === 1
              ? "1 operation matches"
              : `${number(matching)} operations match`}
          </span>{" "}
          <button class="linkish" onClick={clear}>
            Clear
          </button>
        </p>
      )}

      <div class="cv-areas">
        <div class="cv-areas-head muted" aria-hidden="true">
          <span />
          <span>{grouped[grouping]}</span>
          <span>Operations</span>
          <span />
          <span>Gaps</span>
          <span />
        </div>
        {filtering ? (
          [...ranked.gaps, ...ranked.complete, ...ranked.untouched].map(
            (area) => rowFor(area, true)
          )
        ) : (
          <>
            {ordered.map((area) => rowFor(area))}
            {!everyArea && ranked.complete.length > 0 && (
              <>
                <p class="cv-complete muted">
                  <Icon name="check" size={14} />
                  Complete:{" "}
                  {ranked.complete.map((area, at) => (
                    <span key={area.name}>
                      {at > 0 && ", "}
                      <button
                        class="linkish mono"
                        aria-expanded={completeShown.has(area.name)}
                        onClick={() => {
                          setCompleteShown(flip(completeShown, area.name));
                          setOpenAreas(new Set(openAreas).add(area.name));
                        }}
                      >
                        {area.name}
                      </button>{" "}
                      ({area.figures.total})
                    </span>
                  ))}
                </p>
                {ranked.complete
                  .filter((area) => completeShown.has(area.name))
                  .map((area) => rowFor(area))}
              </>
            )}
            {!everyArea && ranked.untouched.length > 0 && (
              <div class="cv-untouched">
                <button
                  class="linkish cv-ufold"
                  aria-expanded={untouchedOpen}
                  onClick={() => setUntouchedOpen(!untouchedOpen)}
                >
                  <span class="chev" aria-hidden="true">
                    <Icon name="chevron" size={14} />
                  </span>
                  Not touched by this run:{" "}
                  {plural(ranked.untouched.length, "area")},{" "}
                  {plural(
                    ranked.untouched.reduce(
                      (sum, area) => sum + area.figures.total,
                      0
                    ),
                    "operation"
                  )}{" "}
                  · {untouchedOpen ? "hide" : "show"}
                </button>
                {untouchedOpen && ranked.untouched.map((area) => rowFor(area))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
