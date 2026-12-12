import type { AttachOptions } from "./types";

/**
 * The media types a name's extension gives, for a text or bytes attachment with no `mediaType` of its own. An extension
 * not listed here gives nothing, and the data decides (see {@link mediaTypeOf}).
 */
const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".html": "text/html",
  ".xml": "application/xml",
  ".csv": "text/csv",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".zip": "application/zip",
};

/** The extension of the last segment of `name`, lower-cased with its dot, or `undefined` when there is none. */
function extensionOf(name: string): string | undefined {
  const match = /\.([^./\\]+)$/.exec(name);
  return match ? `.${match[1]?.toLowerCase()}` : undefined;
}

/**
 * The media type an attachment is stored as. Precedence, first match wins:
 *
 * 1. `options.mediaType`, when given;
 * 2. for text or bytes, the media type the name's extension gives (`shot.png` is `image/png`);
 * 3. otherwise the data decides: text is `text/plain`, bytes are `application/octet-stream`;
 * 4. anything else (an object, a number, `null`) is JSON, whatever the name says.
 */
export function mediaTypeOf(name: string, data: unknown, options: AttachOptions = {}): string {
  if (options.mediaType !== undefined) {
    return options.mediaType;
  }
  if (typeof data !== "string" && !(data instanceof Uint8Array)) {
    return "application/json";
  }
  const extension = extensionOf(name);
  const fromName = extension === undefined ? undefined : MEDIA_TYPE_BY_EXTENSION[extension];
  if (fromName !== undefined) {
    return fromName;
  }
  return typeof data === "string" ? "text/plain" : "application/octet-stream";
}
