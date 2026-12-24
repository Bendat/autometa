/**
 * Export (the config's `tracing.export`): spans made while the run goes on, from the executor's events and from the
 * requests a client reports, one trace per attempt of a scenario. A scenario is the root, its steps and hooks are its
 * children, and a request is a child of the step or hook that made it.
 */
import { sharedState } from "@autometa/errors";
import {
  getEventDispatcher,
  type EventDispatcher,
  type HookEvent,
  type ScenarioCompletedEvent,
  type ScenarioStartedEvent,
  type StepCompletedEvent,
  type StepStartedEvent,
} from "@autometa/events";

import { traceFor } from "./attempt";
import { maskText, MESSAGE_LIMIT } from "./mask";
import { SpanKind, type Span, type SpanAttributes } from "./otlp";
import { SpanQueue, type ExportTarget } from "./queue";
import { isAutometaContext } from "./request";
import { newSpanId, type TraceContext } from "./w3c";

/** What the spans of a run are exported with. */
export interface ExportOptions {
  readonly target: ExportTarget;
  readonly serviceName: string;
  readonly sample: number;
  readonly runId?: string;
  readonly environment?: string;
}

type StartedSpan = Omit<Span, "endMs" | "error">;

/** A span that has not ended, and what its end is matched to it by. */
interface OpenSpan {
  readonly key: string;
  readonly span: StartedSpan;
  /** A hook of Autometa's own: exported only if a request was sent from it, or it failed. */
  readonly builtIn: boolean;
  /** A request was sent while this was the innermost. */
  used?: boolean;
}

interface AttemptSpans {
  readonly root: StartedSpan;
  /** The steps and hooks running now, the innermost last. */
  readonly open: OpenSpan[];
}

interface Exporting {
  options: ExportOptions;
  queue: SpanQueue;
  /** What tells one queue from another: a runtime that registers the same settings again keeps the queue it has. */
  target: string;
  readonly attempts: WeakMap<object, AttemptSpans>;
  dispatcher?: EventDispatcher;
  unsubscribe: (() => void)[];
}

/** Shared state (D-114), so a client of one copy of this package adds to the spans another copy's runtime exports. */
const state = sharedState<{ exporting?: Exporting }>("@autometa/tracing/export", 1, "@autometa/tracing");

const exporting = (): Exporting | undefined => state.read()?.exporting;

const keyOf = (options: ExportOptions): string => JSON.stringify([options.target, options.serviceName]);

const queueFor = (options: ExportOptions): SpanQueue =>
  new SpanQueue({ target: options.target, resource: { "service.name": options.serviceName } });

/** The attributes every span carries. */
const runAttributes = (options: ExportOptions): SpanAttributes =>
  options.runId === undefined ? {} : { "autometa.run": options.runId };

const failureOf = (error: unknown): { readonly type?: string; readonly message?: string } => {
  if (error === undefined || error === null) {
    return {};
  }
  if (typeof error !== "object") {
    return { message: maskText(String(error), MESSAGE_LIMIT) };
  }
  const { name, message } = error as { name?: unknown; message?: unknown };
  return {
    type: maskText(typeof name === "string" && name !== "Error" ? name : (error.constructor?.name ?? "Error")),
    ...(typeof message === "string" ? { message: maskText(message, MESSAGE_LIMIT) } : {}),
  };
};

const FAILED: ReadonlySet<string> = new Set(["failed", "undefined", "ambiguous"]);

const finish = (
  into: Exporting,
  open: StartedSpan,
  endMs: number,
  outcome: {
    readonly failed: boolean;
    readonly error?: unknown;
    readonly attributes?: SpanAttributes;
    /** Leaves the error's message out: a client's can quote the concrete path or the body. */
    readonly classOnly?: boolean;
  }
): void => {
  const failure = outcome.failed ? failureOf(outcome.error) : undefined;
  into.queue.add({
    ...open,
    endMs,
    attributes: {
      ...open.attributes,
      ...outcome.attributes,
      ...(failure?.type === undefined ? {} : { "error.type": failure.type }),
    },
    ...(failure === undefined
      ? {}
      : { error: failure.message === undefined || outcome.classOnly ? {} : { message: failure.message } }),
  });
};

