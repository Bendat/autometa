// The Load panel (PF32): what `autometa perf` measured, drawn from the load-summary record its run carries. The
// figures, flags and words are worked out in `../load-summary.ts`; this file only draws them. A load with nothing
// wrong says so in one line and keeps everything else closed.
import {
  assertionRecordsText,
  figuresComplete,
  generatorBottleneckText,
  groupText,
  mainProcessLagText,
  metricKind,
  PERIOD_ROWS_SHOWN,
  teardownText,
} from "@autometa/messages/internal";
import { Fragment } from "preact";
import { useState } from "preact/hooks";

import { fmtMs } from "../format.js";
import { PAGE_SIZE } from "../language.js";
import {
  chartBound,
  chartOf,
  chartScaleOf,
  count,
  describeModel,
  duration,
  errorGroupsOf,
  failedWorstFirst,
  figuresOf,
  flaggedScenarios,
  gateOf,
  type GateRow,
  groupNamesOf,
  iterationBreakdown,
  leadOf,
  limitStop,
  loadSummaryOf,
  MEASURES,
  measuredOf,
  overText,
  reachedOfPlanned,
  plural,
  roundedBreakdown,
  scenarioEntryOf,
  scenarioFlagList,
  scenarioIdOf,
  stepFlagList,
  stepsOf,
  stoppedTheLoad,
  worstFirst,
  wallLineOf,
  type EvidenceGroup,
  tailVsTypicalOf,
  worstPlaceOf,
  type TailVsTypical,
  thresholdStop,
  workerStop,
  stopTimeline,
  verdictOf,
  type Chart,
  type ChartScale,
  type Evidence,
  type Flag,
  type LoadSummaryRecord,
  type Place,
  type Verdict,
  ungatedErrorsOf,
} from "../load-summary.js";
import { periodsOf } from "../load-periods.js";
import { nodeOfFile, within } from "../../model/project.js";
import { firstFailure, groupExemplars, linkedExemplar, scenarioExemplars, type Example } from "../exemplar.js";
import { nodeOptions, pickedText } from "../picker.js";
import { hasGroups, run } from "../state.js";
import { StepText } from "./bits.js";
import { FlagMark, Icon, StatusMark } from "./icons.js";
import { Chips, Disclosure, FoldList, GateLine, Row, VerdictCard } from "./language.js";
import { Examples } from "./LoadExamples.js";
import { OverTime } from "./LoadSeries.js";
import { Picker } from "./Picker.js";
import { StepFrame } from "./Scenario.js";

/** The picker's first choice, which lifts the narrowing (as the Features tab words it). */
const ANY_NODE = "Any group or module";

type Step = LoadSummaryRecord["steps"][number];
type Threshold = LoadSummaryRecord["thresholds"][number];
type Filter = "attention" | "all";

/** More scenarios than this and the list opens on the flagged ones, with a search, a page at a time. */
const PAGE = 12;

const scrollTo = (id: string): void =>
  void setTimeout(() => document.getElementById(id)?.scrollIntoView?.({ block: "start" }), 30);

const scenarioAt = (record: LoadSummaryRecord, scenario: string): number =>
  record.scenarios.findIndex((entry) => scenarioIdOf(entry) === scenario);

/** A scenario's row in the list, where its evidence takes the reader. */
const scenarioAnchor = (record: LoadSummaryRecord, scenario: string): string => `ld-scenario-${scenarioAt(record, scenario)}`;

const stepId = (record: LoadSummaryRecord, place: Place): string => `ld-step-${scenarioAt(record, place.scenario)}-${place.step}`;

/** Where a place is drawn: its step's row, or its scenario's when it names no step. */
const placeAnchor = (record: LoadSummaryRecord, place: Place): string =>
  place.step === undefined ? scenarioAnchor(record, place.scenario) : stepId(record, place);

/** A row's flags as chips: three at most, then `+N` (D-218 L2). */
const Flags = ({ flags }: { flags: readonly Flag[] }) => <Chips facts={flags} />;

/** An outcome the load counts as an error: a status of 400 or more, or no status (a transport error). Amber, else neutral. */
const isErrorCode = (code: string): boolean => Number.isNaN(Number(code)) || Number(code) >= 400;

const Outcomes = ({ outcomes }: { outcomes: Readonly<Record<string, number>> }) => (
  <>
    {Object.entries(outcomes).map(([code, total]) => (
      <span key={code} class={`code ${isErrorCode(code) ? "status4xx" : ""}`}>
        {code} × {count(total)}
      </span>
    ))}
  </>
);

// ---- the verdict --------------------------------------------------------------------------------------

const VERDICT_MARK = { pass: "passed", fail: "failed", stop: "pending", neutral: "unknown" } as const;

/** What a gate row's action says: where its evidence is. */
const openLabel = (row: GateRow): string =>
  row.outcome.target === "scenario" ? "Open the scenario" : "Open the step";

function GateRowView({
  row,
  selected,
  onSelect,
  jump,
}: {
  row: GateRow;
  selected?: boolean;
  onSelect?: () => void;
  jump: (place: Place) => void;
}) {
  const { place, callers } = row;
  // A request several steps call opens a short list of them; one caller is opened straight away.
  const [listing, setListing] = useState(false);
  const action = callers
    ? { label: `Called by ${callers.length} steps`, onClick: () => setListing(!listing), expanded: listing }
    : place
      ? { label: openLabel(row), onClick: () => jump(place) }
      : undefined;
  return (
    <Row
      mark={<StatusMark status={row.outcome.passed ? "unknown" : "failed"} size={14} label={false} />}
      chips={[row.chip]}
      name={row.name}
      mono={row.mono}
      path={row.path}
      figures={
        <>
          <span class="muted">{row.against}</span>
          {row.over && <span class="t-failed">{row.over}</span>}
        </>
      }
      {...(selected !== undefined ? { selected } : {})}
      {...(onSelect ? { onSelect } : {})}
      action={action}
    >
      {callers && listing && (
        <ul class="row-callers">
          {callers.map((caller) => (
            <li key={`${caller.place.scenario}#${String(caller.place.step)}`}>
              <button class="linkish" onClick={() => jump(caller.place)}>
                {caller.name}
              </button>{" "}
              <span class="note">in {caller.scenario}</span>
            </li>
          ))}
        </ul>
      )}
    </Row>
  );
}

