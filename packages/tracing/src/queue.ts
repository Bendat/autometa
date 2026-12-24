/**
 * Sends spans in the background, in batches. Delivery never fails a run: what cannot be sent is counted and said in one
 * warning, and a flush ends at its deadline whatever the backend does.
 */
import { encodeTraces, type Span, type SpanAttributes } from "./otlp";

/** Where spans go. */
export interface ExportTarget {
  /** The URL spans are posted to. */
  readonly endpoint: string;
  readonly headers: Readonly<Record<string, string>>;
}

export interface SpanQueueOptions {
  readonly target: ExportTarget;
  readonly resource: SpanAttributes;
  /** How a batch is posted. Default: the `fetch` there is when the queue is made, so a later mock does not take it. */
  readonly send?: (url: string, init: RequestInit) => Promise<Response>;
  readonly warn?: (message: string) => void;
  /** Spans in one post. Default: 256. */
  readonly batch?: number;
  /** Spans waiting or being sent, past which the newest are dropped. Default: 2048. */
  readonly limit?: number;
  /** How long a batch that is not full waits for more. Default: 500 ms. */
  readonly delayMs?: number;
  /**
   * How long a flush waits for the backend. Default: 4000 ms, under the 5 seconds a host gives the hook that reports a
   * feature's end.
   */
  readonly flushMs?: number;
}

/** The code of the warning for spans that could not be sent. */
export const EXPORT_FAILED_CODE = "AM4601";

/** The endpoint as a warning names it: no credentials, no query. */
const shown = (endpoint: string): string => {
  try {
    const url = new URL(endpoint);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "the endpoint configured";
  }
};

const reasonOf = (error: unknown): string => {
  const cause = (error as { cause?: { code?: unknown } } | undefined)?.cause;
  if (typeof cause?.code === "string") {
    return cause.code;
  }
  return error instanceof Error ? error.name : "unknown error";
};

const emit = (message: string): void => {
  process.emitWarning(message, { type: "AutometaTracingWarning", code: EXPORT_FAILED_CODE });
};

export class SpanQueue {
  private readonly target: ExportTarget;
  private readonly resource: SpanAttributes;
  private readonly send: (url: string, init: RequestInit) => Promise<Response>;
  private readonly warn: (message: string) => void;
  private readonly batch: number;
  private readonly limit: number;
  private readonly delayMs: number;
  private readonly flushMs: number;

  private pending: Span[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly inFlight = new Map<Promise<void>, AbortController>();
  private sending = 0;
  private lost = 0;
  private reason: string | undefined;
  private warned = false;

  constructor(options: SpanQueueOptions) {
    this.target = options.target;
    this.resource = options.resource;
    const fetched = globalThis.fetch;
    this.send = options.send ?? ((url, init) => fetched(url, init));
    this.warn = options.warn ?? emit;
    this.batch = options.batch ?? 256;
    this.limit = options.limit ?? 2048;
    this.delayMs = options.delayMs ?? 500;
    this.flushMs = options.flushMs ?? 4000;
  }

  add(span: Span): void {
    if (this.pending.length + this.sending >= this.limit) {
      this.lost++;
      this.reason = "the queue was full";
      return;
    }
    this.pending.push(span);
    if (this.pending.length >= this.batch) {
      this.drain();
    } else {
      this.timer ??= setTimeout(() => this.drain(), this.delayMs);
    }
  }

  /** Sends what is waiting and waits for every post, up to the deadline; a post still open then is given up. */
  async flush(): Promise<void> {
    this.drain();
    const posts = [...this.inFlight];
    if (posts.length > 0) {
      const deadline = setTimeout(() => {
        for (const [, controller] of posts) {
          controller.abort();
        }
      }, this.flushMs);
      await Promise.allSettled(posts.map(([post]) => post));
      clearTimeout(deadline);
    }
    this.report();
  }

  private drain(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    while (this.pending.length > 0) {
      this.post(this.pending.splice(0, this.batch));
    }
  }

  private post(spans: readonly Span[]): void {
    const controller = new AbortController();
    this.sending += spans.length;
    const post: Promise<void> = this.deliver(spans, controller.signal).then(() => {
      this.sending -= spans.length;
      this.inFlight.delete(post);
    });
    this.inFlight.set(post, controller);
  }

  /** One post. It never rejects: what did not arrive is counted. */
  private async deliver(spans: readonly Span[], signal: AbortSignal): Promise<void> {
    try {
      const response = await this.send(this.target.endpoint, {
        method: "POST",
        headers: { ...this.target.headers, "content-type": "application/json" },
        body: encodeTraces(spans, this.resource),
        signal,
      });
      // Read, so the connection can be used again.
      await response.arrayBuffer().catch(() => undefined);
      if (!response.ok) {
        this.lost += spans.length;
        this.reason = `HTTP ${response.status}`;
      }
    } catch (error) {
      this.lost += spans.length;
      this.reason = signal.aborted ? "no answer in time" : reasonOf(error);
    }
  }

  /** One warning for the life of the queue, with what had been lost by then. No header is ever in it. */
  private report(): void {
    if (this.warned || this.lost === 0) {
      return;
    }
    this.warned = true;
    this.warn(
      `${EXPORT_FAILED_CODE}: ${this.lost} span${this.lost === 1 ? "" : "s"} could not be sent to ${shown(this.target.endpoint)}: ` +
        `${this.reason ?? "unknown error"}. The run's result is not affected.`
    );
  }
}