const scenarioStarted = (into: Exporting, event: ScenarioStartedEvent): void => {
  const scope = event.attemptScope;
  if (scope === undefined) {
    return;
  }
  const trace = traceFor(scope, into.options.sample);
  if (!trace.sampled) {
    return;
  }
  const { feature, pickle, metadata } = event;
  into.attempts.set(scope, {
    open: [],
    root: {
      traceId: trace.traceId,
      spanId: newSpanId(),
      name: maskText(pickle.name),
      kind: SpanKind.internal,
      startMs: event.timestamp,
      attributes: {
        ...runAttributes(into.options),
        "autometa.feature": maskText(feature.name),
        ...(feature.uri === undefined ? {} : { "autometa.feature.uri": maskText(feature.uri) }),
        "autometa.tags": pickle.tags.map((tag) => maskText(tag)),
        ...(into.options.environment === undefined ? {} : { "autometa.environment": maskText(into.options.environment) }),
        "autometa.attempt": metadata?.attempt ?? 0,
        ...(metadata?.repeat === undefined ? {} : { "autometa.repeat": metadata.repeat.index }),
      },
    },
  });
};

const scenarioCompleted = (into: Exporting, event: ScenarioCompletedEvent): void => {
  const scope = event.attemptScope;
  const attempt = scope === undefined ? undefined : into.attempts.get(scope);
  if (scope === undefined || attempt === undefined) {
    return;
  }
  into.attempts.delete(scope);
  // A step or hook still open was abandoned: an attempt that timed out reports nothing more of it.
  for (const { span } of attempt.open.reverse()) {
    finish(into, span, event.timestamp, { failed: true });
  }
  const status = event.metadata?.status;
  finish(into, attempt.root, event.timestamp, {
    failed: status !== undefined && FAILED.has(status),
    error: event.metadata?.error,
    attributes: status === undefined ? {} : { "autometa.status": status },
  });
};

const openChild = (
  into: Exporting,
  scope: object | undefined,
  key: string,
  name: string,
  startMs: number,
  attributes: SpanAttributes = {},
  builtIn = false
): void => {
  const attempt = scope === undefined ? undefined : into.attempts.get(scope);
  attempt?.open.push({
    key,
    builtIn,
    span: {
      traceId: attempt.root.traceId,
      spanId: newSpanId(),
      parentSpanId: attempt.root.spanId,
      name: maskText(name),
      kind: SpanKind.internal,
      startMs,
      attributes: { ...runAttributes(into.options), ...attributes },
    },
  });
};

const closeChild = (
  into: Exporting,
  scope: object | undefined,
  key: string,
  endMs: number,
  metadata: { readonly status?: string; readonly error?: unknown } | undefined
): void => {
  const open = scope === undefined ? undefined : into.attempts.get(scope)?.open;
  const at = open?.map((child) => child.key).lastIndexOf(key) ?? -1;
  const child = at < 0 ? undefined : open?.splice(at, 1)[0];
  if (child === undefined) {
    return;
  }
  const status = metadata?.status;
  const failed = status !== undefined && FAILED.has(status);
  // A trace shows what the suite did: a hook of Autometa's own that did nothing is not part of it.
  if (child.builtIn && !child.used && !failed) {
    return;
  }
  finish(into, child.span, endMs, {
    failed,
    error: metadata?.error,
    attributes: status === undefined ? {} : { "autometa.status": status },
  });
};

const subscribe = (into: Exporting, dispatcher: EventDispatcher): (() => void)[] => {
  const options = { name: "trace export", owner: into };
  return [
    dispatcher.subscribe<ScenarioStartedEvent>("scenario.started", ({ event }) => scenarioStarted(into, event), options),
    dispatcher.subscribe<ScenarioCompletedEvent>("scenario.completed", ({ event }) => scenarioCompleted(into, event), options),
    dispatcher.subscribe<StepStartedEvent>(
      "step.started",
      ({ event }) => openChild(into, event.attemptScope, `step:${event.step.id}`, `${event.step.keyword.trim()} ${event.step.text}`, event.timestamp),
      options
    ),
    dispatcher.subscribe<StepCompletedEvent>(
      "step.completed",
      ({ event }) => closeChild(into, event.attemptScope, `step:${event.step.id}`, event.timestamp, event.metadata),
      options
    ),
    dispatcher.subscribe<HookEvent>(
      "hook.started",
      ({ event }) =>
        openChild(
          into,
          event.attemptScope,
          `hook:${event.metadata?.hookId ?? ""}`,
          event.hook.name ?? event.hook.kind,
          event.timestamp,
          { "autometa.hook": event.hook.kind },
          event.metadata?.builtIn === true
        ),
      options
    ),
    dispatcher.subscribe<HookEvent>(
      "hook.completed",
      ({ event }) => closeChild(into, event.attemptScope, `hook:${event.metadata?.hookId ?? ""}`, event.timestamp, event.metadata),
      options
    ),
    dispatcher.subscribe("feature.completed", () => flushTracing(), options),
  ];
};

