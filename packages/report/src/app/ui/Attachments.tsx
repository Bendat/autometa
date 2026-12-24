import { diffLines } from "diff";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import {
  JsonView,
  allExpanded,
  darkStyles,
  defaultStyles,
} from "react-json-view-lite";
import "react-json-view-lite/dist/index.css";

import { diffText } from "../failure-text.js";
import { isLogType, logLabel, plural } from "../format.js";
import { hopTarget, redirectCount, textOf, withoutTrailingNewlines, type RedirectHop } from "../text.js";
import { traceViews, type SpanList } from "../spans.js";
import { traceHref } from "../trace.js";
import { ServerSpans, ServerSummary } from "./ServerSpans.js";

import {
  HTTP_EXCHANGE_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
} from "../media-types.js";
import { isSecret } from "../../model/redact.js";
import type { Attachment } from "../../model/types.js";
import { run, theme } from "../state.js";
import type { AssertionRow } from "../assertions.js";
import { AssertionCount, AssertionLine } from "./Assertions.js";
import { Icon } from "./icons.js";
import { TraceLink } from "./TraceLink.js";
import { ExchangeNotes } from "./Panels.js";

const MASKED = "•••• redacted";

/** Defence in depth: the writer masks the secrets it knows, and the report masks again what still looks like one. */
const maskDeep = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(maskDeep);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [key, maskDeep(inner)])
    );
  }
  return typeof value === "string" && isSecret(value) ? MASKED : value;
};

const parse = (attachment: Attachment): unknown => {
  try {
    return JSON.parse(textOf(attachment));
  } catch {
    return undefined;
  }
};

const pretty = (body: string): string => {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
};

// react-json-view-lite's own colours failed a contrast check in both themes, so its structural
// classes stay and the colours come from the report's tokens (`.jvl`, `.jvs`, ... in the styles).
const jsonStyle = () => {
  const base = theme.value === "dark" ? darkStyles : defaultStyles;
  const add = (own: string, extra: string): string => `${own} ${extra}`;
  return {
    ...base,
    label: add(base.label, "jvl"),
    stringValue: add(base.stringValue, "jvs"),
    numberValue: add(base.numberValue, "jvn"),
    booleanValue: add(base.booleanValue, "jvo"),
    nullValue: add(base.nullValue, "jvo"),
    undefinedValue: add(base.undefinedValue, "jvo"),
    otherValue: add(base.otherValue, "jvo"),
    punctuation: add(base.punctuation, "jvp"),
    collapsedContent: add(base.collapsedContent, "jvp"),
  };
};

const Json = ({ data }: { data: object }) => (
  <div class="jv">
    <JsonView data={data} shouldExpandNode={allExpanded} style={jsonStyle()} />
  </div>
);

/** Expected versus actual: a line diff for structures, and the two values on a line each otherwise. */
export function DiffView({
  expected,
  actual,
}: {
  expected: unknown;
  actual: unknown;
}) {
  const structured = typeof expected === "object" || typeof actual === "object";
  const parts = structured ? diffLines(diffText(expected), diffText(actual)) : [];
  return (
    <div role="group" aria-label="Expected versus actual">
      <div class="diff-key">
        <span>
          <i class="k d" aria-hidden="true">
            −
          </i>
          Expected
        </span>
        <span>
          <i class="k a" aria-hidden="true">
            +
          </i>
          Actual
        </span>
      </div>
      <pre class="diff">
        {!structured && (
          <>
            <div class="d">{`- ${diffText(expected)}`}</div>
            <div class="a">{`+ ${diffText(actual)}`}</div>
          </>
        )}
        {parts.map((part, index) =>
          structured
            ? part.value
                .replace(/\n$/, "")
                .split("\n")
                .map((line, at) => (
                  <div
                    key={`${index}-${at}`}
                    class={part.added ? "a" : part.removed ? "d" : ""}
                  >
                    {part.added ? "+ " : part.removed ? "- " : "  "}
                    {line}
                  </div>
                ))
            : null
        )}
      </pre>
    </div>
  );
}

