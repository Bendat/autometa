import type { TraceRecordLog } from "@autometa/messages";

import { fmtMs } from "../format.js";
import type { SpanList, SpanRow } from "../spans.js";
import { Icon } from "./icons.js";

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** What an exchange's own line says of the server: `server 38 ms · 6 spans · 1 error`. */
export function ServerSummary({ list }: { list: SpanList | undefined }) {
  if (!list || list.rows.length === 0) {
    return null;
  }
  return (
    <span class="srvsum">
      server {fmtMs(list.totalMs)} · {plural(list.rows.length, "span")}
      {list.errors > 0 && <span class="srverr"> · {plural(list.errors, "error")}</span>}
    </span>
  );
}

function Logs({ logs }: { logs: readonly TraceRecordLog[] }) {
  return logs.length === 0 ? null : (
    <ul class="srvlogs mono">
      {logs.map((log, at) => (
        <li key={at}>
          {log.severity && <span class="muted">{log.severity} </span>}
          {log.message}
        </li>
      ))}
    </ul>
  );
}

function Line({ row, totalMs }: { row: SpanRow; totalMs: number }) {
  const { span } = row;
  const scale = totalMs > 0 ? 100 / totalMs : 0;
  return (
    <span class={`srvline ${span.status === "error" ? "failed" : ""}`}>
      <span class="srvname" style={{ paddingLeft: `${row.depth * 14}px` }} title={`${span.service ?? ""} ${span.name}`.trim()}>
        {span.status === "error" && <span class="srverr">error </span>}
        {span.service && <span class="srvservice">{span.service}</span>} <code>{span.name}</code>
      </span>
      <span class="srvbar" aria-hidden="true">
        <span
          style={{
            marginLeft: `${Math.min(row.offsetMs * scale, 99)}%`,
            width: `${Math.max(span.durationMs * scale, 1)}%`,
          }}
        />
      </span>
      <span class="dur">{fmtMs(span.durationMs)}</span>
    </span>
  );
}

function Span({ row, totalMs }: { row: SpanRow; totalMs: number }) {
  const attributes = Object.entries(row.span.attributes);
  const more = attributes.length > 0 || row.span.statusMessage !== undefined || row.logs.length > 0;
  if (!more) {
    return (
      <li class="srvrow">
        <span class="chev" aria-hidden="true" />
        <Line row={row} totalMs={totalMs} />
      </li>
    );
  }
  return (
    <li>
      <details>
        <summary class="srvrow">
          <span class="chev">
            <Icon name="chevron" size={12} />
          </span>
          <Line row={row} totalMs={totalMs} />
        </summary>
        <div class="srvmore">
          {row.span.statusMessage !== undefined && <p class="srverr">{row.span.statusMessage}</p>}
          {attributes.length > 0 && (
            <table class="t kvt">
              <tbody>
                {attributes.map(([name, value]) => (
                  <tr key={name}>
                    <th scope="row">{name}</th>
                    <td>
                      <code>{String(value)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <Logs logs={row.logs} />
        </div>
      </details>
    </li>
  );
}

/** A request's server spans, indented under one another, with a bar each on one scale. */
export function ServerSpans({ list, title }: { list: SpanList | undefined; title?: string }) {
  if (!list) {
    return null;
  }
  return (
    <div class="srv">
      {list.rows.length > 0 && (
        <>
          {title && <div class="h5">{title}</div>}
          <ul class="srvspans" aria-label="Server spans">
            {list.rows.map((row) => (
              <Span key={row.span.spanId} row={row} totalMs={list.totalMs} />
            ))}
          </ul>
        </>
      )}
      <Logs logs={list.logs} />
      {list.note && <p class="muted srvnote">{list.note}</p>}
    </div>
  );
}
