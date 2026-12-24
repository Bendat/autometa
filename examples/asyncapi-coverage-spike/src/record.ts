/*
 * THROWAWAY spike. The message record, and how it gets into the Messages stream with nothing extra in the suite:
 *
 * - a message the suite **sends** is recorded by the adapter's send, on the step that sent it (the HTTP ledger's way);
 * - a message the suite **receives** arrives on the consumer library's own callback, outside any step's async context.
 *   It waits in an inbox, and is recorded when a step takes it, on that step. A delivery no step takes is counted,
 *   never recorded as coverage.
 *
 * The seam is the executor's attach API in shared state (D-114), read the way `@autometa/http/src/ledger/context.ts`
 * reads it, so nothing here imports the runner and a standalone use records nothing.
 */
import { sharedState } from "@autometa/errors";

import { AsyncApiMatcher, readRuntimeExpression, type MatchOptions, type MessageEvent, type MessageMatch } from "./match";
import type { AsyncApiModel } from "./model";

export const MESSAGE_MEDIA_TYPE = "application/vnd.autometa.message+json";

/** `application/vnd.autometa.message+json`, version 1 (proposed). Names and verdicts only: no payload, no header value. */
export interface MessageRecord extends Omit<MessageMatch, "addressless"> {
  readonly version: 1;
  readonly direction: MessageEvent["direction"];
  readonly protocol: string;
  /** The spec the adapter was given, and its hash, as the HTTP record has them. */
  readonly spec?: string;
  readonly specHash?: string;
  /** Only for `undeclared-channel`: the destination, through the run's mask, so the finding can say where it went. */
  readonly destination?: string;
  readonly addressless?: readonly string[];
  /** Header and attribute names, sorted. Never values. */
  readonly headers: readonly string[];
  readonly step?: { readonly id: string; readonly keyword: string; readonly text: string };
  /** For a received message: how long the step waited for it. */
  readonly waitedMs?: number;
}

interface AttachContext {
  readonly pickle?: { readonly id: string };
  readonly attempt?: object;
  readonly step?: { readonly id: string; readonly keyword: string; readonly text: string };
}

interface AttachApi {
  tryGetAttachmentContext(): AttachContext | undefined;
  attach(data: string, mediaType: string, options?: { name?: string }): Promise<void>;
}

const attachApi = sharedState<AttachApi>("@autometa/executor/attach-api", 1, "@autometa/examples-asyncapi-coverage-spike");

const current = (): AttachContext | undefined => {
  const context = attachApi.read()?.tryGetAttachmentContext();
  return context?.pickle ? context : undefined;
};

export interface RecorderOptions extends MatchOptions {
  /** The spec's configured name. */
  readonly name: string;
  /** The run's mask for text (secrets, mask rules). Identity in the spike. */
  readonly mask?: (text: string) => string;
}

/**
 * One spec's recorder, shared by every adapter the suite uses for it. In a build this sits behind config
 * (`asyncapi.specs`), as `openapi.specs` sits behind the HTTP client.
 */
export class MessageRecorder {
  private readonly matcher: AsyncApiMatcher;
  /** Correlation values the scenario sent, per attempt, and the operation each was sent to: for crediting replies. */
  private readonly sentCorrelations = new WeakMap<object, Map<string, string>>();

  constructor(
    private readonly model: AsyncApiModel,
    private readonly options: RecorderOptions
  ) {
    this.matcher = new AsyncApiMatcher(model, options);
  }

  /** Matches and records a message on the running step. Outside a step it does nothing, and returns the match. */
  async recordSent(event: Omit<MessageEvent, "direction">): Promise<MessageMatch> {
    const full: MessageEvent = { ...event, direction: "sent" };
    const match = this.matcher.match(full);
    const context = current();
    if (context) {
      this.rememberCorrelation(context, full, match);
      await this.attach(context, full, match);
    }
    return match;
  }

  /** A new inbox for one consumer (a subscription, a test queue): what the library's callback hands over goes in. */
  inbox(): Inbox {
    return new Inbox(this);
  }

  /** @internal Records a received message on the step that took it. */
  async recordTaken(event: MessageEvent, waitedMs: number): Promise<MessageMatch> {
    const context = current();
    const inReplyTo = context ? this.correlatedOperation(context, event) : undefined;
    const match = this.matcher.match(inReplyTo !== undefined ? { ...event, inReplyTo } : event);
    if (context) await this.attach(context, event, match, waitedMs);
    return match;
  }

  private key(context: AttachContext): object {
    return context.attempt ?? context.pickle!;
  }