/** What `@autometa/http` writes for each call (`HttpExchangeRecord`): names and shapes, never values. */
interface HttpRecord {
  method: string;
  template?: string;
  spec?: string;
  operationId?: string;
  match?: string;
  ambiguous?: boolean;
  status?: number;
  durationMs: number;
  attempts: number;
  params?: { query?: string[]; header?: string[] };
  error?: { type: string };
  fields?: string[];
  fieldsTruncated?: number;
  redirects?: RedirectHop[];
  revealed?: { headers?: string[]; query?: string[]; fields?: string[] };
  trace?: { traceId?: string; spanIds?: string[]; sampled?: boolean };
}

const statusClass = (status: number | undefined): string =>
  status === undefined
    ? "status5xx"
    : status >= 500
    ? "status5xx"
    : status >= 400
    ? "status4xx"
    : "status2xx";

const list = (names: string[] | undefined): ComponentChildren =>
  names && names.length > 0 ? (
    names.map((name, at) => (
      <span key={name}>
        {at > 0 && ", "}
        <code>{name}</code>
      </span>
    ))
  ) : (
    <span class="muted">none</span>
  );

/** The exchange's own text, when the stream carries one: `<METHOD> <url>`, the request, the status line, the response. */
const pathOfTranscript = (
  transcript: Attachment | undefined
): string | undefined =>
  transcript?.fileName?.replace(/^\S+\s+/, "").replace(/\s+\d{3}$/, "");