function LoadVerdict({
  record,
  verdict,
  selected,
  onSelect,
  onFlagged,
  jump,
}: {
  record: LoadSummaryRecord;
  verdict: Verdict;
  selected: number;
  onSelect: (at: number) => void;
  onFlagged: () => void;
  jump: (place: Place) => void;
}) {
  const gate = gateOf(record);
  const total = record.thresholds.length;
  const counted =
    record.iterations === 0
      ? `${total} declared · nothing measured`
      : [gate.failed.length > 0 ? `${gate.failed.length} failed` : "", gate.held.length > 0 ? `${gate.held.length} held` : ""]
          .filter(Boolean)
          .join(" · ");
  return (
    <VerdictCard
      label="Load verdict"
      mark={<StatusMark status={VERDICT_MARK[verdict.tone]} size={36} label={false} />}
      word={verdict.label}
      tone={`t-${VERDICT_MARK[verdict.tone]}`}
      sentence={verdict.headline + (verdict.tone === "pass" ? "." : "")}
      context={
        <>
          <p>{verdict.line}</p>
          {verdict.abandoned && <p class="t-failed">{verdict.abandoned}</p>}
          {verdict.ended && <p class="t-failed">{verdict.ended}</p>}
          {record.generator?.overloaded && (
            <p class="t-pending">{generatorBottleneckText(record.generator)}</p>
          )}
        </>
      }
    >
      {(total > 0 || gate.flags.length > 0) && (
        <GateLine
          title="Thresholds"
          count={counted}
          failed={
            gate.failed.length > 0 && (
              <FoldList
                items={gate.failed}
                more={(hidden) => `${hidden} more failed`}
                render={(row, at) =>
                  // Picking needs a choice: one failed row is the evidence already, so it is a plain row.
                  gate.failed.length > 1 ? (
                    <GateRowView key={at} row={row} selected={at === selected} onSelect={() => onSelect(at)} jump={jump} />
                  ) : (
                    <GateRowView key={at} row={row} jump={jump} />
                  )
                }
              />
            )
          }
          held={
            gate.held.length > 0 && record.iterations > 0
              ? {
                  summary: `${gate.held.length} held · ${gate.heldMeasures}`,
                  rows: (
                    <FoldList
                      items={gate.held}
                      size={PAGE_SIZE}
                      more={(hidden) => `${hidden} more held`}
                      render={(row, at) => <GateRowView key={at} row={row} jump={jump} />}
                    />
                  ),
                }
              : undefined
          }
          flags={{
            facts: gate.flags,
            action: verdict.flagged > 0 ? { label: "Show in scenarios", onClick: onFlagged } : undefined,
          }}
        />
      )}
    </VerdictCard>
  );
}

// ---- the lead failure ---------------------------------------------------------------------------------

function EvidenceRow({ item, jump }: { item: Evidence; jump: (place: Place) => void }) {
  const body = (
    <>
      <span class="ld-ev">
        <span class="ld-main">
          {item.path !== undefined && <span class="note">{item.path}</span>}
          <span class={item.mono ? "mono" : undefined}>{item.text}</span>
        </span>
        <span class="ld-ev-fig">
          <strong class={item.tone === "fail" ? "t-failed" : undefined}>
            {item.figure}
          </strong>
          <span class="note">{item.sub}</span>
        </span>
      </span>
      {item.percent !== undefined && (
        <span class="ld-track slim" aria-hidden="true">
          <i class={item.tone} style={{ width: `${item.percent}%` }} />
          {item.tick !== undefined && <b style={{ left: `${item.tick}%` }} />}
        </span>
      )}
    </>
  );
  const { place } = item;
  return (
    <li>
      {place ? (
        <button class="ld-row" onClick={() => jump(place)}>
          {body}
        </button>
      ) : (
        <div class="ld-row">{body}</div>
      )}
    </li>
  );
}

/** A group of evidence lines, with the ones it folds behind a line that opens them (D-217). */
function EvidenceList({ group, jump }: { group: EvidenceGroup; jump: (place: Place) => void }) {
  const [open, setOpen] = useState(false);
  const { folded } = group;
  return (
    <div>
      <h3 class="ld-eyebrow muted">{group.title}</h3>
      <ol class="ld-list">
        {group.items.map((item, index) => (
          <EvidenceRow key={index} item={item} jump={jump} />
        ))}
        {folded && open && folded.items.map((item, index) => <EvidenceRow key={`f${index}`} item={item} jump={jump} />)}
      </ol>
      {folded && (
        <button class="btn ld-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? `Hide ${folded.label}` : folded.label}
        </button>
      )}
    </div>
  );
}

/** A card's way to one kept iteration of what it says failed; nothing when none was kept. */
function ExampleLink({
  example,
  words,
  openExample,
}: {
  example: Example | undefined;
  words: string;
  openExample: (example: Example) => void;
}) {
  if (!example) return null;
  return (
    <p>
      <button class="linkish" onClick={() => openExample(example)}>
        {words}
      </button>
    </p>
  );
}

function FailCard({
  record,
  outcome,
  jump,
  openExample,
}: {
  record: LoadSummaryRecord;
  outcome: Threshold;
  jump: (place: Place) => void;
  openExample: (example: Example) => void;
}) {
  const lead = leadOf(record, outcome);
  // A failed step's slow iterations against its typical ones (D-216), beside its evidence: of the place the lead ranks
  // worst, so a fast caller never explains another's failure. A set-up step is untimed, so it has none.
  const worst = worstPlaceOf(record, outcome);
  const mix = worst && !worst.step.setUp ? tailVsTypicalOf(worst.step) : undefined;
  const place =
    worst && worst.of > 1
      ? { scenario: worst.step.scenario, words: `the ${metricKind(outcome.metric) === "time" ? "slowest" : "worst"} of ${worst.of} places` }
      : undefined;
  return (
    <section class="sheet ld-lead" aria-label="Threshold failed">
      <div>
        <h2 class="ld-eyebrow t-failed">Threshold failed</h2>
        <p class="note">{lead.context}</p>
        <p>
          <span class={lead.mono ? "mono" : undefined}>{lead.name}</span> {outcome.metric}
        </p>
        <p class="ld-figure">
          <strong>{measuredOf(outcome)}</strong> <span class="muted">against {outcome.bound}</span>
        </p>
        <p class="note">{lead.note}</p>
        <ExampleLink example={linkedExemplar(record, outcome)} words="Open an example" openExample={openExample} />
      </div>
      {lead.bar && (
        <div aria-hidden="true">
          <span class="ld-track">
            <i class="fail" style={{ width: `${lead.bar.figure}%` }} />
            <b style={{ left: `${lead.bar.bound}%` }} />
          </span>
          <span class="ld-axis">
            <span style={{ left: 0 }}>0</span>
            <span style={{ left: `${lead.bar.bound}%`, transform: "translateX(-50%)" }}>bound</span>
            <span style={{ right: 0 }}>{lead.bar.max}</span>
          </span>
        </div>
      )}
      <div class="ld-groups">
        {lead.groups.map((group) => (
          <EvidenceList key={group.title} group={group} jump={jump} />
        ))}
      </div>
      {mix && <PartsMix mix={mix} place={place} />}
    </section>
  );
}

