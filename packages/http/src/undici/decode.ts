/**
 * Decodes a response body by its `Content-Encoding`, as `fetch` does: `request()` hands over the bytes as they were
 * sent.
 */
import { Duplex, pipeline, type Readable, type Transform } from "node:stream";
import * as zlib from "node:zlib";

/** As fetch and curl: what arrived of a body that was cut short is read, not refused. */
const INFLATE: zlib.ZlibOptions = { flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH };
const BROTLI: zlib.BrotliOptions = {
  flush: zlib.constants.BROTLI_OPERATION_FLUSH,
  finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH,
};

/** As fetch: a response naming more codings than this fails the request. */
const MAX_CODINGS = 5;

// The fetch of Node 24 (undici 7) decodes zstd and that of Node 22 (undici 6) passes it on: do as this Node's does.
const createZstdDecompress = Number.parseInt(process.versions["undici"] ?? "", 10) >= 7
  ? (zlib as unknown as { createZstdDecompress?: () => Transform }).createZstdDecompress
  : undefined;

/**
 * `deflate` is sent both with and without its zlib header, so the first byte says which inflater to use. The inflater
 * is paused while the reader is behind and resumed when it reads, so a highly compressed body is not inflated whole
 * into memory; destroying this destroys the inflater, so a cancelled read lets the response go, as the other decoders
 * do.
 */
class Inflate extends Duplex {
  private inflater?: Transform;

  override _write(chunk: Buffer, _encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    if (chunk.length === 0) return callback();
    const inflater = (this.inflater ??= this.start(chunk));
    if (inflater.write(chunk)) callback();
    else inflater.once("drain", () => callback());
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (this.inflater === undefined) {
      this.push(null);
      return callback();
    }
    this.inflater.end(callback);
  }

  override _read(): void {
    this.inflater?.resume();
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.inflater?.destroy();
    callback(error);
  }

  private start(first: Buffer): Transform {
    const inflater = ((first[0] ?? 0) & 0x0f) === 0x08 ? zlib.createInflate(INFLATE) : zlib.createInflateRaw(INFLATE);
    inflater.on("data", (data: Buffer) => {
      if (!this.push(data)) inflater.pause();
    });
    inflater.on("end", () => this.push(null));
    inflater.on("error", (error) => this.destroy(error));
    return inflater;
  }
}

const decoderFor = (coding: string): Duplex | undefined => {
  if (coding === "gzip" || coding === "x-gzip") return zlib.createGunzip(INFLATE);
  if (coding === "deflate") return new Inflate();
  if (coding === "br") return zlib.createBrotliDecompress(BROTLI);
  if (coding === "zstd") return createZstdDecompress?.();
  return undefined;
};

/**
 * The codings to undo, last applied first. Empty when there is none, or when any of them is not known: fetch then
 * passes the body on as it was sent. Throws for more codings than fetch accepts.
 */
export function codingsOf(header: string | string[] | undefined): readonly string[] {
  if (header === undefined || header.length === 0) return [];
  const codings = String(Array.isArray(header) ? header.join(",") : header)
    .toLowerCase()
    .split(",")
    .map((coding) => coding.trim())
    .reverse();
  if (codings.length > MAX_CODINGS) {
    throw new Error(`too many content-encodings in response: ${codings.length}, maximum allowed is ${MAX_CODINGS}`);
  }
  const known = codings.every(
    (coding) => ["gzip", "x-gzip", "deflate", "br"].includes(coding) || (coding === "zstd" && createZstdDecompress !== undefined)
  );
  return known ? codings : [];
}

/** The body with its codings undone. Destroying what this returns destroys the body, which frees its connection. */
export function decoded(body: Readable, codings: readonly string[]): Readable {
  return codings.reduce<Readable>((source, coding) => {
    const decoder = decoderFor(coding);
    // The callback has nothing to do: a failure reaches whoever reads the stream that is returned.
    return decoder ? pipeline(source, decoder, () => undefined) : source;
  }, body);
}
