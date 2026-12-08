import type { HTTPRequest } from "../http-request";
import type { HttpSpec, HttpSpecMatch } from "../spec";
import type { HTTPParsedContext, HTTPPlugin, HTTPRequestContext, HTTPSettledContext } from "../plugins";
import { attachToCurrent, currentLedgerContext } from "./context";
import { httpExchangeAttachment, type HttpExchangeRecord } from "./record";
import { describeShape, type FieldShape } from "./shape";

const SCENARIOS_KEY = Symbol.for("@autometa/http/ledger/scenarios");

/**
 * The records of each scenario run, keyed by its pickle object. A `WeakMap`, so a scenario's
 * records are freed with the scenario and the ledger never grows over a long run. Kept on
 * `globalThis` so two copies of this package (an ESM and a CJS load) read the same ledger.
 */
function scenarioStore(): WeakMap<object, LedgerSlot[]> {
  const store = globalThis as unknown as Record<symbol, WeakMap<object, LedgerSlot[]> | undefined>;
  return (store[SCENARIOS_KEY] ??= new WeakMap());
}

/**
 * A call's place in its scenario's list. It is taken when the call starts and filled when the call settles, so the list
 * is in the order the calls were made even when a later call finishes first. A slot that is never filled (the scenario
 * ended while the call was in flight) is not listed.
 */
interface LedgerSlot {
  record?: HttpExchangeRecord;
}

/**
 * Every HTTP exchange the ledger recorded in the scenario running now, in the order the calls were made (a call that
 * is still in flight is not listed yet, and its place is kept): those of earlier steps and hooks as well as the
 * current one. The attachments in the report are made as each call finishes, so two calls started together can be
 * attached in the other order. Empty outside a run, and for a client
 * without the {@link ledgerPlugin}.
 *
 * It returns the same records that went into the Messages stream, so what a step reads here is
 * what a report reads later. This is the base of `ensure.http.last(...)` (design E9, HC6), which
 * will filter it by method, path template, operation id or response slot.
 */
export function scenarioExchanges(): readonly HttpExchangeRecord[] {
  const pickle = currentLedgerContext()?.pickle;
  if (!pickle) {
    return [];
  }
  const filled: HttpExchangeRecord[] = [];
  for (const slot of scenarioStore().get(pickle) ?? []) {
    if (slot.record) {
      filled.push(slot.record);
    }
  }
  return filled;
}

/**
 * The ledger: records each exchange of a client as a step attachment (design HC6, 7.1). Add it to
 * a client with `http.use(ledgerPlugin())` or `HTTP.create({ plugins: [ledgerPlugin()] })`.
 *
 * - **Inside a run** (a step or hook of a scenario) it attaches one `http-exchange` record to the
 *   running step or hook, and keeps it for {@link scenarioExchanges}.
 * - **Anywhere else** (standalone, outside a step, after the step ended) it does nothing at all.
 * - **Retries** are attempts of one record, not several records.
 * - **No value** from a header, parameter or body is read into the record: only names.
 */
