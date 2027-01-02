import { sharedState } from "@autometa/errors";

import { HTTPBuilderError } from "../builder-errors";
import { heldRequest } from "../masked/held";
import { maskUrl } from "../masked/redaction";
import type { HTTPRequest } from "../http-request";
import type { HTTPResponse } from "../http-response";
import type { HTTPParsedContext, HTTPPlugin, HTTPRequestContext, HTTPSettledContext } from "../plugins";
import { attachToCurrent, currentLedgerContext, type LedgerContext } from "./context";
import { maskingFor, revealedBy } from "../masking";
import { httpExchangeAttachment, type HttpExchangeRecord, type HttpExchangeRedirect } from "./record";
import { matchOperation, requestPathname } from "../operation";
import type { HttpReplyOf } from "./replies";
import { describeShape, type FieldShape } from "./shape";

const scenarios = sharedState<WeakMap<object, LedgerSlot[]>>("@autometa/http/ledger-scenarios", 1, "@autometa/http");

/**
 * The records of each attempt of a scenario, keyed by the attempt's own object when the runner gives one and by the
 * pickle object when it does not. A retry or a repetition runs on the pickle of the first attempt, so a key of the pickle
 * alone would let an attempt see the calls of the one before it. A `WeakMap`, so an attempt's records are freed with the
 * attempt and the ledger never grows over a long run. Shared state (D-114), so two copies of this package (an ESM and a
 * CJS load) read the same ledger.
 */
function scenarioStore(): WeakMap<object, LedgerSlot[]> {
  return scenarios.getOrCreate(() => new WeakMap());
}

/** What the ledger of the running attempt is kept under: the attempt, else the scenario's pickle. `undefined` outside a run. */
function ledgerKey(context: LedgerContext | undefined): object | undefined {
  return context?.attempt ?? context?.pickle;
}

/**
 * A call's place in its scenario's list. It is taken when the call starts and filled when the call settles, so the list
 * is in the order the calls were made even when a later call finishes first. A slot that is never filled (the scenario
 * ended while the call was in flight) is not listed.
 */
interface LedgerSlot {
  record?: HttpExchangeRecord;
  /**
   * What `ensure.http.last(...)` needs and a record must not hold: the response itself and the concrete path it was
   * asked for. Both stay in memory with the scenario and are never attached to the report.
   */
  response?: HTTPResponse<unknown>;
  path?: string;
  /** The request, kept only to show the URL through the error view when a query finds nothing. */
  request?: HTTPRequest<unknown>;
}

/**
 * Every HTTP exchange the ledger recorded in the scenario running now, in the order the calls were made (a call that
 * is still in flight is not listed yet, and its place is kept): those of earlier steps and hooks as well as the
 * current one. A scenario that is retried or repeated starts each attempt with an empty list: the calls of an earlier
 * attempt are not listed (the report still holds them). The attachments in the report are made as each call finishes,
 * so two calls started together can be attached in the other order. Empty outside a run, and for a client
 * without the {@link ledgerPlugin}.
 *
 * It returns the same records that went into the Messages stream, so what a step reads here is
 * what a report reads later. This is the base of `ensure.http.last(...)` (design E9, HC6), which
 * will filter it by method, path template, operation id or response slot.
 *
 * @example
 * ```ts
 * import { scenarioExchanges } from "@autometa/http";
 *
 * const failed = scenarioExchanges().filter((exchange) => (exchange.status ?? 0) >= 500);
 * ```
 */
export function scenarioExchanges(): readonly HttpExchangeRecord[] {
  const key = ledgerKey(currentLedgerContext());
  if (!key) {
    return [];
  }
  const filled: HttpExchangeRecord[] = [];
  for (const slot of scenarioStore().get(key) ?? []) {
    if (slot.record) {
      filled.push(slot.record);
    }
  }
  return filled;
}

/** What `ensure.http.last(...)` and {@link lastHttpResponse} can match an exchange on. At least one key is required. */
export interface HttpExchangeFilter {
  /** The method, in any case: `"post"` and `"POST"` are the same. */
  readonly method?: string;
  /**
   * A path: the route's template (`"/v1/jobs/{jobId}"`, as the spec or `.path(...)` gave it) or the path that was
   * actually requested (`"/v1/jobs/42"`). A leading or trailing slash, a query and a fragment do not matter.
   */
  readonly path?: string;
  /** The spec's operation id, for a call that matched an operation. */
  readonly operationId?: string;
}

/**
 * The response of the **last** exchange in this scenario that matches `filter`: the last call made, not the last to
 * finish. Every key given must match. It reads the running attempt's calls, those of earlier steps and hooks as well as
 * the current one (never those of an earlier attempt of a retried scenario), so a step can assert on a call another step
 * made without the response being passed around.
 *
 * Throws AM4107 when the filter is empty, when no exchange matches (listing the exchanges the scenario made, by method,
 * route template and status, and the URL through the error view), and when the match got no response (it failed first).
 *
 * @example
 * ```ts
 * import { lastHttpResponse } from "@autometa/http";
 *
 * const res = lastHttpResponse({ method: "POST", path: "/v1/jobs" });
 * ```
 */
export function lastHttpResponse<const F extends HttpExchangeFilter>(filter: F): HttpReplyOf<F> {
  const keys = (["method", "path", "operationId"] as const).filter((key) => filter[key] !== undefined);
  if (keys.length === 0) {
    throw new HTTPBuilderError(
      "AM4107",
      "ensure.http.last(...) needs at least one of method, path or operationId, to say which call it means."
    );
  }
  const slots = filledSlots();
  const matching = slots.filter((slot) => matchesFilter(slot, filter));
  const last = matching[matching.length - 1];
  if (!last?.record) {
    throw new HTTPBuilderError("AM4107", `no HTTP exchange in this scenario matches ${describeFilter(filter)}. ${listing(slots)}`);
  }
  if (!last.response) {
    const reason = last.record.error ? `it failed with ${last.record.error.type}` : "it did not get a response";
    throw new HTTPBuilderError(
      "AM4107",
      `the last exchange matching ${describeFilter(filter)} (${describeSlot(last)}) has no response: ${reason}.`
    );
  }
  // What the project declares of the operation is its own claim: the reply is the one that arrived.
  return last.response as HttpReplyOf<F>;
}