/** Stops listening, and sends what is queued without anyone waiting for it. */
export const stopExport = (): void => {
  const holder = state.read();
  const current = holder?.exporting;
  if (!holder || !current) {
    return;
  }
  for (const unsubscribe of current.unsubscribe) {
    unsubscribe();
  }
  delete holder.exporting;
  void current.queue.flush();
};

/** Exports the run's spans with `options`. A call with the same target keeps what has been gathered. */
export const startExport = (options: ExportOptions): void => {
  const holder = state.getOrCreate(() => ({}));
  const target = keyOf(options);
  let current = holder.exporting;
  if (current === undefined) {
    current = { options, queue: queueFor(options), target, attempts: new WeakMap(), unsubscribe: [] };
    holder.exporting = current;
  } else {
    if (current.target !== target) {
      void current.queue.flush();
      current.queue = queueFor(options);
      current.target = target;
    }
    current.options = options;
  }
  const dispatcher = getEventDispatcher();
  if (current.dispatcher !== dispatcher) {
    for (const unsubscribe of current.unsubscribe) {
      unsubscribe();
    }
    current.dispatcher = dispatcher;
    current.unsubscribe = subscribe(current, dispatcher);
  }
};

/**
 * Sends every span gathered so far and waits for the backend, a few seconds at most. It never rejects. A runtime calls it
 * when a feature ends and before it exits; without `tracing.export` it does nothing.
 *
 * @example
 * ```ts
 * import { flushTracing } from "@autometa/tracing";
 *
 * await flushTracing();
 * ```
 */
export async function flushTracing(): Promise<void> {
  await exporting()?.queue.flush();
}

/** A request a client is about to send with trace context. */
export interface RequestSpanInput {
  /** The attempt the call is part of, as given to `startRequestTrace`. */
  readonly scope: object | undefined;
  /** What `startRequestTrace` returned. */
  readonly context: TraceContext;
  readonly method: string;
  /** The request's URL. Only the server's name is taken from it. */
  readonly url: () => string;
  /** The route's path template, such as `/orders/{id}`, when the request has one. Never the concrete path. */
  readonly template: () => string | undefined;
}

/** How a request ended. */
export interface RequestSpanEnd {
  /** The answer's status. Default: none, for a request that got no answer. */
  readonly status?: number;
  /** What the request threw. Default: nothing. */
  readonly error?: unknown;
  /** When the server's answer arrived, in milliseconds since the epoch. Default: now. */
  readonly endMs?: number;
}

const hostOf = (url: () => string): string | undefined => {
  try {
    return new URL(url()).hostname;
  } catch {
    return undefined;
  }
};

/**
 * The span of one attempt of a request: call what it returns when the request has ended. `undefined` when the request is
 * not exported: no export, a trace that is not sampled, or a `traceparent` the suite set itself, whose span is the suite's.
 */
export function startRequestSpan(input: RequestSpanInput): ((end: RequestSpanEnd) => void) | undefined {
  const into = exporting();
  const { context, scope } = input;
  if (into === undefined || !context.sampled || !isAutometaContext(context)) {
    return undefined;
  }
  const attempt = scope === undefined ? undefined : into.attempts.get(scope);
  const innermost = attempt?.open[attempt.open.length - 1];
  if (innermost !== undefined) {
    innermost.used = true;
  }
  const parent = innermost?.span ?? attempt?.root;
  const template = input.template();
  const server = hostOf(input.url);
  const method = input.method.toUpperCase();
  const startMs = Date.now();
  const attributes: SpanAttributes = {
    ...runAttributes(into.options),
    "http.request.method": method,
    ...(template === undefined ? {} : { "url.template": maskText(template) }),
    ...(server === undefined ? {} : { "server.address": maskText(server) }),
  };
  return ({ status, error, endMs }) => {
    const failed = error !== undefined || (status !== undefined && status >= 400);
    finish(
      into,
      {
        traceId: context.traceId,
        spanId: context.spanId,
        ...(parent === undefined ? {} : { parentSpanId: parent.spanId }),
        name: maskText(template === undefined ? method : `${method} ${template}`),
        kind: SpanKind.client,
        startMs,
        attributes,
      },
      endMs ?? Date.now(),
      {
        failed,
        error,
        classOnly: true,
        attributes: {
          ...(status === undefined ? {} : { "http.response.status_code": status }),
          ...(error === undefined && failed ? { "error.type": String(status) } : {}),
        },
      }
    );
  };
}
