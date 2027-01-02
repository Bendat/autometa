// What the stream says of an HTTP call, read the same way by every view that shows one.
import { parseRedacted, redactLabel } from "../model/redact.js";
import type { Attachment } from "../model/types.js";
import { HTTP_EXCHANGE_MEDIA_TYPE } from "./media-types.js";
import { textOf, type RedirectHop } from "./text.js";

/** What `@autometa/http` writes for each call (`HttpExchangeRecord`): names and shapes, never values. */
export interface HttpRecord {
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

/** An attachment's JSON, masked: every view reads an exchange's method and path through this. */
export const parse = (attachment: Attachment): unknown => {
  try {
    return parseRedacted(textOf(attachment));
  } catch {
    return undefined;
  }
};

/** The path in the exchange's own text, when the stream carries one: its file name is `<METHOD> <url> <status>`. */
export const pathOfTranscript = (transcript: Attachment | undefined): string | undefined => {
  const name = transcript?.fileName;
  return name === undefined ? undefined : redactLabel(name.replace(/^\S+\s+/, "").replace(/\s+\d{3}$/, ""));
};

/** Whether an attachment is the text of the HTTP exchange that the record just before it describes. */
export const isTranscriptOf = (record: Attachment, next: Attachment | undefined): boolean => {
  if (record.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE || next?.mediaType !== "text/plain" || !next.fileName) {
    return false;
  }
  const method = (parse(record) as { method?: string } | undefined)?.method;
  return method !== undefined && next.fileName.startsWith(`${method} `);
};

/** What a call asked, as it is shown and compared: masked, and with no path when the stream says none. */
export interface Request {
  readonly method: string;
  readonly path: string | undefined;
}

/** A call an exchange attachment records, or undefined for any other attachment. `next` may be its transcript. */
export function callOf(
  attachment: Attachment,
  next: Attachment | undefined
): (Request & { readonly record: HttpRecord }) | undefined {
  if (attachment.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE) return undefined;
  const record = parse(attachment) as Partial<HttpRecord> | undefined;
  if (typeof record?.method !== "string" || typeof record.durationMs !== "number") return undefined;
  return {
    record: record as HttpRecord,
    method: record.method,
    path: record.template ?? pathOfTranscript(next && isTranscriptOf(attachment, next) ? next : undefined),
  };
}

/** An error status, or no response: what a folded run counts, so that it can be found among the others. */
export const isWrong = (status: number | undefined): boolean => status === undefined || status >= 400;

/** Fewer calls in a row than this stay a line each. */
const FOLD_FROM = 3;

export type Folded<T> =
  | { readonly one: T }
  | { readonly method: string; readonly path: string; readonly many: readonly T[] };

/**
 * Folds each run of items that made the same call, by method and path. Only neighbours: paths that take turns stay
 * apart, in their order, and an item that made no call parts those on either side of it.
 */
export function foldRepeats<T>(items: readonly T[], requestOf: (item: T) => Request | undefined): Folded<T>[] {
  const runs: { request: Request | undefined; items: T[] }[] = [];
  for (const item of items) {
    const request = requestOf(item);
    const run = runs[runs.length - 1];
    const last = run?.request;
    // A call whose path the stream does not say cannot be told to be the same as another.
    if (run && request?.path !== undefined && last?.path === request.path && last.method === request.method) {
      run.items.push(item);
    } else runs.push({ request, items: [item] });
  }
  return runs.flatMap(({ request, items: many }): Folded<T>[] =>
    many.length >= FOLD_FROM && request?.path !== undefined
      ? [{ method: request.method, path: request.path, many }]
      : many.map((one) => ({ one }))
  );
}
