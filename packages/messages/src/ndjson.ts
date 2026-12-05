import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import type { Envelope } from "@cucumber/messages";

/** One envelope as one line of NDJSON, newline included. */
export function serializeEnvelope(envelope: Envelope): string {
  return `${JSON.stringify(envelope)}\n`;
}

/** Anything that takes envelopes in order. */
export interface EnvelopeSink {
  /** The file the sink writes, when it writes one; named in warnings. */
  readonly path?: string;
  write(envelopes: readonly Envelope[]): void;
  close(): void;
}

/**
 * Writes envelopes to a file as NDJSON, one `writeSync` per batch, so the file is complete up to
 * the last scenario even if the process is killed. Creates the folder when needed and replaces an
 * existing file.
 */
export class NdjsonFileSink implements EnvelopeSink {
  private fd: number | undefined;

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.fd = openSync(path, "w");
  }

  write(envelopes: readonly Envelope[]): void {
    if (this.fd === undefined || envelopes.length === 0) {
      return;
    }
    writeSync(this.fd, envelopes.map(serializeEnvelope).join(""));
  }

  close(): void {
    if (this.fd !== undefined) {
      closeSync(this.fd);
      this.fd = undefined;
    }
  }
}

/** Keeps envelopes in memory. For tests and for tools that read the stream themselves. */
export class MemorySink implements EnvelopeSink {
  readonly envelopes: Envelope[] = [];

  write(envelopes: readonly Envelope[]): void {
    this.envelopes.push(...envelopes);
  }

  close(): void {
    // Nothing to release.
  }
}

/** Parses NDJSON text back into envelopes, skipping blank lines. */
export function parseNdjson(text: string): Envelope[] {
  return text
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Envelope);
}