function filledSlots(): LedgerSlot[] {
  const key = ledgerKey(currentLedgerContext());
  return (key ? scenarioStore().get(key) ?? [] : []).filter((slot) => slot.record !== undefined);
}

function matchesFilter(slot: LedgerSlot, filter: HttpExchangeFilter): boolean {
  const record = slot.record;
  if (!record) {
    return false;
  }
  if (filter.method !== undefined && record.method !== filter.method.trim().toUpperCase()) {
    return false;
  }
  if (filter.operationId !== undefined && record.operationId !== filter.operationId) {
    return false;
  }
  if (filter.path !== undefined) {
    const wanted = normalisePath(filter.path);
    const candidates = [record.template, slot.path].filter((path): path is string => path !== undefined);
    if (!candidates.some((path) => normalisePath(path) === wanted)) {
      return false;
    }
  }
  return true;
}

/** `/v1/jobs/` and `v1/jobs?x=1` are `/v1/jobs`: a leading slash is added, a trailing one, a query and a fragment dropped. */
export function normalisePath(path: string): string {
  const bare = decoded(path.trim().split(/[?#]/)[0] ?? "");
  const rooted = bare.startsWith("/") ? bare : `/${bare}`;
  return rooted.length > 1 ? trimTrailingSlashes(rooted) : rooted;
}

/** A loop, not `/\/+$/`: the pattern retries at every slash of a run, so its time grows with the square of the run. */
function trimTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 0 && path[end - 1] === "/") {
    end -= 1;
  }
  return path.slice(0, end);
}

function decoded(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function describeFilter(filter: HttpExchangeFilter): string {
  const parts = [
    filter.method !== undefined ? `method ${filter.method.toUpperCase()}` : undefined,
    filter.path !== undefined ? `path ${filter.path}` : undefined,
    filter.operationId !== undefined ? `operationId ${filter.operationId}` : undefined,
  ].filter((part): part is string => part !== undefined);
  return `{ ${parts.join(", ")} }`;
}

/**
 * One exchange for a message: its method, its route template (never the concrete path unless there is no template), and
 * the status. The URL a call went to is shown through the error view, so a secret in it is masked as it is in any
 * other error.
 */
function describeSlot(slot: LedgerSlot): string {
  const record = slot.record;
  if (!record) {
    return "an unfinished call";
  }
  const shown = slot.request && heldRequest(slot.request);
  const where = record.template ?? shown?.fullUrl ?? "(no path)";
  const outcome = record.status !== undefined ? String(record.status) : record.error ? record.error.type : "no response";
  return `${record.method} ${where} -> ${outcome}`;
}

function listing(slots: readonly LedgerSlot[]): string {
  if (slots.length === 0) {
    return "The scenario has recorded no exchange: the call may have been made outside a step, or by a client without the ledger (use httpClient()).";
  }
  return `The scenario made ${slots.length === 1 ? "this exchange" : `these ${slots.length} exchanges`}: ${slots.map(describeSlot).join("; ")}.`;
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
 *
 * @example
 * ```ts
 * import { HTTP, ledgerPlugin } from "@autometa/http";
 *
 * const cafe = HTTP.create({ baseUrl: "https://cafe.test", plugins: [ledgerPlugin()] });
 * ```
 */
export function ledgerPlugin(): HTTPPlugin {
  const started = new WeakMap<object, { at: number; slot: LedgerSlot; key: object }>();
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
      const key = ledgerKey(currentLedgerContext());
      if (!key) {
        return;
      }
      const slot: LedgerSlot = {};
      const store = scenarioStore();
      const slots = store.get(key) ?? [];
      slots.push(slot);
      store.set(key, slots);
      started.set(exchange.key, { at: performance.now(), slot, key });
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
      // A call that outlived its attempt and settles in the next one belongs to neither report.
      if (!context?.pickle || ledgerKey(context) !== begun.key) {
        return;
      }
      const method = (request.method ?? "GET").toUpperCase();
      const matched = matchOperation(exchange.spec, method, request);
      const redirects = redirectsOf(request, response);
      const revealed = revealedBy(request, response);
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
        ...(redirects.length > 0 ? { redirects } : {}),
        ...(revealed ? { revealed } : {}),
      };
      begun.slot.record = record;
      begun.slot.path = requestPathname(request);
      begun.slot.request = request;
      if (response) {
        begun.slot.response = response;
      }
      const { body, mediaType } = httpExchangeAttachment(record);
      await attachToCurrent(body, mediaType);
    },
  };
}

/**
 * The hops of a response as the record holds them: each URL with its declared secrets masked (through the error view, as
 * any error masks a URL) and the value of every query parameter a scope masks by name.
 */
function redirectsOf(request: HTTPRequest<unknown>, response: HTTPResponse<unknown> | undefined): HttpExchangeRedirect[] {
  const hops = response?.redirects ?? [];
  if (hops.length === 0) {
    return [];
  }
  const masking = maskingFor(request);
  const show = (url: string): string => maskUrl(url, masking);
  return hops.map((hop) => ({
    status: hop.status,
    url: show(hop.url),
    ...(hop.location !== undefined ? { location: show(hop.location) } : {}),
  }));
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
