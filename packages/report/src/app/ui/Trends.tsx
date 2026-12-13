import type { HistoryPoint } from "../../model/history.js";
import { trend } from "../../model/history.js";
import { fmtDate, fmtEnds, plural } from "../format.js";

/** A line over the runs: a name, its values, which axis it reads against, and how its numbers are written. */
interface ChartSeries {
  name: string;
  values: readonly number[];
  axis: "left" | "right";
  /** The second line of a chart is dashed, so colour is not the only way to tell them apart. */
  dashed?: boolean;
  /** Its values are whole numbers (a count): the axis steps by whole numbers. */
  whole?: boolean;
  format: (value: number) => string;
}

const W = 480;
const H = 190;
const PAD = { left: 44, right: 44, top: 12, bottom: 28 };

/** A scale that starts at 0 and ends on a round number at or above `max`, with its ticks. */
export function niceScale(max: number, whole = false, count = 4): number[] {
  if (max <= 0) {
    return [0, 1];
  }
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const nice =
    [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ??
    10 * magnitude;
  const step = whole ? Math.max(1, Math.ceil(nice)) : nice;
  const ticks: number[] = [];
  for (let value = 0; value < max + step * 0.999; value += step) {
    ticks.push(Math.round(value * 1e6) / 1e6);
    if (value >= max) {
      break;
    }
  }
  return ticks;
}

function LineChart({
  points,
  series,
  label,
  fixed,
}: {
  points: readonly HistoryPoint[];
  series: readonly ChartSeries[];
  label: string;
  /** A scale that is given (0 to 100 for a percentage), for the left axis. */
  fixed?: number[];
}) {
  const left = series.filter((one) => one.axis === "left");
  const right = series.filter((one) => one.axis === "right");
  const scaleOf = (group: readonly ChartSeries[], given?: number[]) =>
    given ??
    niceScale(
      Math.max(0, ...group.flatMap((one) => one.values)),
      group.every((one) => one.whole)
    );
  const leftTicks = scaleOf(left, fixed);
  const rightTicks = right.length > 0 ? scaleOf(right) : [];
  const x = (at: number): number =>
    PAD.left +
    (points.length === 1
      ? 0
      : (at / (points.length - 1)) * (W - PAD.left - PAD.right));
  const yOf = (ticks: number[]) => {
    const top = ticks[ticks.length - 1] as number;
    return (value: number): number =>
      PAD.top + (1 - value / top) * (H - PAD.top - PAD.bottom);
  };
  const yLeft = yOf(leftTicks);
  const yRight = yOf(rightTicks.length > 0 ? rightTicks : [0, 1]);
  const ends = fmtEnds(
    (points[0] as HistoryPoint).at,
    (points[points.length - 1] as HistoryPoint).at
  );
  const text = `${label}, ${plural(points.length, "run")}: ${series
    .map(
      (one) =>
        `${one.name} ${one.values.map((value) => one.format(value)).join(", ")}`
    )
    .join("; ")}`;
  return (
    <svg
      class="chart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={text}
      preserveAspectRatio="xMidYMid meet"
    >
      {leftTicks.map((tick) => (
        <g key={`l${tick}`}>
          <line
            class="grid"
            x1={PAD.left}
            x2={W - PAD.right}
            y1={yLeft(tick)}
            y2={yLeft(tick)}
          />
          <text class="tick" x={PAD.left - 8} y={yLeft(tick)} text-anchor="end">
            {left[0]?.format(tick)}
          </text>
        </g>
      ))}
      {rightTicks.map((tick) => (
        <text
          key={`r${tick}`}
          class="tick"
          x={W - PAD.right + 8}
          y={yRight(tick)}
          text-anchor="start"
        >
          {right[0]?.format(tick)}
        </text>
      ))}
      <text class="tick" x={PAD.left} y={H - 8} text-anchor="start">
        {ends[0]}
      </text>
      <text class="tick" x={W - PAD.right} y={H - 8} text-anchor="end">
        {ends[1]}
      </text>
      {series.map((one) => {
        const y = one.axis === "left" ? yLeft : yRight;
        const path = one.values
          .map((value, at) => `${at === 0 ? "M" : "L"}${x(at)},${y(value)}`)
          .join(" ");
        return (
          <g key={one.name} class={`line ${one.dashed ? "dashed" : ""}`}>
            <path d={path} fill="none" />
            {one.values.map((value, at) => (
              <circle
                key={at}
                cx={x(at)}
                cy={y(value)}
                r={at === points.length - 1 ? 3.5 : 2.2}
              >
                <title>
                  {`${one.name}: ${one.format(value)}, run ${
                    (points[at] as HistoryPoint).label ?? ""
                  } ${fmtDate((points[at] as HistoryPoint).at)}`}
                </title>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}

/** The trends over the runs of a history: pass rate, then failed scenarios and duration. Two runs or more. */
export function TrendCharts({ points }: { points: readonly HistoryPoint[] }) {
  const trends = trend(points);
  const percent = (value: number): string => `${Math.round(value * 10) / 10}%`;
  const count = (value: number): string => String(Math.round(value));
  const seconds = (value: number): string =>
    value >= 100
      ? `${Math.round(value)} s`
      : `${Math.round(value * 10) / 10} s`;
  return (
    <div class="grid2">
      <div>
        <h3>Pass rate over runs</h3>
        <LineChart
          points={points}
          label="Pass rate over runs"
          fixed={[0, 25, 50, 75, 100]}
          series={[
            {
              name: "Pass rate",
              values: trends.passRate,
              axis: "left",
              format: percent,
            },
          ]}
        />
      </div>
      <div>
        <h3>Failed scenarios and duration over runs</h3>
        <LineChart
          points={points}
          label="Failed scenarios and duration over runs"
          series={[
            {
              name: "Failed scenarios",
              values: trends.failed,
              axis: "left",
              whole: true,
              format: count,
            },
            {
              name: "Duration",
              values: trends.duration,
              axis: "right",
              dashed: true,
              format: seconds,
            },
          ]}
        />
        <p class="chartkey note">
          <span class="key solid" aria-hidden="true" /> Failed scenarios, left
          axis <span class="key dash" aria-hidden="true" /> Duration, right axis
        </p>
      </div>
    </div>
  );
}
