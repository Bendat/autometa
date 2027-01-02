// A scenario's timeline (`../timeline.ts`): a lane for each hook and step on one time axis, each HTTP exchange on its
// own line in its step's lane, and repeated ones on one line, a tick for each, until it is unfolded. As the load's chart over time is, it is read a bar at a time: Tab reaches the bars once,
// and the arrow keys, Home and End move between them.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";

import { fmtMs } from "../format.js";
import { isRun, type Span, type TimelineExchange, type TimelineRun, type TimelineView } from "../timeline.js";
import { StatusMark } from "./icons.js";

const percent = (value: number): string => `${Math.round(value * 1000) / 1000}%`;

export function Timeline({ view }: { view: TimelineView }) {
  const [read, setRead] = useState<string>();
  const [at, setAt] = useState(0);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set<string>());
  // The bars on screen, in order.
  const readings = view.lanes.flatMap((lane) => [
    ...(lane.bar ? [lane.bar.reading] : []),
    ...lane.requests.flatMap((request) => [
      request.reading,
      ...(isRun(request) && unfolded.has(request.id) ? request.calls.map((call) => call.reading) : []),
    ]),
  ]);
  const show = (index: number): void => {
    setRead(readings[index]);
    setAt(index);
  };
  const move = (event: KeyboardEvent, index: number): void => {
    const last = readings.length - 1;
    const to =
      event.key === "ArrowDown" || event.key === "ArrowRight"
        ? Math.min(last, index + 1)
        : event.key === "ArrowUp" || event.key === "ArrowLeft"
        ? Math.max(0, index - 1)
        : event.key === "Home"
        ? 0
        : event.key === "End"
        ? last
        : undefined;
    if (to === undefined) return;
    event.preventDefault();
    const chart = (event.currentTarget as HTMLElement).closest(".tl-lanes");
    chart?.querySelectorAll<HTMLElement>(".tl-bar")[to]?.focus?.();
    show(to);
  };

  const left = (ms: number): string => percent((ms / view.totalMs) * 100);
  /** A row's track: its gridlines and its one bar, which the whole track is hovered for. */
  const track = (kind: string, index: number, span: Span & { reading: string }, marks?: ComponentChildren) => (
    <span class="tl-track" onMouseEnter={() => show(index)}>
      {grid}
      <span
        class={`tl-bar ${kind}`}
        role="img"
        aria-label={span.reading}
        tabIndex={index === at ? 0 : -1}
        style={`left:${left(span.startMs)};width:${left(span.durationMs)};`}
        onFocus={() => show(index)}
        onKeyDown={(event) => move(event, index)}
      >
        {marks}
      </span>
    </span>
  );
  const grid = view.ticks.map((tick) => <i key={tick} class="tl-grid" aria-hidden="true" style={`left:${left(tick)};`} />);

  let bars = 0;
  const requestRow = (exchange: TimelineExchange, kind: string) => (
    <div key={exchange.id} class={`tl-row tl-http ${kind}`}>
      <span class="tl-name" title={`${exchange.method} ${exchange.path ?? ""}`.trim()}>
        <span class="method">{exchange.method}</span>
        {exchange.path && <code>{exchange.path}</code>}
        <span class={`code ${exchange.flagged ? "flagged" : ""}`}>{exchange.status ?? "no response"}</span>
      </span>
      {track("tl-http-bar", bars++, exchange)}
      <span class="dur">{fmtMs(exchange.durationMs)}</span>
    </div>
  );
  const runRows = (run: TimelineRun) => {
    const open = unfolded.has(run.id);
    const index = bars++;
    const toggle = (): void => {
      const next = new Set(unfolded);
      if (open) next.delete(run.id);
      else next.add(run.id);
      setUnfolded(next);
      // The bars are counted again with the rows there now: the run's own stays the one Tab reaches.
      setAt(index);
    };
    // A run of one instant has nothing to place its ticks along.
    const along = (ms: number): string => percent(run.durationMs > 0 ? ((ms - run.startMs) / run.durationMs) * 100 : 0);
    return [
      <div key={run.id} class="tl-row tl-http tl-run">
        <span class="tl-name" title={`${run.method} ${run.path}`}>
          <span class="method">{run.method}</span>
          <code>{run.path}</code>
          <span class="tl-count">× {run.calls.length}</span>
          <span class="tl-slowest">slowest {fmtMs(run.slowestMs)}</span>
          {run.wrong > 0 && <span class="tl-wrong">{run.wrong} flagged</span>}
          <button
            type="button"
            class="tl-fold"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} calls: ${run.calls.length} of ${run.method} ${run.path}`}
            onClick={toggle}
          >
            {open ? "Hide" : "Show"} calls
          </button>
        </span>
        {track(
          "tl-strip",
          index,
          run,
          run.calls.map((call) => (
            <i key={call.id} class={`tl-tick ${call.wrong ? "flagged" : ""}`} style={`left:${along(call.startMs)};`} />
          ))
        )}
        <span class="dur">{fmtMs(run.durationMs)}</span>
      </div>,
      ...(open ? run.calls.map((call) => requestRow(call, "tl-call")) : []),
    ];
  };
  return (
    <figure class="tl">
      <p class={`tl-read ${read === undefined ? "muted" : ""}`} aria-live="polite">
        {read ?? "Point at a bar, or Tab to it and use the arrow keys, to read it."}
      </p>
      <div class="tl-axis" aria-hidden="true">
        <div>
          {view.ticks.map((tick) => (
            // A tick near the end is named to its left, so that its name stays inside the axis.
            <span key={tick} class={tick > view.totalMs * 0.92 ? "end" : ""} style={`left:${left(tick)};`}>
              {tick === 0 ? "0" : fmtMs(tick)}
            </span>
          ))}
        </div>
      </div>
      <ol class="tl-lanes" aria-label="Timeline. Arrow keys move between bars.">
        {view.lanes.map((lane) => (
          <li key={lane.id} class="tl-lane">
            <div class="tl-row">
              <span class="tl-name" title={`${lane.keyword ?? ""} ${lane.text}`.trim()}>
                <StatusMark status={lane.bar ? lane.status : "unknown"} size={14} label={false} />
                <span>
                  {lane.keyword !== undefined && <span class="kwd">{lane.keyword} </span>}
                  {lane.text}
                </span>
              </span>
              {lane.bar ? track("tl-step", bars++, lane.bar) : <span class="tl-track">{grid}</span>}
              <span class="dur">{lane.bar ? fmtMs(lane.bar.durationMs) : "not run"}</span>
            </div>
            {lane.requests.map((request) =>
              isRun(request) ? runRows(request) : requestRow(request, "")
            )}
          </li>
        ))}
      </ol>
      <p class="tl-key note">
        <span>
          <i class="tl-k-step" aria-hidden="true" />
          Hook or step
        </span>
        <span>
          <i class="tl-k-http" aria-hidden="true" />
          HTTP request
        </span>
        {view.lanes.some((lane) => lane.requests.some((request) => isRun(request) && request.wrong > 0)) && (
          <span>
            <i class="tl-k-flag" aria-hidden="true" />
            Error status or no response
          </span>
        )}
      </p>
    </figure>
  );
}