/** The hops of an exchange, collapsed under it: "2 redirects", opening to each status and where it went. */
function Redirects({ hops }: { hops: RedirectHop[] | undefined }) {
  const count = redirectCount(hops ?? []);
  if (!hops || !count) {
    return null;
  }
  return (
    <details class="hops">
      <summary>{count}</summary>
      <ol class="mono">
        {hops.map((hop, at) => (
          <li key={at}>
            <span class="code">{hop.status}</span> →{" "}
            <code>{hopTarget(hop) ?? hop.url}</code>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function HttpExchange({
  record,
  transcript,
  server,
}: {
  record: HttpRecord;
  transcript?: Attachment | undefined;
  /** The fetched server spans of this request. */
  server?: SpanList | undefined;
}) {
  const rows: [string, ComponentChildren][] = [];
  if (record.operationId) {
    rows.push(["Operation", <code>{record.operationId}</code>]);
  }
  rows.push(["Matched", record.match ?? "undocumented"]);
  if (record.spec) {
    rows.push(["Spec", <code>{record.spec}</code>]);
  }
  if (record.attempts > 1) {
    rows.push(["Attempts", String(record.attempts)]);
  }
  if (record.error) {
    rows.push(["Error", <code>{record.error.type}</code>]);
  }
  const traceId = record.trace?.traceId;
  if (traceId) {
    const href = traceHref(run.value?.meta.traceLink, traceId);
    rows.push([
      "Trace",
      <>
        <code>{traceId}</code>
        {record.trace?.sampled === false && (
          <span class="muted"> not sampled</span>
        )}{" "}
        {href && <TraceLink href={href} />}
      </>,
    ]);
    rows.push(["Span", list(record.trace?.spanIds)]);
  }
  rows.push(
    ["Query parameters", list(record.params?.query)],
    ["Headers sent", list(record.params?.header)]
  );
  const shown = [
    ...(record.revealed?.headers ?? []).map((name) => `header ${name}`),
    ...(record.revealed?.query ?? []).map((name) => `query ${name}`),
    ...(record.revealed?.fields ?? []).map((name) => `body field ${name}`),
  ];
  if (shown.length > 0) {
    rows.push([
      "Shown by rule",
      <span class="muted">
        {shown.map((name, at) => (
          <span key={name}>
            {at > 0 && ", "}
            <code>{name}</code>
          </span>
        ))}
      </span>,
    ]);
  }
  if (record.fields && record.fields.length > 0) {
    rows.push([
      "Response fields",
      <>
        {list(record.fields)}
        {record.fieldsTruncated ? (
          <span class="muted"> and {record.fieldsTruncated} more</span>
        ) : null}
      </>,
    ]);
  }
  return (
    <div>
      <table class="t kvt">
        <tbody>
          {rows.map(([name, value]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Redirects hops={record.redirects} />
      <ServerSpans list={server} title="Server" />
      {transcript && (
        <>
          <div class="h5">Exchange</div>
          <pre class="mono xchg">{textOf(transcript)}</pre>
        </>
      )}
    </div>
  );
}

const dataUri = (attachment: Attachment): string =>
  attachment.base64
    ? `data:${attachment.mediaType};base64,${attachment.body}`
    : `data:${attachment.mediaType};charset=utf-8,${encodeURIComponent(
        attachment.body
      )}`;

function Expander({
  summary,
  mediaType,
  open,
  children,
}: {
  /** What the line says of the attachment; without it, the name of its type. */
  summary?: ComponentChildren;
  mediaType: string;
  open?: boolean | undefined;
  children: ComponentChildren;
}) {
  return (
    <details class="att" open={open}>
      <summary>
        <span class="chev">
          <Icon name="chevron" size={12} />
        </span>
        {summary ?? <span title={mediaType}>{logLabel(mediaType)}</span>}
        {summary !== undefined && (
          <span class="mt" title={mediaType}>
            {logLabel(mediaType)}
          </span>
        )}
      </summary>
      <div class="body">{children}</div>
    </details>
  );
}

export function AttachmentView({
  attachment,
  transcript,
  open,
  broke = false,
}: {
  attachment: Attachment;
  transcript?: Attachment | undefined;
  open?: boolean | undefined;
  /** The step or hook it belongs to went wrong. */
  broke?: boolean;
}) {
  const type = attachment.mediaType;
  const json = type.includes("json") ? parse(attachment) : undefined;
  if (type === HTTP_EXCHANGE_MEDIA_TYPE && json && typeof json === "object") {
    const record = json as HttpRecord;
    const path = record.template ?? pathOfTranscript(transcript);
    const server = run.value ? traceViews(run.value).calls.get(attachment.id) : undefined;
    return (
      <Expander
        mediaType={type}
        open={open || (broke && (server?.errors ?? 0) > 0)}
        summary={
          <>
            <span class="method">{record.method}</span>
            {path && <code>{path}</code>}
            <span class={`code ${statusClass(record.status)}`}>
              {record.status ?? "no response"}
            </span>
            <span class="dur">{Math.round(record.durationMs)} ms</span>
            <ServerSummary list={server} />
          </>
        }
      >
        <HttpExchange record={record} transcript={transcript} server={server} />
        <ExchangeNotes
          id={attachment.id}
          exchange={record as unknown as Readonly<Record<string, unknown>>}
        />
      </Expander>
    );
  }
  let body: ComponentChildren;
  if (json !== undefined && json !== null && typeof json === "object") {
    body = <Json data={maskDeep(json) as object} />;
  } else if (type.startsWith("image/")) {
    body = (
      <img
        class="shot"
        src={dataUri(attachment)}
        alt={attachment.fileName ?? "attached image"}
      />
    );
  } else if (type.startsWith("text/") || type.includes("json")) {
    body = (
      <pre class="mono plain">
        {maskDeep(pretty(textOf(attachment))) as string}
      </pre>
    );
  } else {
    body = (
      <a
        href={dataUri(attachment)}
        download={attachment.fileName ?? "attachment"}
      >
        Download {attachment.fileName ?? logLabel(type)}
      </a>
    );
  }
  return (
    <Expander
      mediaType={type}
      open={open}
      summary={
        attachment.fileName ? <span>{attachment.fileName}</span> : undefined
      }
    >
      {body}
    </Expander>
  );
}

/** The longest single line a log shows beside its name, with nothing to open. */
const INLINE_LIMIT = 100;

const isLogEntry = (attachment: Attachment | undefined): boolean =>
  attachment !== undefined && !attachment.fileName && isLogType(attachment.mediaType);

/**
 * Entries of a log that were written one after another, as one row. A single short line is shown beside the name;
 * anything longer is folded under a count of its lines. Each entry keeps its media type (its level and source) on
 * hover.
 */
function LogRow({ entries, open }: { entries: readonly Attachment[]; open: boolean }) {
  const read = entries.map((entry) => {
    const text = withoutTrailingNewlines(textOf(entry));
    return {
      id: entry.id,
      mediaType: entry.mediaType,
      console: logLabel(entry.mediaType) === "Console",
      text,
      shown: maskDeep(pretty(text)) as string,
    };
  });
  const allConsole = read.every((entry) => entry.console);
  const name = allConsole ? "Console" : "Log";
  const [only] = read;
  if (read.length === 1 && only && !only.text.includes("\n") && only.text.length < INLINE_LIMIT) {
    return (
      <div class="logline">
        <span class="chev" aria-hidden="true" />
        <span>
          {name} <span aria-hidden="true">·</span>{" "}
          <span class="logtext" title={only.mediaType}>
            {maskDeep(only.text) as string}
          </span>
        </span>
      </div>
    );
  }
  const lines = plural(
    read.reduce((total, entry) => total + entry.shown.split("\n").length, 0),
    "line"
  );
  return (
    <details class="att logs" open={open}>
      <summary aria-label={`${name}, ${lines}`}>
        <span class="chev">
          <Icon name="chevron" size={12} />
        </span>
        <span>
          {name} <span aria-hidden="true">·</span> {lines}
        </span>
      </summary>
      <div class="body">
        <ul class="loglines">
          {read.map((entry) => (
            <li key={entry.id}>
              {entry.console && !allConsole && <span class="logsrc">console</span>}
              <pre class="mono plain" title={entry.mediaType}>
                {entry.shown}
              </pre>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

/** Whether an attachment is the text of the HTTP exchange that the record just before it describes. */
const isTranscriptOf = (
  record: Attachment,
  next: Attachment | undefined
): boolean => {
  if (
    record.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE ||
    next?.mediaType !== "text/plain" ||
    !next.fileName
  ) {
    return false;
  }
  const method = (parse(record) as { method?: string } | undefined)?.method;
  return method !== undefined && next.fileName.startsWith(`${method} `);
};

/** The record of an assertion, when the attachment is one a row can be made of. */
const assertionOf = (attachment: Attachment | undefined): AssertionRow | undefined => {
  if (attachment?.mediaType !== ASSERTION_MEDIA_TYPE) {
    return undefined;
  }
  const record = parse(attachment) as Partial<AssertionRow> | undefined;
  return typeof record?.matcher === "string" && typeof record.passed === "boolean"
    ? (record as AssertionRow)
    : undefined;
};

/**
 * A step's or hook's evidence: a row for each assertion, directly under their count, then one quiet line for each other
 * attachment, in the order it was made, where log entries that follow one another share a line. The assertion rows and
 * the logs are closed unless the step or hook went wrong. An exchange's text is shown inside its record.
 */
export function Attachments({
  ids,
  attachments,
  broke = false,
  said,
}: {
  ids: readonly string[];
  attachments: Record<string, Attachment>;
  broke?: boolean;
  /** The error the step or hook already shows, which a row does not say again. */
  said?: string | undefined;
}) {
  const [open, setOpen] = useState(broke);
  useEffect(() => setOpen(broke), [broke]);
  const items = ids
    .map((id) => attachments[id])
    .filter((attachment): attachment is Attachment => attachment !== undefined);
  const assertions: { id: string; row: AssertionRow }[] = [];
  const shown: ComponentChildren[] = [];
  // Assertions are listed above, so one made between two log entries does not part them.
  let run: Attachment[] = [];
  const endRun = (): void => {
    const [first] = run;
    if (first) {
      shown.push(<LogRow key={first.id} entries={run} open={broke} />);
      run = [];
    }
  };
  for (let at = 0; at < items.length; at += 1) {
    const attachment = items[at] as Attachment;
    const next = items[at + 1];
    const row = assertionOf(attachment);
    if (row) {
      assertions.push({ id: attachment.id, row });
      continue;
    }
    if (isLogEntry(attachment)) {
      run.push(attachment);
      continue;
    }
    endRun();
    if (isTranscriptOf(attachment, next)) {
      shown.push(
        <AttachmentView
          key={attachment.id}
          attachment={attachment}
          transcript={next}
          broke={broke}
        />
      );
      at += 1;
    } else {
      shown.push(
        <AttachmentView key={attachment.id} attachment={attachment} broke={broke} />
      );
    }
  }
  endRun();
  return (
    <>
      {assertions.length > 0 && (
        <>
          <AssertionCount
            rows={assertions.map(({ row }) => row)}
            open={open}
            toggle={() => setOpen(!open)}
          />
          {open && (
            <ul class="asserts" aria-label="Assertions">
              {assertions.map(({ id, row }) => (
                <AssertionLine key={id} row={row} said={said} />
              ))}
            </ul>
          )}
        </>
      )}
      {shown}
    </>
  );
}

/** The assertion records among a step's or hook's attachments, in the order they were made. */
export function assertionRows(
  ids: readonly string[],
  attachments: Record<string, Attachment>
): AssertionRow[] {
  return ids.flatMap((id) => assertionOf(attachments[id]) ?? []);
}
