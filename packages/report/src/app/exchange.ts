// What the stream says of an HTTP call, read the same way by every view that shows one.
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

export const parse = (attachment: Attachment): unknown => {
  try {
    return JSON.parse(textOf(attachment));
  } catch {
    return undefined;
  }
};

/** The path in the exchange's own text, when the stream carries one: its file name is `<METHOD> <url> <status>`. */
export const pathOfTranscript = (transcript: Attachment | undefined): string | undefined =>
  transcript?.fileName?.replace(/^\S+\s+/, "").replace(/\s+\d{3}$/, "");

/** Whether an attachment is the text of the HTTP exchange that the record just before it describes. */
export const isTranscriptOf = (record: Attachment, next: Attachment | undefined): boolean => {
  if (record.mediaType !== HTTP_EXCHANGE_MEDIA_TYPE || next?.mediaType !== "text/plain" || !next.fileName) {
    return false;
  }
  const method = (parse(record) as { method?: string } | undefined)?.method;
  return method !== undefined && next.fileName.startsWith(`${method} `);
};
