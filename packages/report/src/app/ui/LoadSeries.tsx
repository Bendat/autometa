// A load over time (D-220 PF58): two panels on one time axis, a rate above and a p95 below, each line named at its
// end. Its figures and words are worked out in `../load-series.ts`; this file only places them. Tab reaches the
// chart, and the arrow keys, Home and End move between windows.
import type { LoadSummaryRecord } from "@autometa/messages";
import { useEffect, useRef, useState } from "preact/hooks";

import { fmtMs } from "../format.js";
import { seriesOf, type SeriesLine, type SeriesView } from "../load-series.js";
import { duration, moment } from "../load-summary.js";
import { Disclosure } from "./language.js";

/** What it is drawn at where nothing can be measured. */
const DEFAULT_WIDTH = 960;
const LEFT = 46;
const ROW = 14;
/** A line of a panel's title, above its plot. */
const TITLE = 20;
const RATE_HEIGHT = 120;
const P95_HEIGHT = 170;
/** A letter of the chart's 11px text, about. */
const LETTER = 6.2;

/** The time steps the axis labels, in seconds. */
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400];

const fit = (text: string, width: number): string => {
  const letters = Math.max(3, Math.floor(width / LETTER));
  return text.length <= letters ? text : `${text.slice(0, letters - 1)}…`;
};

/** A round scale from 0 that holds `max`, in two to four steps. */
function ticksOf(max: number): number[] {
  const top = max > 0 ? max : 1;
  const magnitude = 10 ** Math.floor(Math.log10(top / 3));
  const step = ([1, 2, 5, 10].find((each) => top / (each * magnitude) <= 3.5) ?? 10) * magnitude;
  return Array.from({ length: Math.ceil(top / step - 1e-9) + 1 }, (_, at) => Math.round(at * step * 1000) / 1000);
}

const largest = (lines: readonly (readonly (number | undefined)[])[]): number =>
  lines.reduce((most, values) => values.reduce<number>((all, value) => Math.max(all, value ?? 0), most), 0);

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Where a bound is named: at its left or right end, above or below its line, wherever the fewest of the measured points
 * and of the other bounds' names are in the way. The first of those is above, at the left. None is set close to the
 * time axis under the plot.
 */
function placeName(
  { from, to, line, wide }: { from: number; to: number; line: number; wide: number },
  taken: readonly Box[],
  points: readonly (readonly [number, number])[],
  floor: { top: number; bottom: number }
): { box: Box; x: number; y: number; anchor: "start" | "end" } {
  const places = [
    { x: from + 4, y: line - 5, anchor: "start" as const },
    { x: to - 4, y: line - 5, anchor: "end" as const },
    { x: from + 4, y: line + 13, anchor: "start" as const },
    { x: to - 4, y: line + 13, anchor: "end" as const },
  ].map((place) => {
    const left = place.anchor === "start" ? place.x : place.x - wide;
    const box = { left, right: left + wide, top: place.y - 9, bottom: place.y + 3 };
    const outside = box.top < floor.top - 8 || box.bottom > floor.bottom - 8;
    const inTheWay =
      (outside ? 1e6 : 0) +
      taken.filter((other) => overlaps(box, other)).length * 1e3 +
      points.filter(([x, y]) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom).length;
    return { ...place, box, inTheWay };
  });
  return places.reduce((best, place) => (place.inTheWay < best.inTheWay ? place : best));
}

/** Moves labels that would overlap apart, keeping their order, within `[top, bottom]`. */
function apart(wanted: readonly number[], top: number, bottom: number): number[] {
  const order = wanted.map((y, at) => ({ y, at })).sort((a, b) => a.y - b.y || a.at - b.at);
  const placed: number[] = [];
  let floor = top;
  for (const each of order) {
    each.y = Math.max(each.y, floor);
    floor = each.y + ROW;
  }
  let ceiling = bottom;
  for (const each of [...order].reverse()) {
    each.y = Math.min(each.y, ceiling);
    ceiling = each.y - ROW;
    placed[each.at] = each.y;
  }
  return placed;
}

interface Scale {
  readonly x: (ms: number) => number;
  readonly centre: (at: number) => number;
  /** The plot's right edge, and the room past it for names. */
  readonly right: number;
  readonly gutter: number;
}