function StoppedCard({ record, openExample }: { record: LoadSummaryRecord; openExample: (example: Example) => void }) {
  const aFailure = <ExampleLink example={firstFailure(record)} words="Open a failed iteration" openExample={openExample} />;
  const { reached, planned } = reachedOfPlanned(record);
  const ran = `${reached}${planned === undefined ? "" : ` of the ${planned} planned`}`;
  const lost = workerStop(record);
  if (lost) {
    return (
      <section class="sheet ld-lead" aria-label="Stopped: a worker ended">
        <h2 class="ld-eyebrow t-failed">Stopped: worker {lost.worker} ended</h2>
        <p>
          Worker {lost.worker} of {record.workers} ended before its share was done, so the others were stopped.
        </p>
        <pre class="err">{lost.error}</pre>
        <p class="note">
          Every figure on this page covers what ran: {ran}, {plural(record.iterations, "iteration")}.
        </p>
        {aFailure}
      </section>
    );
  }
  const limit = limitStop(record);
  if (limit) {
    return (
      <section class="sheet ld-lead" aria-label="Stopped at the duration limit">
        <h2 class="ld-eyebrow t-failed">Stopped at the duration limit</h2>
        <p>
          The load reached its limit of {duration(limit.durationMs)} (<code>perf.limits.duration</code>) before every
          iteration ran, so no more were started.
        </p>
        <p class="note">
          Every figure on this page covers what ran: {ran}, {plural(record.iterations, "iteration")}.
        </p>
        {aFailure}
      </section>
    );
  }
  const by = thresholdStop(record);
  if (!by) {
    return null;
  }
  const outcome = record.thresholds.find((each) => stoppedTheLoad(record, each));
  const line = stopTimeline(record);
  return (
    <section class="sheet ld-lead" aria-label="Stopped by stopOnFail">
      <h2 class="ld-eyebrow t-failed">Stopped by stopOnFail</h2>
      <p>
        {by.target === "run" ? "Whole run" : by.name} <code>{by.metric}</code> {by.bound}
        {by.period !== undefined && ` in ${by.period}`}
      </p>
      {outcome && (
        <p class="ld-figure">
          <strong>{measuredOf(outcome)}</strong>{" "}
          <span class="muted">at the stop, failing for {duration(by.failingMs)}</span>
        </p>
      )}
      <p class="note">
        Every figure on this page covers what ran: {ran}, {plural(record.iterations, "iteration")}.
      </p>
      <ExampleLink
        example={outcome && linkedExemplar(record, outcome)}
        words="Open an example"
        openExample={openExample}
      />
      {line && (
        <div>
          <span class="ld-track stop" aria-hidden="true">
            <i style={{ width: `${line.at}%` }} />
            <i class="failing" style={{ left: `${line.from}%`, width: `${line.at - line.from}%` }} />
          </span>
          <p class="ld-times note">
            <span>failing from {duration(line.failingFrom)}</span>
            <span>stopped {duration(line.stoppedAt)}</span>
            <span>planned {duration(line.planned)}</span>
          </p>
        </div>
      )}
    </section>
  );
}

// ---- periods ------------------------------------------------------------------------------------------

/** What each period measured (PF56): a row a target, compared with the baseline when one is declared. */
function Periods({ record }: { record: LoadSummaryRecord }) {
  const card = periodsOf(record);
  if (!card) return null;
  return (
    <section class="sheet ld-sec ld-periods" aria-label="Periods">
      <h2 class="ld-eyebrow muted">Periods</h2>
      <p class="note">{card.line}</p>
      <FoldList
        items={card.rows}
        size={PERIOD_ROWS_SHOWN}
        more={(hidden) => `${hidden} more compared`}
        render={(row, at) => (
          <Row
            key={at}
            mark={<StatusMark status={row.failed ? "failed" : "unknown"} size={14} label={false} />}
            chips={row.chip ? [row.chip] : []}
            name={row.name}
            mono={row.mono}
            path={row.path}
            figures={<span class={row.failed ? "t-failed" : undefined}>{row.figures}</span>}
          >
            {row.others.length > 0 && (
              <ul class="row-callers">
                {row.others.map((other) => (
                  <li key={other.path} class="note">
                    {other.path} · {other.figures}
                  </li>
                ))}
              </ul>
            )}
          </Row>
        )}
      />
    </section>
  );
}

// ---- thresholds ---------------------------------------------------------------------------------------