export function ledgerPlugin(): HTTPPlugin {
  const started = new WeakMap<object, { at: number; slot: LedgerSlot; pickle: object }>();
  // The shape of the latest attempt's body, taken when it arrived and kept until the call settles.
  const shapes = new WeakMap<object, FieldShape>();

  return {
    name: "http-ledger",

    onRequest({ exchange }: HTTPRequestContext) {
      // Only the first attempt starts a record: the retries belong to the same call.
      if (!exchange) {
        return;
      }
      // A new attempt starts without the body of the one before it.
      shapes.delete(exchange.key);
      if (exchange.attempt !== 1) {
        return;
      }
      // Outside a run there is nothing to record into: do nothing, as if the plugin were absent.
      const pickle = currentLedgerContext()?.pickle;
      if (!pickle) {
        return;
      }
      const slot: LedgerSlot = {};
      const store = scenarioStore();
      const slots = store.get(pickle) ?? [];
      slots.push(slot);
      store.set(pickle, slots);
      started.set(exchange.key, { at: performance.now(), slot, pickle });
    },

    // Before any `onReceive` hook or validator can read, change or strip the body.
    onParsed({ response, exchange }: HTTPParsedContext) {
      if (!exchange || !started.has(exchange.key)) {
        return;
      }
      const shape = describeShape(response.data);
      if (shape) {
        shapes.set(exchange.key, shape);
      }
    },

    // The call as a whole, once: after the last attempt, with the response that arrived (if one
    // did) and the number of attempts. `onResponse` and `onError` also fire for attempts that are
    // then retried, or before a later plugin throws, so they cannot say when the call is over.
    async onSettled({ request, options, exchange, response, error }: HTTPSettledContext) {
      const begun = started.get(exchange.key);
      if (begun === undefined) {
        return;
      }
      const startedAt = begun.at;
      started.delete(exchange.key);
      const shape = response ? shapes.get(exchange.key) : undefined;
      shapes.delete(exchange.key);
      // The step may have ended while the call was in flight (a promise nobody awaited). Its
      // context is closed then, and a record would belong to a step that is already reported.
      const context = currentLedgerContext();
      // A call that outlived its scenario and settles in the next one belongs to neither report.
      if (!context?.pickle || context.pickle !== begun.pickle) {
        return;
      }
      const method = (request.method ?? "GET").toUpperCase();
      const matched = matchOperation(exchange.spec, method, request);
      const template = matched?.template ?? request.template;
      const record: HttpExchangeRecord = {
        version: 1,
        method,
        ...(exchange.spec ? { spec: exchange.spec.name, specHash: exchange.spec.hash } : {}),
        // The spec's template, never the concrete path that was requested.
        ...(template !== undefined ? { template } : {}),
        ...(matched ? { operationId: matched.operationId } : {}),
        match: matched ? "matched" : "undocumented",
        ...(matched?.ambiguous ? { ambiguous: true as const } : {}),
        ...(response ? { status: response.status } : {}),
        durationMs: Math.max(0, Math.round((performance.now() - startedAt) * 100) / 100),
        attempts: exchange.attempt,
        // From the request as it was sent: the names are read now, after every `onSend` hook has run.
        params: {
          query: namesOf(Object.keys(request.params)),
          header: headerNames(request.headers, options.headers),
        },
        ...(context.step
          ? { step: { id: context.step.id, keyword: context.step.keyword.trim(), text: context.step.text } }
          : {}),
        ...(!response && error !== undefined ? { error: { type: errorTypeOf(error) } } : {}),
        ...(shape
          ? { fields: shape.fields, ...(shape.truncated > 0 ? { fieldsTruncated: shape.truncated } : {}) }
          : {}),
      };
      begun.slot.record = record;
      const { body, mediaType } = httpExchangeAttachment(record);
      await attachToCurrent(body, mediaType);
    },
  };
}

/**
 * The operation the spec names for this request, from its method and its path relative to the
 * client's base URL. The path is only used to match: it is never written to a record. A spec that
 * throws is treated as having no match, so recording never fails a call.
 */
function matchOperation(
  spec: HttpSpec | undefined,
  method: string,
  request: HTTPRequest<unknown>
): HttpSpecMatch | undefined {
  if (!spec) {
    return undefined;
  }
  // The path the request URL has: the route segments, joined and normalised the way a URL is (dot
  // segments resolved, `\` read as `/`, a `?` or `#` written as `%3F` or `%23`), so the matcher sees
  // the request that was sent. The base URL's own path is not part of it.
  const literalPathStart = request.literalPathStart !== undefined && request.literalPathStart < request.route.length
    ? request.literalPathStart
    : undefined;
  const route = literalPathStart === undefined ? request.route : request.route.slice(0, literalPathStart);
  const segments = route.flatMap((segment) => String(segment).split("/")).filter((part) => part.length > 0);
  const url = new URL("http://localhost");
  const prefix = segments.length ? `/${segments.join("/")}` : "";
  const literalPath = literalPathStart === undefined ? undefined : `/${request.route.slice(literalPathStart).join("/")}`;
  url.pathname = literalPath === undefined ? prefix || "/" : `${prefix}${literalPath.startsWith("/") ? literalPath : `/${literalPath}`}`;
  const path = url.pathname;
  try {
    return spec.match(method, path);
  } catch {
    return undefined;
  }
}

/**
 * The header names a request carried: its own headers, then the per-call `headers` option, which the
 * built-in transports merge over them (a `null` or `undefined` value removes a header). Headers a
 * transport adds on its own, such as `content-type` for a JSON body, are not part of the request
 * and are not listed.
 */
function headerNames(headers: Record<string, string>, override: unknown): string[] {
  const names = new Set(Object.keys(headers).map((name) => name.toLowerCase()));
  if (override !== null && typeof override === "object") {
    for (const [name, value] of Object.entries(override as Record<string, unknown>)) {
      if (value === undefined || value === null) {
        names.delete(name.toLowerCase());
      } else {
        names.add(name.toLowerCase());
      }
    }
  }
  return namesOf([...names]);
}

/** Sorted and without repeats, so a record does not depend on the order things were added. */
function namesOf(names: readonly string[]): string[] {
  return [...new Set(names)].sort();
}

function errorTypeOf(error: unknown): string {
  return error instanceof Error && error.name.length > 0 ? error.name : "Error";
}
