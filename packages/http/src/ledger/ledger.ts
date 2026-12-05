import type { HTTPErrorContext, HTTPPlugin, HTTPRequestContext, HTTPResponseContext } from "../plugins";
import { attachToCurrent, currentLedgerContext } from "./context";
import { httpExchangeAttachment, type HttpExchangeRecord } from "./record";

/** What the ledger knows about a call between its first request and its final outcome. */
interface InFlight {
  readonly startedAt: number;
  readonly method: string;
  readonly template: string | undefined;
  readonly query: readonly string[];
  readonly header: readonly string[];
  attempts: number;
  finished: boolean;
}

const SCENARIOS_KEY = Symbol.for("@autometa/http/ledger/scenarios");

/**
 * The records of each scenario run, keyed by its pickle object. A `WeakMap`, so a scenario's
 * records are freed with the scenario and the ledger never grows over a long run. Kept on
 * `globalThis` so two copies of this package (an ESM and a CJS load) read the same ledger.
 */
function scenarioStore(): WeakMap<object, HttpExchangeRecord[]> {
  const store = globalThis as unknown as Record<symbol, WeakMap<object, HttpExchangeRecord[]> | undefined>;
  return (store[SCENARIOS_KEY] ??= new WeakMap());
}

/**
 * Every HTTP exchange the ledger recorded in the scenario running now, oldest first: those of
 * earlier steps and hooks as well as the current one. Empty outside a run, and for a client
 * without the {@link ledgerPlugin}.
 *
 * It returns the same records that went into the Messages stream, so what a step reads here is
 * what a report reads later. This is the base of `ensure.http.last(...)` (design E9, HC6), which
 * will filter it by method, path template, operation id or response slot.
 */
export function scenarioExchanges(): readonly HttpExchangeRecord[] {
  const pickle = currentLedgerContext()?.pickle;
  return pickle ? [...(scenarioStore().get(pickle) ?? [])] : [];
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
  const inFlight = new WeakMap<object, InFlight>();

  const keyOf = (context: { request: object; exchange?: { key: object } }) =>
    context.exchange?.key ?? context.request;

  return {
    name: "http-ledger",

    onRequest(context: HTTPRequestContext) {
      const key = keyOf(context);
      const known = inFlight.get(key);
      if (known) {
        known.attempts = Math.max(known.attempts, context.exchange?.attempt ?? known.attempts + 1);
        return;
      }
      // Outside a run there is nothing to record into: do nothing, as if the plugin were absent.
      if (!currentLedgerContext()) {
        return;
      }
      const { request } = context;
      inFlight.set(key, {
        startedAt: performance.now(),
        method: (request.method ?? "GET").toUpperCase(),
        template: request.template,
        query: namesOf(Object.keys(request.params)),
        header: namesOf(Object.keys(request.headers).map((name) => name.toLowerCase())),
        attempts: context.exchange?.attempt ?? 1,
        finished: false,
      });
    },

    async onResponse(context: HTTPResponseContext) {
      await finish(inFlight.get(keyOf(context)), { status: context.response.status });
    },

    async onError(context: HTTPErrorContext) {
      const response = (context.error as { response?: { status?: unknown } } | undefined)?.response;
      const status = typeof response?.status === "number" ? response.status : undefined;
      await finish(
        inFlight.get(keyOf(context)),
        status !== undefined ? { status } : { errorType: errorTypeOf(context.error) }
      );
    },
  };
}

async function finish(
  state: InFlight | undefined,
  outcome: { status: number } | { errorType: string }
): Promise<void> {
  // A later plugin can throw after this one saw the response, which sends the call to `onError`
  // too: the call still makes one record.
  if (!state || state.finished) {
    return;
  }
  state.finished = true;
  // The step may have ended while the call was in flight (a promise nobody awaited). Its context is
  // closed then, and a record would belong to a step that is already reported.
  const context = currentLedgerContext();
  if (!context?.pickle) {
    return;
  }
  const record: HttpExchangeRecord = {
    v: 1,
    method: state.method,
    ...(state.template !== undefined ? { template: state.template } : {}),
    match: "undocumented",
    ...("status" in outcome ? { status: outcome.status } : {}),
    durationMs: Math.max(0, Math.round((performance.now() - state.startedAt) * 100) / 100),
    attempts: state.attempts,
    params: { query: state.query, header: state.header },
    ...(context.step
      ? { step: { id: context.step.id, keyword: context.step.keyword.trim(), text: context.step.text } }
      : {}),
    scenario: context.pickle.id,
    ...("errorType" in outcome ? { error: { type: outcome.errorType } } : {}),
  };
  const store = scenarioStore();
  const records = store.get(context.pickle) ?? [];
  records.push(record);
  store.set(context.pickle, records);
  const { body, mediaType } = httpExchangeAttachment(record);
  await attachToCurrent(body, mediaType);
}

/** Sorted and without repeats, so a record does not depend on the order things were added. */
function namesOf(names: readonly string[]): string[] {
  return [...new Set(names)].sort();
}

function errorTypeOf(error: unknown): string {
  return error instanceof Error && error.name.length > 0 ? error.name : "Error";
}