/** A panel's lines, each named past the plot's right edge at the height it ends at. */
function Lines({
  lines,
  first,
  y,
  scale,
  top,
  bottom,
  broken,
}: {
  lines: readonly SeriesLine[];
  /** The colour of the panel's first line: colours run on from one panel to the next. */
  first: number;
  y: (value: number) => number;
  scale: Scale;
  top: number;
  bottom: number;
  /** A rate breaks where its group is not running; a p95 runs on over a window nothing ended in. */
  broken: boolean;
}) {
  const colour = (at: number): string => `ld-s${((first + at) % 4) + 1}${first + at >= 4 ? " ld-cycled" : ""}`;
  const path = (values: readonly (number | undefined)[]): { d: string; dots: [number, number][] } => {
    let d = "";
    let pen = false;
    // Each point, and whether the line reaches it from the one before.
    const drawn: { point: [number, number]; joined: boolean }[] = [];
    values.forEach((value, at) => {
      if (value === undefined) {
        pen = pen && !broken;
        return;
      }
      const point: [number, number] = [scale.centre(at), y(value)];
      drawn.push({ point, joined: pen });
      d += `${pen ? "L" : "M"}${point[0].toFixed(1)} ${point[1].toFixed(1)}`;
      pen = true;
    });
    // A point no line reaches or leaves, broken or not, is drawn as a dot: a line of one point shows nothing.
    const dots = drawn.filter(({ joined }, at) => !joined && !drawn[at + 1]?.joined).map(({ point }) => point);
    return { d, dots };
  };
  const ends = lines.map(({ values }) => {
    const at = values.reduce<number>((last, value, index) => (value === undefined ? last : index), -1);
    return at < 0 ? undefined : { x: scale.centre(at), y: y(values[at] as number) };
  });
  const named = apart(
    ends.map((end) => end?.y ?? bottom),
    top + 4,
    bottom - 2
  );
  return (
    <>
      {lines.map((line, at) => {
        const { d, dots } = path(line.values);
        const planned = line.planned;
        const starts = planned?.findIndex((value) => value !== undefined) ?? -1;
        const end = ends[at];
        const label = named[at] as number;
        return (
          <g key={at} class={colour(at)}>
            {planned && starts >= 0 && (
              <>
                <path class="ld-planned" d={path(planned).d} />
                <text class="ld-faint" x={scale.centre(starts) + 2} y={y(planned[starts] as number) - 5}>
                  planned
                </text>
              </>
            )}
            {d && <path class="ld-line" d={d} />}
            {dots.map(([cx, cy], index) => (
              <circle key={index} class="ld-dot" cx={cx} cy={cy} r={2} />
            ))}
            {end && (end.x < scale.right - 12 || Math.abs(end.y - label) > 3) && (
              <path class="ld-leader" d={`M${(end.x + 2).toFixed(1)} ${end.y.toFixed(1)}L${scale.right + 2} ${label.toFixed(1)}`} />
            )}
            <line class="ld-key" x1={scale.right + 4} x2={scale.right + 12} y1={label} y2={label} />
            <text class="ld-name-at" x={scale.right + 15} y={label + 4}>
              <title>{line.name}</title>
              {fit(line.name, scale.gutter - 16)}
              {end ? "" : " (none)"}
            </text>
          </g>
        );
      })}
    </>
  );
}

/** The grid and figures of a panel's one scale. */
function Axis({
  ticks,
  y,
  format,
  right,
}: {
  ticks: readonly number[];
  y: (value: number) => number;
  format: (value: number) => string;
  right: number;
}) {
  return (
    <g class="ld-yaxis">
      {ticks.map((tick) => (
        <g key={tick}>
          <line class="ld-grid" x1={LEFT} x2={right} y1={y(tick)} y2={y(tick)} />
          <text class="ld-faint" x={LEFT - 6} y={y(tick) + 4} text-anchor="end">
            {format(tick)}
          </text>
        </g>
      ))}
    </g>
  );
}

function useWidth(): [{ current: HTMLDivElement | null }, number] {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const measure = (): void => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [box, width];
}