/** Every threshold as a table (Q-213): in Run details, for whoever wants the grid. */
function ThresholdTable({ record }: { record: LoadSummaryRecord }) {
  const failed = failedWorstFirst(record.thresholds);
  const rows = [...failed, ...record.thresholds.filter((outcome) => outcome.passed)];
  return (
    <div class="ld-scroll">
      <table class="t">
        <thead>
          <tr>
            {["Result", "Target, what it measures", "Name", "Metric", "Bound", "Measured"].map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((outcome, at) => {
            const tone =
              record.iterations === 0 && outcome.measured === undefined
                ? ("unknown" as const)
                : outcome.passed
                ? ("passed" as const)
                : ("failed" as const);
            const over = overText(outcome);
            return (
              <tr key={at}>
                <td class={tone === "failed" ? "t-failed" : undefined}>
                  {tone === "unknown" ? "Not evaluated" : tone === "passed" ? "Held" : "Failed"}
                </td>
                <td>
                  {outcome.target}
                  <div class="note">
                    {MEASURES[outcome.target]}
                    {outcome.period !== undefined && ` · in ${outcome.period}`}
                  </div>
                </td>
                <th scope="row">
                  <span class={outcome.target === "operation" ? "mono" : undefined}>
                    {outcome.name ?? "whole run"}
                  </span>
                  {outcome.stopOnFail && (
                    <span
                      class={`ld-flag${stoppedTheLoad(record, outcome) ? " fail" : " info"}`}
                      title={stoppedTheLoad(record, outcome) ? "This bound stopped the load" : "Stops the load when it keeps failing"}
                    >
                      {stoppedTheLoad(record, outcome) ? "stopOnFail: stopped the load" : "stopOnFail"}
                    </span>
                  )}
                </th>
                <td class="mono">{outcome.metric}</td>
                <td>{outcome.bound}</td>
                <td class={tone === "failed" ? "t-failed" : undefined}>
                  {measuredOf(outcome)}
                  {over ? ` · ${over}` : ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---- the histogram ------------------------------------------------------------------------------------

/**
 * How long things took, on a growing time scale. Hovering or focusing a bar says its range and count; Tab reaches
 * the chart, and the arrow keys, Home and End move between bars. It filters nothing: the load keeps no samples.
 */
function Histogram({
  chart,
  caption,
  label,
  note,
}: {
  chart: Chart;
  caption: string;
  label: string;
  note?: string | undefined;
}) {
  const [read, setRead] = useState<number>();
  const [at, setAt] = useState(chart.median);
  const show = (index: number): void => {
    setRead(index);
    setAt(index);
  };
  const move = (event: KeyboardEvent, index: number): void => {
    const last = chart.bars.length - 1;
    const to =
      event.key === "ArrowRight"
        ? Math.min(last, index + 1)
        : event.key === "ArrowLeft"
        ? Math.max(0, index - 1)
        : event.key === "Home"
        ? 0
        : event.key === "End"
        ? last
        : undefined;
    if (to === undefined) {
      return;
    }
    event.preventDefault();
    const bars = (event.currentTarget as HTMLElement).parentElement?.children;
    (bars?.[to] as HTMLElement | undefined)?.focus?.();
    show(to);
  };
  // A held bound's tail is data blue, like the slowest 5%; only a failed bound's is red (DL17).
  const tail = chart.boundFailed ? "over" : "slow";
  return (
    <figure class="ld-hist">
      <figcaption class="note">{caption}</figcaption>
      <p class={`ld-read ${read === undefined ? "muted" : ""}`} aria-live="polite">
        {read === undefined ? chart.summary : chart.bars[read]?.text}
      </p>
      <div class="ld-plot">
        <div class="ld-bars" role="group" aria-label={`${label}. Arrow keys move between bars.`}>
          {chart.bars.map((bar, index) => (
            <span
              key={index}
              class={bar.tail ? tail : undefined}
              role="img"
              aria-label={`${bar.text}${bar.tail ? (chart.overBound ? ", over the bound" : ", slowest 5%") : ""}`}
              tabIndex={index === at ? 0 : -1}
              style={{ height: `${bar.height}%` }}
              onFocus={() => show(index)}
              onMouseEnter={() => show(index)}
              onKeyDown={(event) => move(event, index)}
            />
          ))}
        </div>
        {chart.marks.map((mark) => (
          <span
            key={mark.label}
            class={`ld-mark ${mark.label === "bound" ? `bound${chart.boundFailed ? " failed" : ""}` : ""} ${mark.leftwards ? "leftwards" : ""}`}
            aria-hidden="true"
            style={{ left: `${mark.position}%`, top: `${mark.row * 15}px` }}
          >
            <span>{mark.label}</span>
          </span>
        ))}
      </div>
      <span class="ld-axis" aria-hidden="true">
        {chart.ticks.map((tick, index) => (
          <span
            key={index}
            style={{
              left: `${tick.position}%`,
              transform: `translateX(${index === 0 ? 0 : index === chart.ticks.length - 1 ? -100 : -50}%)`,
            }}
          >
            {tick.label}
          </span>
        ))}
      </span>
      <p class="ld-legend note">
        <span>
          <i /> iterations
        </span>
        <span>
          <i class={tail} /> {chart.tailWord}
        </span>
        <span>{chart.scaleNote}</span>
      </p>
      <p class="note">
        {note}Filtering by a range needs per-iteration samples, which the load does not keep.
      </p>
    </figure>
  );
}

// ---- steps --------------------------------------------------------------------------------------------

/** One operation a step called, on one line: opening it says what the figures measure. */
function OperationLine({ record, step, index }: { record: LoadSummaryRecord; step: Step; index: number }) {
  const call = step.operations[index] as Step["operations"][number];
  const operation = record.operations.find((each) => each.key === call.key);
  const figures = operation && figuresOf(operation.latency, record.histogram);
  // Percentiles and outcomes are kept per operation, not per step: say so when other steps call it too.
  const shared = record.steps.filter((each) => each.operations.some((other) => other.key === call.key)).length > 1;
  const part = roundedBreakdown(step).operations[index] as { ms: number; calls: number };
  return (
    <Disclosure
      cls="ld-op"
      title={<code>{call.key}</code>}
      summary={
        <>
          <span>{plural(figures?.count ?? call.count, "call")}</span>
          {figures?.p95 !== undefined && <span> · p95 {fmtMs(figures.p95)}</span>}
          {shared && <span> · over the whole run</span>}{" "}
          {operation && <Outcomes outcomes={operation.outcomes} />}
        </>
      }
    >
      <p class="note">The request, as the client timed it</p>
      {figures?.meanMs !== undefined && (
        <p>
          mean {fmtMs(figures.meanMs)} · p50 {fmtMs(figures.p50 as number)} · p95 {fmtMs(figures.p95 as number)} ·
          p99 {fmtMs(figures.p99 as number)}
        </p>
      )}
      <p class="note">
        In this step: {plural(part.calls, "call")} a run, {count(part.ms)} ms of the step's{" "}
        {count(step.meanMs)} ms mean
      </p>
    </Disclosure>
  );
}

function OperationTable({ record, step }: { record: LoadSummaryRecord; step: Step }) {
  const { operations, other, outsideMs } = roundedBreakdown(step);
  return (
    <div class="ld-scroll">
      <table class="t">
        <caption class="note">
          Each operation: the request, as the client timed it, over the whole run. “In the step” is this step's
          calls and adds up to the step's mean with the time outside requests.
        </caption>
        <thead>
          <tr>
            {["Operation", "In the step, mean", "Calls in the step", "p50", "p95", "p99", "Outcomes"].map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {operations.map((part, at) => {
            const operation = record.operations.find((each) => each.key === part.key);
            const figures = operation && figuresOf(operation.latency, record.histogram);
            return (
              <tr key={part.key}>
                <th scope="row" class="mono">
                  {part.key}
                </th>
                <td class="num">{count(part.ms)} ms</td>
                <td class="num">{count(step.operations[at]?.count ?? 0)}</td>
                {[figures?.p50, figures?.p95, figures?.p99].map((value, column) => (
                  <td key={column} class="num">
                    {value === undefined ? "" : fmtMs(value)}
                  </td>
                ))}
                <td>
                  <span class="ld-codes">{operation && <Outcomes outcomes={operation.outcomes} />}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          {other && (
            // What the record folds: no percentiles of its own, but its time, so the rows add up to the step's mean.
            <tr>
              <th scope="row">{plural(other.operations, "other operation")}</th>
              <td class="num">{count(other.ms)} ms</td>
              <td class="num">{count(step.otherOperations?.count ?? 0)}</td>
              <td colSpan={4} />
            </tr>
          )}
          <tr>
            <th scope="row">Outside requests</th>
            <td class="num">{count(outsideMs)} ms</td>
            <td colSpan={5} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * What the slow iterations of a step spend their time on, against the typical ones (D-216): two bars on one time
 * scale, a part a segment, each part named with its time beside the bar, so no colour has to be told apart.
 */
function PartsMix({ mix, place }: { mix: TailVsTypical; place?: { scenario: string; words: string } | undefined }) {
  return (
    <figure class="ld-parts">
      {place && (
        <p class="note ld-parts-place">
          In <em>{place.scenario}</em> ({place.words})
        </p>
      )}
      <figcaption class="note">
        What the {mix.tail.label === "Over the bound" ? "iterations over the bound" : "slowest 5%"} spend their time on,
        against typical iterations · mean times, one time scale
      </figcaption>
      {[mix.typical, mix.tail].map((bar) => (
        <div key={bar.label} class="ld-parts-row">
          <p class="ld-parts-head">
            <strong>{bar.label}</strong>{" "}
            <span class="muted ld-nowrap">
              {plural(bar.iterations, "iteration")} · {fmtMs(bar.meanMs)} mean
              {bar.overlaps && <> · calls overlap, so the parts add up to {fmtMs(bar.partsMs)}</>}
            </span>
          </p>
          <span class="ld-parts-track" role="img" aria-label={bar.text}>
            <span style={{ width: `${bar.width}%` }}>
              {bar.parts
                .filter((part) => part.share > 0)
                .map((part) => (
                  <i
                    key={part.label}
                    class={`ld-part ${part.tone}`}
                    style={{ width: `${part.share * 100}%` }}
                    title={`${part.label} ${fmtMs(part.meanMs)}`}
                  />
                ))}
            </span>
          </span>
          <p class="ld-parts-legend note" aria-hidden="true">
            {bar.parts.map((part) => (
              <span key={part.label}>
                <i class={`ld-part ${part.tone}`} /> {part.label} <strong>{fmtMs(part.meanMs)}</strong>
              </span>
            ))}
          </p>
        </div>
      ))}
    </figure>
  );
}

function LoadStep({
  record,
  step,
  scale,
  distribution,
  onDistribution,
}: {
  record: LoadSummaryRecord;
  step: Step;
  scale: ChartScale;
  distribution: boolean;
  onDistribution: () => void;
}) {
  const [table, setTable] = useState(false);
  const flags = stepFlagList(record, step);
  const failed = record.thresholds.some(
    (outcome) =>
      !outcome.passed &&
      ((outcome.target === "step" && step.definition !== undefined && outcome.name === step.definition) ||
        (outcome.target === "operation" && step.operations.some((call) => call.key === outcome.name)))
  );
  // A set-up step is left out of timing only: its status and errors read as any step's do.
  const state = failed ? "failed" : flags.length > 0 ? "flagged" : "passed";
  const figures = figuresOf(step.latency, record.histogram);
  const breakdown = roundedBreakdown(step);
  const keyword = step.keyword.trim();
  const canTable = step.operations.length >= 3;
  const bound = chartBound(record, "step", step.definition);
  const mix = step.setUp ? undefined : tailVsTypicalOf(step);
  return (
    <StepFrame
      id={stepId(record, { scenario: scenarioIdOf(step), step: step.index })}
      cls={state === "failed" ? "st-failed broke" : state === "flagged" ? "st-pending" : "st-passed"}
      label={`${state === "failed" ? "Failed threshold" : state === "flagged" ? "Flagged" : "Passed"}: ${keyword} ${step.text}`}
      mark={state === "flagged" ? <FlagMark /> : <StatusMark status={state} size={16} label={false} />}
      keyword={keyword}
      line={
        <>
          <StepText text={step.text} expression={step.definition} />
          {step.setUp && <span class="nr">set-up · untimed</span>}
          {step.definition !== undefined && (
            <span class="def">
              defined as <code>{step.definition}</code>
            </span>
          )}
        </>
      }
      under={
        step.setUp ? (
          flags.length > 0 && (
            <span class="ld-codes">
              <Flags flags={flags} />
            </span>
          )
        ) : (
          <>
            <p class="ld-wall">
              <span class="muted">The step's wall time, mean</span> <strong>{count(breakdown.meanMs)} ms</strong>
              <span class="muted">:</span>{" "}
              {wallLineOf(step)}
            </p>
            {flags.length > 0 && (
              <span class="ld-codes">
                <Flags flags={flags} />
              </span>
            )}
            {step.operations.length > 0 && (
              <Disclosure
                cls="ld-step-disc"
                title="Operations"
                summary={`${plural(step.operations.length + (step.otherOperations?.operations ?? 0), "operation")} · ${count(
                  breakdown.meanMs - breakdown.outsideMs
                )} ms of ${count(breakdown.meanMs)} ms`}
              >
                {canTable && (
                  <div class="seg" role="group" aria-label="Show the operations as">
                    <button aria-pressed={!table} onClick={() => setTable(false)}>
                      Rows
                    </button>
                    <button aria-pressed={table} onClick={() => setTable(true)}>
                      Table
                    </button>
                  </div>
                )}
                {table && canTable ? (
                  <OperationTable record={record} step={step} />
                ) : (
                  <div class="ld-ops">
                    {step.operations.map((call, index) => (
                      <OperationLine key={call.key} record={record} step={step} index={index} />
                    ))}
                  </div>
                )}
              </Disclosure>
            )}
            <Disclosure
              cls="ld-step-disc"
              title="Distribution"
              summary={figures.p95 === undefined ? "nothing recorded" : `p50 ${fmtMs(figures.p50 as number)} · p95 ${fmtMs(figures.p95)}`}
              open={distribution}
              onToggle={onDistribution}
            >
              <Histogram
                chart={chartOf(step.latency, record.histogram, scale, bound, step)}
                caption="How long this step took · faster ← → slower"
                label={`Step times for ${keyword} ${step.text}`}
                note="Same time scale as the scenario's chart above. "
              />
            </Disclosure>
            {mix && (distribution || state !== "passed") && <PartsMix mix={mix} />}
          </>
        )
      }
      end={
        step.setUp || figures.p95 === undefined
          ? ""
          : `p95 ${fmtMs(figures.p95)} · p99 ${fmtMs(figures.p99 as number)}`
      }
    />
  );
}

// ---- scenarios ----------------------------------------------------------------------------------------

function ScenarioBody({
  record,
  scenario,
  openStep,
  setOpenStep,
  listing,
  change,
}: {
  record: LoadSummaryRecord;
  scenario: string;
  openStep: number | undefined;
  setOpenStep: (step: number | undefined) => void;
  listing: Listing;
  change: (next: Partial<Listing>) => void;
}) {
  const entry = scenarioEntryOf(record, scenario) as LoadSummaryRecord["scenarios"][number];
  const figures = figuresOf(entry.latency, record.histogram);
  const scale = chartScaleOf(record, scenario);
  const parts = iterationBreakdown(record, scenario);
  const ms = (value: number | undefined): string => (value === undefined ? "" : fmtMs(value));
  const stats: [string, string, string?][] = [
    ["Mean", ms(figures.meanMs)],
    ["p50", ms(figures.p50)],
    ["p95", ms(figures.p95)],
    ["p99", ms(figures.p99)],
    ["Iterations", count(figures.count)],
    ["Errors", count(entry.errors), entry.errors ? (ungatedErrorsOf(record, entry) === 0 ? "t-failed" : "t-pending") : undefined],
    ["Late starts", count(entry.late), entry.late ? "t-pending" : undefined],
  ];
  return (
    <div class="ld-body">
      <div>
        <h3 class="steps-h">Iteration time, {MEASURES.scenario}</h3>
        <dl class="ld-stats">
          {stats.map(([name, value, tone]) => (
            <div key={name}>
              <dt class="note">{name}</dt>
              <dd class={tone}>{value}</dd>
            </div>
          ))}
        </dl>
        {parts && (
          <p class="ld-wall">
            Mean {count(parts.meanMs)} ms = steps {count(parts.stepsMs)} + start delay and gaps between steps{" "}
            {count(parts.restMs)}
          </p>
        )}
      </div>
      <Histogram
        chart={chartOf(entry.latency, record.histogram, scale, chartBound(record, "scenario", entry.scenario, entry.uri))}
        caption="How long each iteration took · faster ← → slower"
        label={`Iteration times for ${entry.scenario}`}
      />
      <div>
        <h3 class="steps-h">Steps · wall time by mean, then where it goes</h3>
        <div class="steps" role="list">
          {stepsOf(record, scenario).map((step) => (
            <LoadStep
              key={step.index}
              record={record}
              step={step}
              scale={scale}
              distribution={openStep === step.index}
              onDistribution={() => setOpenStep(openStep === step.index ? undefined : step.index)}
            />
          ))}
        </div>
      </div>
      <Examples
        record={record}
        examples={scenarioExemplars(record, scenario)}
        open={listing.examples ?? false}
        onToggle={(examples) => change({ examples, example: undefined })}
        opened={listing.example}
        onOpen={(example) => change({ examples: true, example })}
        anchors
      />
    </div>
  );
}

/** Why a scenario matches the search, or `undefined` when it does not; an empty string is a match by its name. */
function matchOf(record: LoadSummaryRecord, scenario: string, query: string): string | undefined {
  const has = (text: string): boolean => text.toLowerCase().includes(query);
  const entry = scenarioEntryOf(record, scenario);
  if (!query || has(entry?.scenario ?? scenario) || has(entry?.uri ?? "")) {
    return "";
  }
  for (const step of stepsOf(record, scenario)) {
    const words = `${step.keyword.trim()} ${step.text}`;
    if (has(words) || has(step.definition ?? "")) {
      return `Matches step: ${words}`;
    }
    const call = step.operations.find((each) => has(each.key));
    if (call) {
      return `Matches ${call.key} in ${words}`;
    }
  }
  return undefined;
}

interface Listing {
  open: boolean;
  scenario?: string | undefined;
  step?: number | undefined;
  /** The open scenario's examples: whether they are listed, and the one shown (its index in the record). */
  examples?: boolean | undefined;
  example?: number | undefined;
  filter: Filter;
  /** A group or module the list is narrowed to (D-209's picker), by id. */
  node?: string | undefined;
  /** A load group the list is narrowed to (D-220), by name. */
  group?: string | undefined;
  query: string;
  limit: number;
}

function Scenarios({
  record,
  listing,
  change,
}: {
  record: LoadSummaryRecord;
  listing: Listing;
  change: (next: Partial<Listing>) => void;
}) {
  const total = record.scenarios.length;
  const flagged = new Set(flaggedScenarios(record));
  const large = total > PAGE;
  const operations = new Set(record.steps.flatMap((step) => step.operations.map((call) => call.key))).size;
  const summary = [
    plural(total, "scenario"),
    plural(record.steps.length, "step"),
    plural(operations, "operation"),
    ...(flagged.size > 0 ? [`${flagged.size} flagged`] : []),
  ].join(" · ");
  // A section with nothing in it is not drawn (D-218 L4): a dry run or an empty stream shows its verdict and details.
  if (total === 0) return null;
  const query = listing.query.trim().toLowerCase();
  const worse = worstFirst(record);
  const named = new Map<string, number>();
  for (const entry of record.scenarios) named.set(entry.scenario, (named.get(entry.scenario) ?? 0) + 1);
  const list = [...record.scenarios]
    .map((entry) => ({ entry, id: scenarioIdOf(entry) }))
    .sort((a, b) => Number(flagged.has(b.id)) - Number(flagged.has(a.id)) || worse(a.id, b.id))
    .filter(({ id }) => listing.filter === "all" || flagged.has(id))
    .filter(({ entry }) => listing.group === undefined || entry.group === listing.group)
    .filter(
      ({ entry }) =>
        listing.node === undefined || (entry.uri !== undefined && within(nodeOfFile(run.value ?? {}, entry.uri), listing.node))
    )
    .map(({ entry, id }) => ({ entry, id, match: matchOf(record, id, query) }))
    .filter(({ match }) => match !== undefined);
  const shown = large ? list.slice(0, listing.limit) : list;
  const left = list.length - shown.length;
  const pick = (filter: Filter): void => change({ filter, limit: PAGE, scenario: undefined, step: undefined });
  // The project's groups and modules, when the report has them and the record names each scenario's file (D-217).
  const nodes = run.value?.nodes ?? [];
  const grouped = hasGroups.value && record.scenarios.some((entry) => entry.uri !== undefined);
  const nodeChoices = grouped ? nodeOptions(nodes) : [];
  const picked = listing.node === undefined ? undefined : pickedText(nodeChoices, listing.node);
  const loadGroups = groupNamesOf(record);
  const narrow = (group: string | undefined): void => change({ group, limit: PAGE, scenario: undefined, step: undefined });
  // A load group alone leaves nothing to show: no search or picker to blame, and no words of the reader's to quote.
  const emptyGroup = query || picked !== undefined ? undefined : listing.group;
  const tools = large || flagged.size > 0 || grouped;
  return (
    <section id="ld-mix" class="sheet ld-sec" aria-label="Scenarios">
      <Disclosure title="Scenarios" summary={summary} open={listing.open} onToggle={(open) => change({ open })}>
        {(tools || loadGroups.length > 0) && (
          <div class="ld-tools">
            {loadGroups.length > 0 && (
              <div class="seg" role="group" aria-label="Which group">
                <button aria-pressed={listing.group === undefined} onClick={() => narrow(undefined)}>
                  All
                </button>
                {loadGroups.map((name) => (
                  <button key={name} aria-pressed={listing.group === name} onClick={() => narrow(name)}>
                    {name}
                  </button>
                ))}
              </div>
            )}
            {large && (
              <label class="field sm">
                <span class="sr">Find a scenario, step or operation</span>
                <input
                  type="search"
                  value={listing.query}
                  placeholder="Scenario, step or operation"
                  onInput={(event) =>
                    change({
                      query: (event.target as HTMLInputElement).value,
                      limit: PAGE,
                      scenario: undefined,
                      step: undefined,
                    })
                  }
                />
              </label>
            )}
            {grouped && (
              <Picker
                id="ld-nodepick"
                label="Narrow to a group or module"
                text={picked ?? ANY_NODE}
                search="Search by title or id"
                any={ANY_NODE}
                current={listing.node}
                options={nodeChoices}
                onPick={(node) => change({ node: node || undefined, limit: PAGE, scenario: undefined, step: undefined })}
              />
            )}
            {tools && (
              <div class="seg" role="group" aria-label="Which scenarios">
                <button aria-pressed={listing.filter === "attention"} onClick={() => pick("attention")}>
                  Needs attention · {flagged.size}
                </button>
                <button aria-pressed={listing.filter === "all"} onClick={() => pick("all")}>
                  All · {total}
                </button>
              </div>
            )}
            <span class="note" aria-live="polite">
              Showing {shown.length} of {list.length}
              {query ? " matching" : ""}
              {listing.filter === "attention" ? " flagged" : ""}
              {picked !== undefined ? ` in ${picked}` : ""} · {total} in the mix
            </span>
          </div>
        )}
        <div class="ld-head note">
          <span aria-hidden="true">Scenario</span>
          <span class="ld-cols" aria-hidden="true">
            <span>Share of mix</span>
            <span>p95</span>
            <span>Iterations</span>
          </span>
          <p>
            Percentiles don't add: a scenario's p95 is its own iterations' p95, not a sum of its steps'.
          </p>
        </div>
        <ul class="ld-list ld-scenarios">
          {shown.map(({ entry, id, match }) => {
            const open = listing.scenario === id;
            const figures = figuresOf(entry.latency, record.histogram);
            // Two scenarios of one name, in two features: each says its file.
            const twin = (named.get(entry.scenario) ?? 0) > 1 && entry.uri !== undefined;
            // Its own time bound, when one is declared: under its p95, whether it held (D-218 L5).
            const bound = chartBound(record, "scenario", entry.scenario, entry.uri);
            return (
              <li key={id} id={scenarioAnchor(record, id)}>
                <button
                  class="ld-row ld-scenario"
                  aria-expanded={open}
                  onClick={() =>
                    change({ scenario: open ? undefined : id, step: undefined, examples: false, example: undefined })
                  }
                >
                  <span class={`ld-chev ${open ? "open" : ""}`}>
                    <Icon name="chevron" size={14} />
                  </span>
                  <span class="ld-name">
                    <span class="ld-clamp" title={entry.scenario}>
                      {entry.scenario}
                    </span>
                    {twin && <span class="note mono ld-uri">{entry.uri}</span>}
                    <Flags flags={scenarioFlagList(record, id)} />
                    {match && <span class="note ld-hint">{match}</span>}
                  </span>
                  <span class="ld-cols num">
                    <span class="muted">{entry.share === undefined ? "" : `${(entry.share * 100).toFixed(entry.share < 0.1 ? 1 : 0)}%`}</span>
                    <span class="ld-p95">
                      {figures.p95 === undefined ? "" : fmtMs(figures.p95)}
                      {bound && (
                        <span class={`note ${bound.passed ? "" : "t-failed"}`}>
                          {bound.passed ? "held" : "over"} {bound.bound}
                        </span>
                      )}
                    </span>
                    <span class="muted">{count(figures.count)}</span>
                  </span>
                </button>
                {open && (
                  <ScenarioBody
                    record={record}
                    scenario={id}
                    openStep={listing.step}
                    setOpenStep={(step) => change({ step })}
                    listing={listing}
                    change={change}
                  />
                )}
              </li>
            );
          })}
        </ul>
        {list.length === 0 && emptyGroup !== undefined && (
          <p class="muted">
            {listing.filter === "attention" ? `No flagged scenario in ${emptyGroup}.` : `No scenario of ${emptyGroup} was measured.`}{" "}
            {listing.filter === "attention" && (
              <button class="btn" onClick={() => pick("all")}>
                Show all scenarios
              </button>
            )}
          </p>
        )}
        {list.length === 0 && emptyGroup === undefined && (
          <p class="muted">
            {listing.filter === "attention" ? "No flagged scenario" : "No scenario, step or operation"} matches “
            {listing.query}”.{" "}
            {listing.filter === "attention" && (
              <button class="btn" onClick={() => pick("all")}>
                Search all {total} scenarios
              </button>
            )}
          </p>
        )}
        {left > 0 && (
          <button class="btn" onClick={() => change({ limit: listing.limit + PAGE })}>
            Show {Math.min(PAGE, left)} more · {left} left
          </button>
        )}
      </Disclosure>
    </section>
  );
}

// ---- errors and run details ---------------------------------------------------------------------------

function Errors({ record }: { record: LoadSummaryRecord }) {
  const [opened, setOpened] = useState<number | undefined>(undefined);
  const groups = errorGroupsOf(record);
  if (groups.length === 0) return null;
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  return (
    <section class="sheet ld-sec" aria-label="Errors">
      <Disclosure
        title="Errors"
        summary={`${plural(groups.length, "group")} · ${plural(total, "error")}`}
        open={record.stoppedBy !== undefined}
      >
        <div class="ld-scroll">
          {/* With examples under its rows, a narrow screen stacks each row, so an example has the card's width. */}
          <table class={`t ${record.exemplars ? "ld-errex" : ""}`}>
            <thead>
              <tr>
                <th scope="col">Message, masked</th>
                <th scope="col">Count</th>
                <th scope="col">Where</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((group) => {
                const examples = groupExemplars(record, group);
                return (
                  <Fragment key={`${group.where}|${group.message}`}>
                    <tr>
                      <th scope="row" class="mono">
                        {group.message}
                      </th>
                      <td class="num">
                        {count(group.count)}
                        {record.exemplars && <span class="ld-unit"> {group.count === 1 ? "error" : "errors"}</span>}
                      </td>
                      <td class="muted">{group.where}</td>
                    </tr>
                    {examples.length > 0 && (
                      <tr>
                        <td colSpan={3}>
                          {/* Its own width never widens the table: an exchange's long lines scroll inside it. */}
                          <div class="ld-exwrap">
                            <Examples record={record} examples={examples} opened={opened} onOpen={setOpened} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </Disclosure>
    </section>
  );
}

function Details({ record }: { record: LoadSummaryRecord }) {
  const [first] = record.groups;
  const several = record.groups.length > 1;
  // One group reads as the load's model and warm-up; several get a row each.
  const shape: [string, string][] =
    several || !first
      ? record.groups.map((group) => ["Group", groupText(group)])
      : [
          ["Model", describeModel(first.model)],
          ["Warm-up", first.warmUpMs ? `${duration(first.warmUpMs)}, not measured` : "None"],
        ];
  const kind = several ? `${record.groups.length} groups` : `${first?.model.kind === "open" ? "Open" : "Closed"} model`;
  const rows: [string, string][] = [
    ["Environment", record.environment],
    ["Targets", record.targets.join(", ")],
    ["Seed", String(record.seed)],
    ...shape,
    ["Measured", duration(record.wallMs)],
    ["Iterations", count(record.iterations)],
  ];
  // The width of a window of the chart over time: chosen before the load, so coarse for one that ended early.
  if (record.series) rows.push(["Over time", `1 point per ${duration(record.series.windowMs)}`]);
  if (record.arrivals) {
    rows.push(["Arrivals", `${count(record.arrivals.arrived)} arrived · ${count(record.arrivals.dropped)} dropped`]);
  }
  const lost = workerStop(record);
  rows.push([
    "Stopped",
    lost
      ? `Yes, worker ${lost.worker} ended`
      : limitStop(record)
      ? "Yes, at the duration limit"
      : record.stoppedBy
      ? "Yes, by stopOnFail"
      : record.stopped
      ? "Yes, early"
      : "No",
  ]);
  if (record.workers > 1) rows.push(["Workers", String(record.workers)]);
  if (record.generator) {
    rows.push(["Load generator", `event loop delay ${fmtMs(record.generator.loopDelayP99Ms)} (p99, worst second)`]);
  }
  if (record.unattributed > 0) {
    rows.push(["Calls outside any iteration", count(record.unattributed)]);
  }
  return (
    <section class="sheet ld-sec" aria-label="Run details">
      <Disclosure title="Run details" summary={`${kind} · ${record.environment} · seed ${record.seed}`}>
        <dl class="ld-stats ld-details">
          {rows.map(([name, value], at) => (
            <div key={at}>
              <dt class="note">{name}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {/* The main process measured nothing of the target's: a note here, not the verdict's card. */}
        {record.generator?.mainProcess?.overloaded && (
          <p class="ld-lag t-pending">{mainProcessLagText(record.generator.mainProcess)}</p>
        )}
        {record.assertionRecords && <p class="ld-lag note">{assertionRecordsText(record)}</p>}
        {record.thresholds.length > 0 && (
          <Disclosure title="All thresholds" summary={count(record.thresholds.length)}>
            <ThresholdTable record={record} />
          </Disclosure>
        )}
        {record.groups.map(({ name, model }) =>
          model.kind === "open" ? (
            <table class="t" key={name}>
              <caption class="note">
                {several ? `Arrival stages: ${name}, up to ${plural(model.maxVus, "user")}` : "Arrival stages"}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Stage</th>
                  <th scope="col">Arrivals a second</th>
                  <th scope="col">Duration</th>
                </tr>
              </thead>
              <tbody>
                {model.stages.map((stage, at) => (
                  <tr key={at}>
                    <th scope="row">{at + 1}</th>
                    <td>{stage.from === stage.to ? `hold ${stage.to}` : `ramp ${stage.from} → ${stage.to}`}</td>
                    <td>{duration(stage.durationMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null
        )}
      </Disclosure>
    </section>
  );
}

// ---- the page -----------------------------------------------------------------------------------------

/** What failed in tearing down after the load (PF15), in the terminal's words. */
function TeardownCard({ record }: { record: LoadSummaryRecord }) {
  const failures = record.teardownFailures;
  if (failures === undefined) {
    return null;
  }
  return (
    <section class="sheet ld-lead" aria-label="Teardown failed">
      <h2 class="ld-eyebrow t-failed">Teardown failed</h2>
      {failures.map((failure, at) => (
        <div key={at}>
          {/* A worker lost before its share was done took figures with it. */}
          <p>{teardownText(failure, { figuresComplete: figuresComplete(record) })}</p>
          <pre class="err">{failure.error}</pre>
        </div>
      ))}
    </section>
  );
}

function Panel({ record }: { record: LoadSummaryRecord }) {
  // Collapsed, and on the scenarios that need attention when any do (D-217): a large mix opens on what to look at.
  const [listing, setListing] = useState<Listing>(() => ({
    open: false,
    filter: flaggedScenarios(record).length > 0 ? "attention" : "all",
    query: "",
    limit: PAGE,
  }));
  const change = (next: Partial<Listing>): void => setListing((previous) => ({ ...previous, ...next }));
  const verdict = verdictOf(record);
  // The gate line's failed rows, worst first; pressing one picks the evidence the lead card shows (D-218 L3).
  const failed = record.iterations > 0 ? failedWorstFirst(record.thresholds) : [];
  const [selected, setSelected] = useState(0);
  const lead = failed[Math.min(selected, failed.length - 1)];
  const showFlagged = (): void => {
    const narrowings = { node: undefined, group: undefined };
    change({ open: true, filter: "attention", ...narrowings, scenario: undefined, step: undefined, query: "", limit: PAGE });
    scrollTo("ld-mix");
  };
  const jump = (place: Place): void => {
    const narrowings = { node: undefined, group: undefined };
    change({ open: true, filter: "all", ...narrowings, scenario: place.scenario, step: place.step, query: "", limit: Infinity });
    scrollTo(placeAnchor(record, place));
  };
  /** A card's link: the scenario open in the list, its examples listed, this one shown. */
  const openExample = ({ at, exemplar }: Example): void => {
    const narrowings = { node: undefined, group: undefined };
    const place = { scenario: scenarioIdOf(exemplar), step: undefined, examples: true, example: at };
    change({ open: true, filter: "all", ...narrowings, ...place, query: "", limit: Infinity });
    scrollTo(`ld-ex-${at}`);
  };
  return (
    <div class="ov ld">
      <LoadVerdict
        record={record}
        verdict={verdict}
        selected={selected}
        onSelect={setSelected}
        onFlagged={showFlagged}
        jump={jump}
      />
      <StoppedCard record={record} openExample={openExample} />
      <TeardownCard record={record} />
      {lead && !stoppedTheLoad(record, lead) && (
        <FailCard record={record} outcome={lead} jump={jump} openExample={openExample} />
      )}
      <Periods record={record} />
      <OverTime record={record} />
      <Scenarios record={record} listing={listing} change={change} />
      <Errors record={record} />
      <Details record={record} />
    </div>
  );
}

export function LoadPage() {
  const record = run.value && loadSummaryOf(run.value);
  return record ? <Panel record={record} /> : null;
}
