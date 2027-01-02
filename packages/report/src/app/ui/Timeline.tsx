// A scenario's timeline (`../timeline.ts`): a lane for each hook and step on one time axis, each HTTP exchange on its
// own line in its step's lane. As the load's chart over time is, it is read a bar at a time: Tab reaches the bars once,
// and the arrow keys, Home and End move between them.
import { useState } from "preact/hooks";

import { fmtMs } from "../format.js";
import type { Span, TimelineView } from "../timeline.js";
import { StatusMark } from "./icons.js";

const percent = (value: number): string => `${Math.round(value * 1000) / 1000}%`;

export function Timeline({ view }: { view: TimelineView }) {
  const [read, setRead] = useState<string>();
  const [at, setAt] = useState(0);
  const readings = view.lanes.flatMap((lane) => [
    ...(lane.bar ? [lane.bar.reading] : []),
    ...lane.exchanges.map((exchange) => exchange.reading),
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
  const track = (kind: string, index: number, span: Span & { reading: string }) => (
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
      />
    </span>
  );
  const grid = view.ticks.map((tick) => <i key={tick} class="tl-grid" aria-hidden="true" style={`left:${left(tick)};`} />);

  let bars = 0;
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
            {lane.exchanges.map((exchange) => (
              <div key={exchange.id} class="tl-row tl-http">
                <span class="tl-name" title={`${exchange.method} ${exchange.path ?? ""}`.trim()}>
                  <span class="method">{exchange.method}</span>
                  {exchange.path && <code>{exchange.path}</code>}
                  <span class={`code ${exchange.flagged ? "flagged" : ""}`}>{exchange.status ?? "no response"}</span>
                </span>
                {track("tl-http-bar", bars++, exchange)}
                <span class="dur">{fmtMs(exchange.durationMs)}</span>
              </div>
            ))}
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
      </p>
    </figure>
  );
}