function SeriesChart({ view }: { view: SeriesView }) {
  const [box, width] = useWidth();
  const [read, setRead] = useState<number>();
  const [at, setAt] = useState(0);
  const show = (index: number): void => {
    setRead(index);
    setAt(index);
  };
  const move = (event: KeyboardEvent, index: number): void => {
    const last = view.count - 1;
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
    if (to === undefined) return;
    event.preventDefault();
    const windows = (event.currentTarget as HTMLElement).parentElement?.children;
    (windows?.[to] as HTMLElement | undefined)?.focus?.();
    show(to);
  };

  // Room for the longest name, up to a share of the width.
  const longest = [...view.rate.lines, ...view.latency.lines].reduce((most, line) => Math.max(most, line.name.length), 0);
  const gutter = Math.round(Math.max(64, Math.min(longest * LETTER + 22, width * 0.34, 180)));
  const plot = Math.max(40, width - LEFT - gutter);
  const right = LEFT + plot;
  const endMs = view.count * view.windowMs;
  const x = (ms: number): number => LEFT + (Math.min(ms, endMs) / endMs) * plot;
  const scale: Scale = { x, centre: (index) => x((index + 0.5) * view.windowMs), right, gutter };

  // Each group's start, its name beside a short rule, on as many rows as keep the names apart.
  const rows: number[] = [];
  const starts = view.starts.map((start) => {
    const from = x(start.atMs);
    const wide = start.name.length * LETTER + 10;
    const leftwards = from + wide > width;
    const [a, b] = leftwards ? [from - wide, from] : [from, from + wide];
    let row = rows.findIndex((end) => a >= end);
    if (row < 0) row = rows.length;
    rows[row] = b;
    return { ...start, x: from, row, leftwards };
  });

  // The panel's title first, so that no period's name or start rule runs across it.
  const periodTop = TITLE;
  const startTop = periodTop + (view.periods.length > 0 ? ROW + 2 : 0);
  const rateTop = startTop + rows.length * ROW + 8;
  const rateBottom = rateTop + RATE_HEIGHT;
  const p95Top = rateBottom + TITLE + 8;
  const p95Bottom = p95Top + P95_HEIGHT;
  const height = p95Bottom + 26;

  const rateTicks = ticksOf(largest(view.rate.lines.flatMap((line) => [line.values, line.planned ?? []])));
  const measured = largest(view.latency.lines.map((line) => line.values));
  // A bound far above what was measured would flatten every line: it is named at the top instead.
  const reachable = view.latency.bounds.filter((bound) => measured === 0 || bound.value <= measured * 4);
  const p95Ticks = ticksOf(Math.max(measured, ...reachable.map((bound) => bound.value)));
  const rateMax = rateTicks[rateTicks.length - 1] as number;
  const p95Max = p95Ticks[p95Ticks.length - 1] as number;
  const rateY = (value: number): number => rateBottom - (value / rateMax) * RATE_HEIGHT;
  const p95Y = (value: number): number => p95Bottom - (Math.min(value, p95Max) / p95Max) * P95_HEIGHT;

  const step = STEPS.find((each) => (each * 1000 * plot) / endMs >= 42) ?? (STEPS[STEPS.length - 1] as number);
  const times = Array.from({ length: Math.floor(endMs / (step * 1000)) + 1 }, (_, index) => index * step * 1000);

  const shades = (top: number, bottom: number) =>
    view.periods.map((period) => (
      <rect
        key={period.name}
        class="ld-period"
        x={x(period.fromMs) + 1}
        y={top}
        width={Math.max(0, x(period.toMs) - x(period.fromMs) - 2)}
        height={bottom - top}
      />
    ));

  const measuredAt = view.latency.lines.flatMap((line) =>
    line.values.flatMap((value, index): [number, number][] =>
      value === undefined ? [] : [[scale.centre(index), p95Y(value)]]
    )
  );
  const taken: Box[] = [];
  const bounds = [...view.latency.bounds]
    .sort((a, b) => b.value - a.value)
    .map((bound) => {
      // Above the scale, a bound is named at the top and draws no line.
      const over = bound.value > p95Max;
      const line = over ? p95Top + 14 + taken.length * ROW : p95Y(bound.value);
      const [from, to] = [x(bound.fromMs), x(bound.toMs)];
      const text = fit(`${over ? "↑ " : ""}${bound.label}`, to - from - 8);
      const name = placeName({ from, to, line, wide: text.length * LETTER }, taken, measuredAt, {
        top: p95Top,
        bottom: p95Bottom,
      });
      taken.push(name.box);
      return { ...bound, over, line, text, name };
    });

  const cursor = read === undefined ? undefined : scale.centre(read);

  return (
    <figure class="ld-time">
      <p class={`ld-read ${read === undefined ? "muted" : ""}`} aria-live="polite">
        {read === undefined
          ? "Point at the chart, or Tab to it and use the arrow keys, to read a window."
          : view.readings[read]}
      </p>
      <div class="ld-time-box" ref={box}>
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
          {view.periods.map((period) => (
            <text key={period.name} class="ld-period-label" x={x(period.fromMs) + 4} y={periodTop + 11}>
              <title>{period.name}</title>
              {fit(period.name, x(period.toMs) - x(period.fromMs) - 6)}
            </text>
          ))}
          {starts.map((start) => (
            <g key={start.name}>
              <line class="ld-start" x1={start.x} x2={start.x} y1={startTop + start.row * ROW + 2} y2={rateTop} />
              <text
                class="ld-start-name"
                x={start.x + (start.leftwards ? -4 : 4)}
                y={startTop + start.row * ROW + 11}
                text-anchor={start.leftwards ? "end" : "start"}
              >
                {start.name}
              </text>
            </g>
          ))}
          <g class="ld-panel ld-panel-rate">
            <text class="ld-panel-title" x={0} y={12}>
              Completed a second
            </text>
            {shades(rateTop, rateBottom)}
            <Axis ticks={rateTicks} y={rateY} format={String} right={right} />
            <Lines lines={view.rate.lines} first={0} y={rateY} scale={scale} top={rateTop} bottom={rateBottom} broken />
          </g>
          <g class="ld-panel ld-panel-p95">
            <text class="ld-panel-title" x={0} y={p95Top - 8}>
              p95
            </text>
            {shades(p95Top, p95Bottom)}
            <Axis ticks={p95Ticks} y={p95Y} format={(value) => (value === 0 ? "0" : fmtMs(value))} right={right} />
            {bounds.map((bound, index) => (
              <g key={index}>
                {!bound.over && (
                  <line
                    class={`ld-bound${bound.failed ? " failed" : ""}`}
                    x1={x(bound.fromMs)}
                    x2={x(bound.toMs)}
                    y1={bound.line}
                    y2={bound.line}
                  />
                )}
                <text
                  class={`ld-bound-name${bound.failed ? " failed" : ""}`}
                  x={bound.name.x}
                  y={bound.name.y}
                  text-anchor={bound.name.anchor}
                >
                  <title>{bound.label}</title>
                  {bound.text}
                </text>
              </g>
            ))}
            <Lines
              lines={view.latency.lines}
              first={view.rate.lines.length}
              y={p95Y}
              scale={scale}
              top={p95Top}
              bottom={p95Bottom}
              broken={false}
            />
          </g>
          <g class="ld-xaxis">
            <line class="ld-base" x1={LEFT} x2={right} y1={p95Bottom} y2={p95Bottom} />
            {view.flags.map((flag) => (
              <rect
                key={flag.at}
                class="ld-tick"
                x={x(flag.at * view.windowMs)}
                y={p95Bottom + 1}
                width={Math.max(2, plot / view.count - 1)}
                height={5}
              >
                <title>{flag.text}</title>
              </rect>
            ))}
            {times.map((time) => (
              <text
                key={time}
                class="ld-faint"
                x={x(time)}
                y={p95Bottom + 19}
                text-anchor={x(time) > right - 14 ? "end" : "middle"}
              >
                {moment(time)}
              </text>
            ))}
          </g>
          {cursor !== undefined && <line class="ld-cursor" x1={cursor} x2={cursor} y1={rateTop} y2={p95Bottom} />}
        </svg>
        <div
          class="ld-windows"
          role="group"
          aria-label="Over time. Arrow keys move between windows."
          style={{ left: `${LEFT}px`, width: `${plot}px`, top: `${rateTop}px`, height: `${p95Bottom - rateTop}px` }}
        >
          {view.readings.map((reading, index) => (
            <span
              key={index}
              role="img"
              aria-label={reading}
              tabIndex={index === at ? 0 : -1}
              onFocus={() => show(index)}
              onMouseEnter={() => show(index)}
              onKeyDown={(event) => move(event, index)}
            />
          ))}
        </div>
      </div>
      {view.latency.note && <p class="note">{view.latency.note}</p>}
      {view.flags.length > 0 && <p class="note">Amber ticks on the time axis mark windows with errors or dropped arrivals.</p>}
    </figure>
  );
}

/** The load over time: open by itself for a load of several groups or with periods. */
export function OverTime({ record }: { record: LoadSummaryRecord }) {
  const view = seriesOf(record);
  if (!view) return null;
  return (
    <section class="sheet ld-sec ld-series" aria-label="Over time">
      <Disclosure title="Over time" summary={`throughput and p95, in ${duration(view.windowMs)} windows`} open={view.open}>
        <SeriesChart view={view} />
      </Disclosure>
    </section>
  );
}
