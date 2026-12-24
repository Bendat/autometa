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

import { hopTarget, redirectCount, textOf, type RedirectHop } from "../text.js";

import {
  HTTP_EXCHANGE_MEDIA_TYPE,
  ASSERTION_MEDIA_TYPE,
} from "../media-types.js";
import { isSecret } from "../../model/redact.js";
import type { Attachment } from "../../model/types.js";
import { theme } from "../state.js";
import type { AssertionRow } from "../assertions.js";
import { AssertionCount, AssertionLine } from "./Assertions.js";
import { Icon } from "./icons.js";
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
  const text = (value: unknown): string =>
    typeof value === "string"
      ? value
      : JSON.stringify(value, null, 2) ?? String(value);
  const structured = typeof expected === "object" || typeof actual === "object";
  const parts = structured ? diffLines(text(expected), text(actual)) : [];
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
            <div class="d">{`- ${text(expected)}`}</div>
            <div class="a">{`+ ${text(actual)}`}</div>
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
}

export const statusClass = (status: number | undefined): string =>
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
}: {
  record: HttpRecord;
  transcript?: Attachment | undefined;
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

/** A quiet line that opens: an attachment's, or a load's figures for one operation. */
export function Expander({
  summary,
  mediaType,
  open,
  children,
}: {
  summary: ComponentChildren;
  mediaType?: string | undefined;
  open?: boolean | undefined;
  children: ComponentChildren;
}) {
  return (
    <details class="att" open={open}>
      <summary>
        <span class="chev">
          <Icon name="chevron" size={12} />
        </span>
        {summary}
        {mediaType !== undefined && (
          <span class="mt">
            {mediaType.replace("application/vnd.autometa.", "autometa/")}
          </span>
        )}
      </summary>
      <div class="body">{children}</div>
    </details>
  );
}

const LOG_MEDIA_TYPE = "text/x.cucumber.log+plain";

/**
 * What a log entry is called, from its media type (D-134): "Log", or "Console" for what a step wrote to the console,
 * and its level when it is not the ordinary one. `undefined` for anything that is not a log entry. The one place a log
 * is titled: a scenario's view and a load's example both draw their attachments here.
 */
export function logLabel(mediaType: string): string | undefined {
  const [type, ...parameters] = mediaType.split(";").map((part) => part.trim());
  if (type !== LOG_MEDIA_TYPE) return undefined;
  const value = (name: string): string | undefined =>
    parameters.find((parameter) => parameter.startsWith(`${name}=`))?.slice(name.length + 1);
  const word = value("source") === "console" ? "Console" : "Log";
  const level = value("level");
  return level === undefined || level === "info" ? word : `${word} · ${level}`;
}

export function AttachmentView({
  attachment,
  transcript,
  open,
}: {
  attachment: Attachment;
  transcript?: Attachment | undefined;
  open?: boolean | undefined;
}) {
  const type = attachment.mediaType;
  const json = type.includes("json") ? parse(attachment) : undefined;
  if (type === HTTP_EXCHANGE_MEDIA_TYPE && json && typeof json === "object") {
    const record = json as HttpRecord;
    const path = record.template ?? pathOfTranscript(transcript);
    return (
      <Expander
        mediaType={type}
        open={open}
        summary={
          <>
            <span class="method">{record.method}</span>
            {path && <code>{path}</code>}
            <span class={`code ${statusClass(record.status)}`}>
              {record.status ?? "no response"}
            </span>
            <span class="dur">{Math.round(record.durationMs)} ms</span>
          </>
        }
      >
        <HttpExchange record={record} transcript={transcript} />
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
        Download {attachment.fileName ?? type}
      </a>
    );
  }
  // A log entry says what it is in a word; its media type is a detail, for a hover.
  const log = logLabel(type);
  return (
    <Expander
      mediaType={log === undefined ? type : undefined}
      open={open}
      summary={log === undefined ? <span>{attachment.fileName ?? type}</span> : <span title={type}>{log}</span>}
    >
      {body}
    </Expander>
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
 * A step's or hook's evidence in the order it was made: one quiet line for each attachment, and a row for each assertion.
 * The rows are behind their count, closed unless the step or hook went wrong. An exchange's text is shown inside its
 * record.
 */
export function Attachments({
  ids,
  attachments,
  broke = false,
}: {
  ids: readonly string[];
  attachments: Record<string, Attachment>;
  broke?: boolean;
}) {
  const [open, setOpen] = useState(broke);
  useEffect(() => setOpen(broke), [broke]);
  const items = ids
    .map((id) => attachments[id])
    .filter((attachment): attachment is Attachment => attachment !== undefined);
  const assertions: AssertionRow[] = [];
  const shown: ComponentChildren[] = [];
  let rows: ComponentChildren[] = [];
  const endRows = (): void => {
    if (rows.length > 0) {
      shown.push(
        <ul class="asserts" key={`rows-${shown.length}`} aria-label="Assertions">
          {rows}
        </ul>
      );
      rows = [];
    }
  };
  for (let at = 0; at < items.length; at += 1) {
    const attachment = items[at] as Attachment;
    const next = items[at + 1];
    const assertion = assertionOf(attachment);
    if (assertion) {
      assertions.push(assertion);
      if (open) {
        rows.push(<AssertionLine key={attachment.id} row={assertion} />);
      }
      continue;
    }
    endRows();
    if (isTranscriptOf(attachment, next)) {
      shown.push(
        <AttachmentView
          key={attachment.id}
          attachment={attachment}
          transcript={next}
        />
      );
      at += 1;
    } else {
      shown.push(
        <AttachmentView key={attachment.id} attachment={attachment} />
      );
    }
  }
  endRows();
  return (
    <>
      {assertions.length > 0 && (
        <AssertionCount rows={assertions} open={open} toggle={() => setOpen(!open)} />
      )}
      {shown}
    </>
  );
}

/** The expected and actual of the first failed assertion record among a step's attachments, if a writer sent one. */
export function failedAssertion(
  ids: readonly string[],
  attachments: Record<string, Attachment>
): { expected: unknown; actual: unknown } | undefined {
  for (const id of ids) {
    const failure = assertionOf(attachments[id]);
    if (failure && !failure.passed && failure.failure && "expected" in failure.failure && "actual" in failure.failure) {
      return { expected: failure.failure.expected, actual: failure.failure.actual };
    }
  }
  return undefined;
}