  private rememberCorrelation(context: AttachContext, event: MessageEvent, match: MessageMatch): void {
    const message = this.model.channels.find((c) => c.id === match.channelId)?.messages.find((m) => m.id === match.messageId);
    if (!message?.correlationId || !match.operationIds?.length) return;
    const value = readRuntimeExpression(message.correlationId, event);
    if (value === undefined) return;
    const key = this.key(context);
    const seen = this.sentCorrelations.get(key) ?? new Map<string, string>();
    seen.set(String(value), match.operationIds[0]!);
    this.sentCorrelations.set(key, seen);
  }

  private correlatedOperation(context: AttachContext, event: MessageEvent): string | undefined {
    const seen = this.sentCorrelations.get(this.key(context));
    if (!seen) return undefined;
    // The spike reads the two places a correlation id is usually declared; a build reads the candidate messages' own.
    for (const expression of ["$message.header#/correlationId", "$message.payload#/correlationId"]) {
      const value = readRuntimeExpression(expression, event);
      if (value !== undefined && seen.has(String(value))) return seen.get(String(value));
    }
    return undefined;
  }

  private async attach(context: AttachContext, event: MessageEvent, match: MessageMatch, waitedMs?: number): Promise<void> {
    const mask = this.options.mask ?? ((text: string) => text);
    const { addressless, ...rest } = match;
    const record: MessageRecord = {
      version: 1,
      direction: event.direction,
      protocol: event.protocol,
      spec: this.options.name,
      specHash: this.model.hash,
      ...rest,
      ...(match.match === "undeclared-channel"
        ? { destination: mask(event.amqp ? `${event.amqp.exchange ?? ""}/${event.amqp.routingKey ?? event.amqp.queue ?? ""}` : event.destination ?? "") }
        : {}),
      ...(addressless !== undefined ? { addressless } : {}),
      headers: Object.keys(event.headers ?? {}).sort(),
      ...(context.step ? { step: { id: context.step.id, keyword: context.step.keyword.trim(), text: context.step.text } } : {}),
      ...(waitedMs !== undefined ? { waitedMs } : {}),
    };
    await attachApi.read()?.attach(JSON.stringify(record), MESSAGE_MEDIA_TYPE);
  }
}

interface Waiter {
  readonly accepts: (event: MessageEvent) => boolean;
  readonly resolve: (event: MessageEvent) => void;
}

/**
 * Where a consumer library's callback puts what it receives. `deliver` may run on any async context (a socket's
 * callback, a timer): it only queues. `take` runs in a step, waits for a delivery that fits, and records it there.
 */
export class Inbox {
  private readonly queued: { event: MessageEvent; at: number }[] = [];
  private readonly waiters: Waiter[] = [];
  private delivered = 0;

  constructor(private readonly recorder: MessageRecorder) {}

  /** The library's callback: never attaches, never throws. */
  deliver(event: Omit<MessageEvent, "direction">): void {
    const full: MessageEvent = { ...event, direction: "received" };
    this.delivered += 1;
    const waiter = this.waiters.findIndex((w) => w.accepts(full));
    if (waiter >= 0) {
      const [found] = this.waiters.splice(waiter, 1);
      found!.resolve(full);
      return;
    }
    this.queued.push({ event: full, at: Date.now() });
  }

  /** Waits up to `within` ms for a delivery that fits, records it on the calling step, and returns it with its match. */
  async take(
    accepts: (event: MessageEvent) => boolean = () => true,
    { within = 1000 }: { within?: number } = {}
  ): Promise<{ event: MessageEvent; match: MessageMatch }> {
    const started = Date.now();
    const index = this.queued.findIndex((entry) => accepts(entry.event));
    let event: MessageEvent;
    if (index >= 0) {
      event = this.queued.splice(index, 1)[0]!.event;
    } else {
      event = await new Promise<MessageEvent>((resolve, reject) => {
        const waiter: Waiter = { accepts, resolve: (e) => { clearTimeout(timer); resolve(e); } };
        const timer = setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          reject(new Error(`spike: no message arrived within ${within} ms`));
        }, within);
        this.waiters.push(waiter);
      });
    }
    const match = await this.recorder.recordTaken(event, Date.now() - started);
    return { event, match };
  }

  /** At the consumer's close: what arrived, and what no step took. A build puts this on the scenario, not in coverage. */
  close(): { readonly delivered: number; readonly unread: number } {
    const unread = this.queued.length;
    this.queued.length = 0;
    return { delivered: this.delivered, unread };
  }
}
