import { StringDecoder } from "node:string_decoder";

/** What a worker's standard output and standard error are to the redaction: a stream that is written to. */
export interface OutputStream {
  write(chunk: string | Uint8Array, ...rest: unknown[]): boolean;
}

export interface RedactedOutput {
  /** Writes a line that is still held, masked. A worker flushes when it ends, so its last words are not lost. */
  flush(): void;
  /** Flushes and gives the stream back its own `write`. */
  restore(): void;
}

/**
 * Makes a stream write only masked text (D-147 item 7): a worker registers its own secrets, so what it writes is masked in the
 * process that knows them, before the text leaves it. The stream is read a line at a time, as the main process reads it: a line
 * that is not finished is held until its end (or `flush`), so a secret written in two pieces is masked whole, and a character
 * whose bytes arrive in two chunks is one character. A write's encoding and callback are kept.
 */
export function redactWrites(stream: OutputStream, redact: (text: string) => string): RedactedOutput {
  const original = stream.write;
  const decoder = new StringDecoder("utf8");
  let held = "";

  const emit = (text: string, rest: readonly unknown[]): boolean => {
    const callback = rest.find((entry) => typeof entry === "function") as (() => void) | undefined;
    if (text.length === 0) {
      // Nothing left the process, so there is nothing to wait for: the write is done.
      if (callback) {
        queueMicrotask(callback);
      }
      return true;
    }
    return original.call(stream, redact(text), ...(callback ? [callback] : []));
  };

  stream.write = function write(chunk: string | Uint8Array, ...rest: unknown[]): boolean {
    const encoding = typeof rest[0] === "string" ? (rest[0] as BufferEncoding) : undefined;
    const text =
      typeof chunk === "string"
        ? encoding !== undefined && encoding !== "utf8" && encoding !== "utf-8"
          ? Buffer.from(chunk, encoding).toString("utf8")
          : chunk
        : decoder.write(Buffer.from(chunk));
    held += text;
    const end = held.lastIndexOf("\n");
    if (end === -1) {
      return emit("", rest);
    }
    const lines = held.slice(0, end + 1);
    held = held.slice(end + 1);
    return emit(lines, rest);
  };

  const flush = (): void => {
    held += decoder.end();
    if (held.length > 0) {
      const rest = held;
      held = "";
      original.call(stream, redact(rest));
    }
  };

  return {
    flush,
    restore() {
      flush();
      stream.write = original;
    },
  };
}
