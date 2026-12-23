/**
 * `@autometa/http/runner`: the HTTP client as a package fixture of the suite tree (design HC6, D-84).
 *
 * This entry point is the only part of `@autometa/http` that knows about the suite tree. The client itself
 * (`@autometa/http`) imports nothing from it and works in a plain script (D-18); this one needs `@autometa/suite-tree`
 * and `@autometa/env`, which are optional peer dependencies of the package.
 */
import { packageFixture } from "@autometa/suite-tree";
import type { BringingFixtureDef, Brings, FactoryWorld, NotRunScope, Spec } from "@autometa/suite-tree";
import { errorViewState } from "../errors";
import { HTTP, type HTTPClientConfig } from "../http";
import { ledgerPlugin } from "../ledger/ledger";
import type { HTTPPlugin } from "../plugins";
import type { HTTPTransport } from "../transport";
import { capturePlugin, type CaptureOptions } from "./capture";
import { httpFacet, httpMatchers, type HttpMatchers } from "./matchers";
import { maskRequest, maskResponse } from "./masked-exchange";
import { maskCause, maskText } from "./redaction";

export { capturePlugin, type CaptureOptions } from "./capture";
export { httpMatchers, type HttpMatchers, type NarrowByStatus, type StatusNarrowing } from "./matchers";

/** The client a `httpClient(...)` fixture gives a step: `world.http`, and what `http.with({ ... })` returns. */
export type HttpClient = HTTP;

/** What `httpClient(...)` brings to its node and the nodes below: the four HTTP matchers, and the `http` facet (`ensure.http.last(...)`). */
export type HttpBrings = Brings<HttpMatchers, { readonly http: typeof httpFacet }>;

/** What `httpClient(...)` takes. The settings are those of `HTTP.create`; `signal` is the scope's, added to yours. */
export interface HttpClientOptions extends HTTPClientConfig {
  /**
   * What sends the requests.
   *
   * Default: a `fetch` transport.
   */
  transport?: HTTPTransport;
  /**
   * Plugins that run after the ledger, on every call of the client and of every client derived from it.
   *
   * Default: none besides the ledger and those registered with `HTTP.registerSharedPlugin`.
   */
  plugins?: HTTPPlugin[];
  /**
   * `true` attaches a redacted text rendering of every exchange to its step (method, URL, headers and a body excerpt of
   * the request and the response); an object sets `bodyLimit`. Off by default: the ledger's record is always written and
   * holds names, never values.
   */
  capture?: boolean | CaptureOptions;
}

/**
 * An error a call throws holds the request (headers, URL, body) and the response it was made from, and a failed step
 * prints them. From the first `httpClient(...)` on, every `HTTPError` holds them with the env's secrets masked.
 */
const installErrorView = (): void => {
  errorViewState.set({
    request: maskRequest,
    response: maskResponse,
    cause: maskCause,
    text: maskText,
  });
};

/**
 * The HTTP client as a package fixture: it puts `http` at the top of the world (D-74), one client per scenario unless
 * `{ scope }` says another. Not `run`: a run fixture's value is data (D-155), and a client is not.
 *
 * What every call through the client, and through any client derived from it with `.with(...)`, `.route(...)` or
 * `.header(...)`, gets without being asked:
 * - **The ledger.** One record per call is attached to the running step (`application/vnd.autometa.http-exchange+json`),
 *   as the call finishes, and `scenarioExchanges()` reads the scenario's records back in the order the calls were made. Nothing leaks between
 *   scenarios: the ledger is the running scenario's.
 * - **Redaction.** A value declared `.secret()` in an env the run read is masked wherever the fixture writes text
 *   (`capture`), and in the request and response an `HTTPError` holds.
 * - **Cancellation.** Calls in flight are aborted when the fixture's scope ends, and calls made after that fail at once.
 *   This happens after the scope's cleanups and teardowns have run (the last of them), so a cleanup can still call the
 *   client, for example to delete what a step created. A client of a scenario does not outlive its scenario.
 *
 * - **The HTTP matchers.** `toHaveStatus`, `toHaveHeader`, `toBeCacheable` and `toHaveCorrelationId` are on `ensure(...)` (and `is`)
 *   of the node that declares the client and of every node below it, and `ensure.http.last({ method, path, operationId })`
 *   asserts on the last call this scenario made that matches. A tree with no client opts in to the matchers with
 *   `assertions: { matchers: { ...httpMatchers } }`.
 *
 * An override reads the client it replaces: `override(({ http, env }) => http.with({ baseUrl: env.BACK_OFFICE_URL }))`.
 *
 * @example
 * ```ts
 * import { httpClient } from "@autometa/http/runner";
 *
 * const cafe = httpClient({ baseUrl: "https://cafe.test", capture: true });
 * // in a suite: fixtures() { return { http: cafe }; }
 * ```
 */
export function httpClient<Sp extends Spec = Spec, S extends NotRunScope = "scenario">(
  options: HttpClientOptions | ((world: FactoryWorld<Sp, S>) => HttpClientOptions | Promise<HttpClientOptions>) = {},
  settings?: { scope: S }
): BringingFixtureDef<HTTP, S, Sp, HttpBrings> {
  const build = (resolved: HttpClientOptions, world: FactoryWorld<Sp, S>): HTTP => {
    installErrorView();
    const { plugins, capture, signal, ...config } = resolved;
    const capturing = capture === undefined || capture === false ? [] : [capturePlugin(capture === true ? {} : capture)];
    // The client has a lifetime of its own, ended by a cleanup registered now. The scope's own signal aborts as the scope
    // starts to end, before the teardowns run, so it would fail a teardown that deletes with the client what a test
    // created. Cleanups run last in, first out: everything registered after the client was built (a step's cleanup, the
    // teardown of a fixture that read it) runs first, and the client's calls are cancelled after them.
    const lifetime = new AbortController();
    world.cleanup.add("cancel the HTTP client's calls in flight", () => {
      // A call made after this (a timer a step left behind) carries the reason, so its failure says why it never ran.
      const ended = new Error(`The ${settings?.scope ?? "scenario"} this HTTP client belongs to has ended, so the client sends no more requests.`);
      ended.name = "AbortError";
      lifetime.abort(ended);
    });
    const client = HTTP.create({
      ...config,
      plugins: [ledgerPlugin(), ...capturing, ...(plugins ?? [])],
      signal: lifetime.signal,
    });
    return signal === undefined ? client : client.with({ signal });
  };
  // Synchronous unless the options function is asynchronous: a step then reads `http` without a wait.
  const factory = (world: FactoryWorld<Sp, S>): HTTP | Promise<HTTP> => {
    const resolved = typeof options === "function" ? options(world) : options;
    return isPromise(resolved) ? resolved.then((value) => build(value, world)) : build(resolved, world);
  };
  // The suite tree finds the fixtures a factory reads by the names in its text: the options function is where they are named.
  if (typeof options === "function") {
    Object.defineProperty(factory, Symbol.for("@autometa/suite-tree/wraps"), { value: [options] });
  }
  Object.defineProperty(factory, Symbol.for("@autometa/http/client-fixture"), { value: true });
  return packageFixture<Sp, S, HTTP | Promise<HTTP>, HttpMatchers, { readonly http: typeof httpFacet }>(factory, {
    ...settings,
    assertions: { from: "@autometa/http", matchers: httpMatchers, facets: { http: httpFacet } },
  });
}

const isPromise = <T>(value: T | Promise<T>): value is Promise<T> =>
  typeof (value as { then?: unknown } | null)?.then === "function";
