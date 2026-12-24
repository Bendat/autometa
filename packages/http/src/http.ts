import { pollUntil } from "@autometa/assertions";
import { AutomationError } from "@autometa/errors";
import { keepTraceparent, parseTraceparent, sentTraceparent, startRequestSpan, startRequestTrace } from "@autometa/tracing";
import { HTTPBuilderError } from "./builder-errors";
import {
  HTTPError,
  HTTPPollTimeoutError,
  HTTPSchemaValidationError,
  HTTPServerError,
  HTTPStatusError,
  HTTPTransportError,
} from "./errors";
import type { Envelope, Message } from "./envelopes/types";
import { isRawBody } from "./envelopes/payload";
import { createFetchTransport } from "./fetch-transport";
import { clientMaskLayers, needsOperation, requestMaskLayers, type MaskOption } from "./masking";
import { matchOperation } from "./operation";
import { withholdCredentials, writtenBy } from "./origin-credentials";
import { redirectMode, type RedirectHop, type RedirectMode } from "./redirects";
import { releaseBody, whenBodyDone } from "./release-body";
import { writeAsSent, writeMessage } from "./write-message";
import { currentLedgerContext } from "./ledger/context";
import { refuseDuringIntrospection } from "./introspection";
import { HTTPRequest, HTTPRequestBuilder, pathOf, placeholdersIn, routeLimit } from "./http-request";
import type { HeaderPrimitive, ParamValue } from "./http-request";
import { HTTPResponse, HTTPResponseBuilder } from "./http-response";
import { MetaConfig, MetaConfigBuilder } from "./request-meta.config";
import type {
  HTTPErrorContext,
  HTTPParsedContext,
  HTTPPlugin,
  HTTPRequestContext,
  HTTPResponseContext,
  HTTPSettledContext,
} from "./plugins";
import { checkSpecName, loadedNamedSpec, resolveNamedSpec } from "./named-spec";
import type { HttpSpec } from "./spec";
import { describeNonJsonBody, type BodyKind } from "./content-type";
import { transformResponse } from "./transform-response";
import { SchemaMap } from "./schema.map";
import type { HTTPTransport } from "./transport";
import type { Fixed, ResponsesOf, ReturnsMap } from "./responses";
import type {
  HTTPAdditionalOptions,
  HTTPMethod,
  HTTPPollOptions,
  HTTPPollOptionsOf,
  HTTPRetryOptions,
  QueryParamSerializationOptions,
  RequestHook,
  ResponseHook,
  SchemaParser,
  StatusCode,
} from "./types";

/** What `dispatch` knows about a call across its attempts, to tell plugins when it is over. */
interface CallState {
  /** Opaque and the same for every attempt of the call. */
  readonly key: object;
  /** The client's spec when the call started. */
  readonly spec: HttpSpec | undefined;
  /** Requests whose plugins have started: the attempts the call made. */
  attempt: number;
  /** The trace of the requests sent so far, when they carried one. */
  trace?: { readonly traceId: string; readonly sampled: boolean; readonly startMs: number; readonly spanIds: string[] };
  /** The most recent attempt, and the response it got, when one arrived. */
  last?: {
    request: HTTPRequest<unknown>;
    options: HTTPAdditionalOptions<unknown>;
    response?: HTTPResponse<unknown>;
  };
  settled: boolean;
}

/** What a client keeps for a `spec` it was given: `null` is no spec, and a name is checked against the config at once. */
const specOf = (spec: HttpSpec | string | null): HttpSpec | string | undefined => {
  if (typeof spec === "string") {
    checkSpecName(spec);
    return spec;
  }
  return spec ?? undefined;
};

export { HTTPError, HTTPPollTimeoutError, HTTPSchemaValidationError, HTTPServerError, HTTPStatusError, HTTPTransportError };

/**
 * What {@link HTTP.create} and {@link HTTP.with} take for a client's own settings. Each is optional; `with` changes
 * only the ones it is given.
 */
export interface HTTPClientConfig {
  /**
   * The base URL (protocol, host and optional base path) requests are built on.
   *
   * Default: none, so a request's URL is only its route and query, which the default `fetch` transport refuses.
   */
  baseUrl?: string;
  /**
   * Headers sent with every request. A value of `undefined` is skipped, so an optional value needs no `if`.
   *
   * Default: no headers.
   */
  headers?: Record<string, HeaderPrimitive | HeaderPrimitive[]>;
  /**
   * Timeout in milliseconds for each attempt of a request. `null` (or zero or less) removes a timeout the client
   * inherited.
   *
   * Default: no timeout of the client's own.
   */
  timeout?: number | null;
  /**
   * Retry policy. `null` removes a policy the client inherited.
   *
   * Default: no retries.
   */
  retry?: HTTPRetryOptions | null;
  /**
   * An OpenAPI spec to match this client's calls against. The ledger names the operation each call
   * belongs to, and coverage counts it. Clients derived from this one inherit it; `null` removes an inherited one.
   *
   * A spec object, or the name the config gives the spec in `openapi.specs` (D-175): `{ spec: "back-office" }`. A name is
   * looked up in the config of the project that is running, its file read relative to the project's folder, once per process,
   * when the client first needs it. A name the config does not have is `AM4112`, at once when the client is built.
   *
   * Default: no spec.
   */
  spec?: HttpSpec | string | null;
  /**
   * A lifetime for the client: when it aborts, every call this client or one derived from it has in flight is
   * aborted, and later calls fail at once. It is added to `abortSignal(...)` and the timeout, never replaced by
   * them, and a derived client keeps the signals it inherited.
   *
   * Default: none.
   */
  signal?: AbortSignal;
  /**
   * What to do with a 3xx answer. `"follow"` (the default) follows it, up to 10 times, and records each hop on the
   * response (`response.redirects`); `"manual"` returns the 3xx itself as the response, so a check can assert the redirect.
   * Override it for one request with `get({ redirects: "manual" })` or `.redirects("manual")`.
   *
   * @defaultValue "follow"
   */
  redirects?: RedirectMode;
  /**
   * Header names, query parameters and JSON fields to mask where an exchange is recorded, by what they are called
   * rather than by their value. One scope, or a list of rules with `where` for particular operations; `reveal` shows
   * what a wider scope (the config's `reporting.mask`) masks. A derived client adds its scopes to the ones it
   * inherited. What the test receives is never changed.
   *
   * Default: only the built-in names (the `authorization`, `proxy-authorization`, `cookie`, `set-cookie`,
   * `x-api-key` and `api-key` headers, and the query parameters in {@link BUILT_IN_QUERY_NAMES}) and those of the
   * config's `reporting.mask`. No body field is masked unless one of the two config or client scopes names it.
   *
   * The ledger, the capture attachment and failure output apply these names. An `HTTPError` holds a masked request
   * and response only once `httpClient(...)` (from `@autometa/http/runner`) has built a client in the process; in a
   * standalone script it holds them as they were, and a logging plugin always sees them as they are.
   *
   * ```ts
   * HTTP.create({ mask: { fields: ["**.password"], headers: ["x-session-id"] } });
   * ```
   */
  mask?: MaskOption;
  /**
   * Reads every response body as this kind whatever its `Content-Type` says, for a server that sends the wrong type. It is
   * the client's shared setting, exactly what `sharedParseAs(kind)` sets: every request made from the client, and from a
   * client derived from it, inherits it. A request's own `.parseAs(...)` still wins. `null` clears one the client inherited.
   *
   * ```ts
   * HTTP.create({ baseUrl: "https://legacy.example", parseAs: "json" }); // JSON sent as text/plain, read as JSON
   * ```
   *
   * Default: each body is read by its `Content-Type` (see {@link transformResponse}).
   */
  parseAs?: BodyKind | null;
  /**
   * Sends the client's credentials to an origin other than its base URL's. By default they stay home: a request to another
   * scheme, host or port goes without the `authorization`, `proxy-authorization`, `cookie`, `x-api-key` and `api-key`
   * headers, without token and signed-URL query parameters, and without what `mask` names, whether the client or one of
   * its plugins or hooks put them there. What is given together with the other address, or set after it, is sent. A
   * redirect to another origin never carries them. Override it for one request with `get({ keepCredentials: true })` or
   * `.keepCredentials()`.
   *
   * ```ts
   * const backOffice = http.with({ baseUrl: "https://back-office.example.test", keepCredentials: true });
   * ```
   *
   * @defaultValue false
   */
  keepCredentials?: boolean;
  /**
   * Sends W3C trace context with every request, so the services' spans join a trace this run knows: a `traceparent`
   * header with one trace id for each attempt of a scenario and a span id for each request. `false` sends none, for a
   * client that calls a third party. A `traceparent` you set on a request is sent as you wrote it.
   *
   * Default: what the config's `tracing.propagate` says, else no trace context.
   *
   * ```ts
   * const vendor = http.with({ baseUrl: "https://vendor.example", tracing: false });
   * ```
   */
  tracing?: boolean;
}

/**
 * Optional configuration applied during {@link HTTP.create}.
 */
export interface HTTPCreateOptions extends HTTPClientConfig {
  /**
   * What sends the requests.
   *
   * Default: a `fetch` transport ({@link createFetchTransport}).
   */
  transport?: HTTPTransport;
  /**
   * Plugins for this client and every client derived from it, run after those registered with
   * {@link HTTP.registerSharedPlugin}.
   *
   * Default: none besides the registered ones.
   */
  plugins?: HTTPPlugin[];
}

/**
 * What {@link HTTP.with} takes: the settings of {@link HTTPClientConfig}, and a transport.
 */
export interface HTTPWithOptions extends HTTPClientConfig {
  /**
   * What sends the new client's requests.
   *
   * Default: the transport of the client `with` was called on.
   */
  transport?: HTTPTransport;
}

/** @internal */
export const literalPathSymbol = Symbol("http literal path");

/**
 * The names of the `{placeholders}` in route segments, as a union: `PathNames<"v1/jobs/{jobId}">` is `"jobId"`. A segment
 * that is not a literal (a `string`) names nothing, so a route built at run time is checked when the request is sent.
 */
export type PathNames<S> = S extends `${string}{${infer Name}}${infer Rest}`
  ? (Name extends `${string}/${string}` | `${string}{${string}` | "" ? never : Name) | PathNames<Rest>
  : never;

/**
 * What the verbs, `poll`, `stream` and `fetchWith` require of the client they are called on: every `{placeholder}` of its
 * route filled by `.path({ ... })`. While one is not, the client has no verbs, and the compiler's message names what to
 * do. It says nothing about the response type, so a client typed by `.returns(...)` is still assignable to a plain `HTTP`,
 * and helpers keep taking `http: HTTP`.
 */
export type PathReady<Missing extends string> = string extends Missing
  ? unknown
  : [Missing] extends [never]
    ? unknown
    : { readonly "call .path({ ... }) first: the route has {placeholders} with no value yet": Missing };

declare const streamedBody: unique symbol;

/**
 * What a request resolves with once it streams (`.asStream()`, `.streamResponse(true)`): the body is the transport's raw
 * stream, never parsed and never validated, so nothing says what it holds. The marker is only in the type, to tell a
 * streaming client from one that has not said, so that `.returns({ ... })` can refuse it; it is not a property of the
 * response.
 */
export type StreamedResponse = HTTPResponse<unknown> & { readonly [streamedBody]: true };

/**
 * What `.returns({ ... })` requires of the client it is called on: that it does not stream. A streamed body is not
 * validated, so a schema for it would be a promise nothing keeps (AM4109 when the request is sent).
 */
export type NotStreaming<TResult> = [TResult] extends [StreamedResponse]
  ? { readonly "a streamed body is not validated: drop .asStream() or .returns({ ... })": TResult }
  : unknown;

/** What a path placeholder takes: it is written into the URL, percent-encoded. */
export type PathValue = string | number;

/**
 * What `.path({ ... })` takes: a value for each placeholder the route has, and nothing else. When the route's
 * placeholders are not known (it was built from a `string`), any names are accepted and checked when the request is sent.
 */
export type PathValues<Missing extends string> = string extends Missing
  ? Readonly<Record<string, PathValue>>
  : [Missing] extends [never]
    ? Readonly<Record<string, PathValue>>
    : Readonly<Record<Missing, PathValue>>;

/**
 * Fluent HTTP client with pluggable transport, schema validation and hook support.
 *
 * The two type parameters carry what the chain has said so far, and default to nothing said: `TResult` is what
 * `.returns(...)` described (a request without it resolves with `HTTPResponse<unknown>`, D-29), and `TMissing` is the
 * `{placeholders}` of the route that `.path({ ... })` has not filled yet, which makes the verbs uncallable until it has.
 * A plain `HTTP` annotation therefore means a client with neither.
 */
export class HTTP<out TResult extends HTTPResponse<unknown, number> = HTTPResponse<unknown>, TMissing extends string = never> {
  private static sharedPlugins: HTTPPlugin[] = [];
  private transport: HTTPTransport;
  private builder: HTTPRequestBuilder<HTTPRequest<unknown>>;
  private meta: MetaConfigBuilder;
  private sharedPlugins: HTTPPlugin[];
  private scopedPlugins: HTTPPlugin[];
  /** A spec object, or the name of a spec in the config's `openapi.specs`, loaded when a call needs it. */
  private spec: HttpSpec | string | undefined;
  private lifetimes: readonly AbortSignal[];

  private constructor(
    transport: HTTPTransport,
    builder: HTTPRequestBuilder<HTTPRequest<unknown>>,
    meta: MetaConfigBuilder,
    sharedPlugins: HTTPPlugin[],
    scopedPlugins: HTTPPlugin[],
    spec?: HttpSpec | string,
    lifetimes: readonly AbortSignal[] = []
  ) {
    this.transport = transport;
    this.builder = builder;
    this.meta = meta;
    this.sharedPlugins = sharedPlugins;
    this.scopedPlugins = scopedPlugins;
    this.spec = spec;
    this.lifetimes = lifetimes;
  }

  /**
   * Builds a client with the given settings, the registered shared plugins and, unless told otherwise, `fetch`.
   *
   * @example
   * ```ts
   * const cafe = HTTP.create({ baseUrl: "https://cafe.test/api", timeout: 5_000 });
   * ```
   */
  static create(options: HTTPCreateOptions = {}) {
    const { transport, plugins, ...config } = options;
    const client = new HTTP(
      transport ?? createFetchTransport(),
      HTTPRequestBuilder.create(),
      new MetaConfigBuilder(),
      [...HTTP.sharedPlugins, ...(plugins ?? [])],
      []
    );
    return client.with(config);
  }

  /**
   * A new client with the given settings changed and everything else as it is here: the original is not touched, and
   * the plugins (the ledger among them) are shared, so a call through the new client is recorded like one through
   * this one. Header values of `undefined` are skipped. `baseUrl` replaces the base URL, so a route written before
   * it is still joined to the new one.
   *
   * @example
   * ```ts
   * const admin = http.with({ baseUrl: "https://admin.cafe.test", headers: { "x-shift": "early" } });
   * ```
   */
  with(options: HTTPWithOptions = {}) {
    const { baseUrl, headers, timeout, retry, spec, signal, transport, redirects, mask, parseAs, keepCredentials, tracing } = options;
    const lifetimes = signal ? [...this.lifetimes, signal] : this.lifetimes;
    const layers = clientMaskLayers(mask);
    if (redirects !== undefined) {
      redirectMode(redirects);
    }
    return this.derive(
      ({ builder, meta }) => {
        if (layers.length > 0) {
          builder.request.masking = [...(builder.request.masking ?? []), ...layers];
        }
        if (redirects !== undefined) {
          meta.options({ redirects });
        }
        if (keepCredentials !== undefined) {
          meta.options({ keepCredentials });
        }
        if (baseUrl !== undefined) {
          builder.url(baseUrl);
        }
        for (const [name, value] of Object.entries(headers ?? {})) {
          if (value !== undefined) {
            builder.header(name, value as never);
          }
        }
        if (timeout !== undefined) {
          meta.timeout(timeout);
        }
        if (retry !== undefined) {
          meta.retry(retry);
        }
        if (parseAs !== undefined) {
          meta.parseAs(parseAs);
        }
        if (tracing !== undefined) {
          meta.tracing(tracing);
        }
      },
      {
        ...(transport ? { transport } : {}),
        ...(spec !== undefined ? { spec: specOf(spec) } : {}),
        lifetimes,
      }
    );
  }

  /**
   * Registers a plugin for every client that {@link HTTP.create} builds from now on; clients already built are
   * unaffected.
   *
   * @example
   * ```ts
   * HTTP.registerSharedPlugin({
   *   name: "trace",
   *   onRequest: ({ request }) => {
   *     request.headers["x-trace"] = "cafe";
   *   },
   * });
   * ```
   */
  static registerSharedPlugin(plugin: HTTPPlugin): void {
    this.sharedPlugins = [...this.sharedPlugins, plugin];
  }

  /**
   * Replaces the registry of shared plugins used by {@link HTTP.create}; clients already built keep what they had.
   *
   * @example
   * ```ts
   * HTTP.setSharedPlugins([]); // for example, after a test that registered one
   * ```
   */
  static setSharedPlugins(plugins: readonly HTTPPlugin[]): void {
    this.sharedPlugins = [...plugins];
  }

  /**
   * Returns a copy of the registry of shared plugins used by {@link HTTP.create}.
   *
   * @example
   * ```ts
   * const names = HTTP.getSharedPlugins().map((plugin) => plugin.name);
   * ```
   */
  static getSharedPlugins(): readonly HTTPPlugin[] {
    return [...this.sharedPlugins];
  }

  /**
   * Adds a plugin to this client, changing it in place, and returns it.
   *
   * It runs for requests of this client and of clients derived from it after this call. A client this one was
   * derived from, and clients derived earlier, do not get it. Use {@link HTTP.plugin} to leave this client
   * unchanged.
   *
   * @example
   * ```ts
   * http.use({ name: "count", onSettled: ({ exchange }) => console.log(exchange.attempt) });
   * ```
   */
  use(plugin: HTTPPlugin) {
    this.sharedPlugins = [...this.sharedPlugins, plugin];
    return this;
  }

  /**
   * A derived client with one more plugin; this client is unchanged.
   *
   * @example
   * ```ts
   * const noisy = http.plugin({ name: "log", onRequest: ({ request }) => console.log(request.fullUrl) });
   * ```
   */
  plugin(plugin: HTTPPlugin) {
    return this.derive(({ plugins }) => {
      plugins.push(plugin);
    });
  }

  /**
   * Changes the transport of this client in place, and returns it. Clients already derived from it keep the old one;
   * use {@link HTTP.withTransport} to leave this client unchanged.
   *
   * @example
   * ```ts
   * http.useTransport({
   *   send: async () => ({ status: 200, statusText: "OK", headers: {}, data: null as never }),
   * });
   * ```
   */
  useTransport(transport: HTTPTransport) {
    this.transport = transport;
    return this;
  }

  /**
   * A derived client that sends through another transport; this client is unchanged.
   *
   * @example
   * ```ts
   * const offline = http.withTransport({
   *   send: async () => ({ status: 503, statusText: "Unavailable", headers: {}, data: null as never }),
   * });
   * ```
   */
  withTransport(transport: HTTPTransport) {
    return this.derive(undefined, { transport });
  }

  /**
   * A derived client that matches its calls against an OpenAPI `spec` (`null` removes the inherited one). `spec` is
   * a spec object or the name the config gives it in `openapi.specs`, as for {@link HTTPClientConfig.spec}; a name
   * the config does not have is `AM4112`.
   *
   * @example
   * ```ts
   * const orders = http.withSpec("orders");
   * ```
   */
  withSpec(spec: HttpSpec | string | null) {
    return this.derive(undefined, { spec: specOf(spec) });
  }

  /**
   * The OpenAPI spec of this client, if it has one. A spec given by name is `undefined` until a call (or
   * {@link HTTP.resolveSpec}) has loaded it.
   *
   * @example
   * ```ts
   * const known = http.getSpec()?.operations?.map((operation) => operation.id);
   * ```
   */
  getSpec(): HttpSpec | undefined {
    return typeof this.spec === "string" ? loadedNamedSpec(this.spec) : this.spec;
  }

  /**
   * The name this client's spec was given by (`spec: "orders"`), loaded or not; `undefined` for a spec object or none.
   *
   * @example
   * ```ts
   * const name = http.withSpec("orders").getSpecName(); // "orders"
   * ```
   */
  getSpecName(): string | undefined {
    return typeof this.spec === "string" ? this.spec : undefined;
  }

  /**
   * The OpenAPI spec of this client, loading it first when it was given by name (the file is read once per process).
   * Resolves to `undefined` for a client with no spec. Calls do this themselves; use it to read the spec before the
   * first.
   *
   * @example
   * ```ts
   * const spec = await http.resolveSpec();
   * ```
   */
  async resolveSpec(): Promise<HttpSpec | undefined> {
    return typeof this.spec === "string" ? resolveNamedSpec(this.spec) : this.spec;
  }

  /**
   * Sets the base URL of this client in place, and returns it: despite having no `shared` prefix it mutates. Use
   * `with({ baseUrl })` for a new client.
   *
   * @example
   * ```ts
   * http.url("https://cafe.test/api");
   * ```
   */
  url(url: string) {
    this.builder.url(url);
    return this;
  }

  /**
   * Merges transport options into this client in place, and returns it; an `undefined` value removes a key. Clients
   * derived afterwards inherit them, ones derived earlier do not. The merge is shallow, so `headers` here replaces
   * earlier option `headers`. {@link HTTP.withOptions} is the variant that derives a client.
   *
   * @example
   * ```ts
   * http.sharedOptions({ redirects: "manual" });
   * ```
   */
  sharedOptions(options: HTTPAdditionalOptions<unknown>) {
    this.builder.ownOptionHeaders(options);
    this.meta.options(options);
    return this;
  }

  /**
   * A derived client with transport options merged in, as {@link HTTP.sharedOptions} does; this client is unchanged.
   *
   * @example
   * ```ts
   * const uncached = http.withOptions({ cache: "no-store" });
   * ```
   */
  withOptions(options: HTTPAdditionalOptions<unknown>) {
    return this.derive(({ builder, meta }) => {
      builder.ownOptionHeaders(options);
      meta.options(options);
    });
  }

  /**
   * A derived client that follows redirects (`"follow"`, recording each hop on `response.redirects`) or returns a
   * 3xx as the response (`"manual"`), so a check can assert the redirect itself. Anything else is `AM4114`.
   *
   * @example
   * ```ts
   * const res = await http.route("orders", 7, "receipt").redirects("manual").get();
   * res.expect(302);
   * ```
   */
  redirects(mode: RedirectMode) {
    redirectMode(mode);
    return this.derive(({ meta }) => {
      meta.options({ redirects: mode });
    });
  }

  /**
   * A derived client that sends its credentials to whatever origin it is pointed at (`true`, the default argument), or
   * only to its base URL's (`false`, which is how a client starts). See {@link HTTPClientConfig.keepCredentials}.
   *
   * @example
   * ```ts
   * const upload = http.with({ baseUrl: "https://files.cafe.test" }).keepCredentials();
   * ```
   */
  keepCredentials(keep = true) {
    return this.derive(({ meta }) => {
      meta.options({ keepCredentials: keep });
    });
  }

  /**
   * A derived client with a scope (or list of scopes) of masking by name added to the inherited ones: names to mask,
   * names to `reveal` that the config's `reporting.mask` or an earlier scope masks, and rules with `where` for
   * particular operations. It changes what is recorded, not what is sent or received; a masked name is also withheld
   * from another origin like a credential. A client cannot `reveal` a built-in credential name (`AM4114`): only the
   * `mask` of one request can. See {@link HTTPClientConfig.mask}.
   *
   * @example
   * ```ts
   * const admin = http.mask({ fields: ["**.password"], query: ["loyalty_code"] });
   * ```
   */
  mask(scope: MaskOption) {
    const layers = clientMaskLayers(scope);
    return this.derive(({ builder }) => {
      builder.request.masking = [...(builder.request.masking ?? []), ...layers];
    });
  }

  /**
   * Sets the abort signal of this client in place, and returns it; `null` removes it. Clients derived afterwards
   * inherit it. It adds to the client's lifetime `signal` and timeout. {@link HTTP.abortSignal} is the variant that
   * derives.
   *
   * @example
   * ```ts
   * const closing = new AbortController();
   * http.sharedAbortSignal(closing.signal);
   * ```
   */
  sharedAbortSignal(signal: AbortSignal | null) {
    this.meta.options({ signal: signal ?? undefined });
    return this;
  }

  /**
   * A derived client whose calls abort with the given signal (`null` removes an inherited one, but not the lifetime
   * `signal` of the client's config). An aborted call is not retried.
   *
   * @example
   * ```ts
   * const controller = new AbortController();
   * await http.abortSignal(controller.signal).route("menu").get();
   * ```
   */
  abortSignal(signal: AbortSignal | null) {
    return this.derive(({ meta }) => {
      meta.options({ signal: signal ?? undefined });
    });
  }

  /**
   * Sets the retry policy of this client in place, and returns it; `null` removes it. Clients derived afterwards
   * inherit it. {@link HTTP.retry} is the variant that derives, and describes what is retried.
   *
   * @example
   * ```ts
   * http.sharedRetry({ attempts: 2 });
   * ```
   */
  sharedRetry(options: HTTPRetryOptions | null) {
    this.meta.retry(options);
    return this;
  }

  /**
   * A derived client that re-sends a failed call: `attempts` is the number of retries, so `2` means up to three
   * requests. `null` removes an inherited policy.
   *
   * Without `retryOn`, a transport failure (including a timeout) is retried, and so is a 5xx that made the call throw.
   * A 5xx does not throw unless {@link HTTP.throwOnServerError} is on (or its body fails a schema), so by default an
   * answer of 503 is returned, not retried. A call cancelled by its signal is never retried.
   *
   * @example
   * ```ts
   * const patient = http.throwOnServerError(true).retry({ attempts: 2, delay: 200, backoff: "exponential" });
   * ```
   */
  retry(options: HTTPRetryOptions | null) {
    return this.derive(({ meta }) => {
      meta.retry(options);
    });
  }

  /**
   * Turns raw streaming on or off for this client in place, and returns it. The returned type does not change, so
   * `data` stays typed as before although it is the raw stream; {@link HTTP.streamResponse} types it correctly.
   *
   * @example
   * ```ts
   * http.sharedStreamResponse(true);
   * ```
   */
  sharedStreamResponse(enabled: boolean) {
    this.meta.streamResponse(enabled);
    return this;
  }

  /**
   * A derived client whose responses carry the transport's raw body stream (`true`), never parsed or validated, or
   * read the body as usual (`false`).
   *
   * @example
   * ```ts
   * const download = http.route("export").streamResponse(true);
   * ```
   */
  streamResponse(enabled: true): HTTP<StreamedResponse, TMissing>;
  streamResponse(enabled: false): HTTP<TResult, TMissing>;
  streamResponse(enabled: boolean): HTTP<TResult | StreamedResponse, TMissing>;
  streamResponse(enabled: boolean): unknown {
    return this.derive(({ meta }) => {
      meta.streamResponse(enabled);
    });
  }

  /**
   * A derived client that streams, the same as `streamResponse(true)`: `data` is typed `unknown` whatever
   * `.returns(...)` said, and `.returns({ ... })` cannot be combined with it (`AM4109`).
   *
   * @example
   * ```ts
   * const res = await http.route("export").asStream().get();
   * ```
   */
  asStream(): HTTP<StreamedResponse, TMissing> {
    return this.streamResponse(true);
  }

  /**
   * Sends a GET with the body left as the raw stream; this client is not changed.
   *
   * @example
   * ```ts
   * const res = await http.route("export").stream<ReadableStream<Uint8Array>>();
   * ```
   */
  stream<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>> {
    return (this as unknown as HTTP).streamResponse(true).execute<TResponse>("GET", options);
  }

  /**
   * Sets the per-attempt timeout in milliseconds of this client in place, and returns it; `null` removes it. Clients
   * derived afterwards inherit it. {@link HTTP.timeout} is the variant that derives.
   *
   * @example
   * ```ts
   * http.sharedTimeout(5_000);
   * ```
   */
  sharedTimeout(duration: number | null) {
    this.meta.timeout(duration);
    return this;
  }

  /**
   * A derived client that aborts each attempt after `duration` milliseconds; `null`, or zero or less, means no timeout.
   * A timed out call fails with `HTTPTransportError`.
   *
   * @example
   * ```ts
   * await http.timeout(500).route("menu").get();
   * ```
   */
  timeout(duration: number | null) {
    return this.derive(({ meta }) => {
      meta.timeout(duration);
    });
  }

  /**
   * Makes a response whose status has no schema fail the call, changing this client in place, and returns it (there
   * is no `shared` prefix, but it mutates).
   *
   * @deprecated Use `.returns({ ... })`, which both validates and types the response (decision D-26). A response with a
   * status `.returns` does not describe is the catch-all `HTTPResponse<unknown>`, and this switch goes away with
   * `.schema(...)` before 1.0.
   *
   * @example
   * ```ts
   * http.requireSchema(true);
   * ```
   */
  requireSchema(required: boolean) {
    this.meta.requireSchema(required);
    return this;
  }

  /**
   * Returns a clone that reads response bodies as `kind` whatever their `Content-Type` says (D-163). A body is read by
   * its content type: JSON types are parsed, `text/*` and XML are strings, anything else is bytes (`Uint8Array`), and no
   * content type is a string (or bytes when it is not UTF-8). Use this for a server that sends the wrong type:
   *
   * ```ts
   * await http.route("legacy", "status").parseAs("json").get(); // JSON sent as text/plain
   * await http.route("report").parseAs("text").get();           // a JSON document, as the text it is
   * await http.route("export").parseAs("bytes").get();          // the raw bytes of anything
   * ```
   *
   * `"json"` fails with `AM4110` when a success (2xx) body is not JSON; on other statuses the body stays text. `null`
   * goes back to reading by the content type.
   *
   * @example
   * ```ts
   * await http.route("legacy", "status").parseAs("json").get();
   * ```
   */
  parseAs(kind: BodyKind | null) {
    return this.derive(({ meta }) => {
      meta.parseAs(kind);
    });
  }

  /**
   * Does what {@link HTTP.parseAs} does but changes this client in place, and returns it: requests made from it, and
   * from clients derived afterwards, inherit the setting.
   *
   * @example
   * ```ts
   * http.sharedParseAs("json");
   * ```
   */
  sharedParseAs(kind: BodyKind | null) {
    this.meta.parseAs(kind);
    return this;
  }

  /**
   * Appends path segments to this client's route in place, and returns it; clients derived earlier are unaffected.
   * {@link HTTP.route} is the variant that derives, and the one that types `{placeholders}`.
   *
   * @example
   * ```ts
   * http.sharedRoute("v1", "shops");
   * ```
   */
  sharedRoute(...segments: (string | number | boolean)[]) {
    this.builder.route(...segments);
    return this;
  }

  /**
   * Sends the request with a method chosen at run time, given in any case. Otherwise it behaves like
   * {@link HTTP.get} and the other verbs.
   *
   * @example
   * ```ts
   * const method: "GET" | "POST" = "POST";
   * const res = await http.route("orders").fetchWith(method);
   * ```
   */
  fetchWith(
    this: PathReady<TMissing>,
    method: HTTPMethod | Lowercase<HTTPMethod>,
    options?: HTTPAdditionalOptions<unknown>
  ): Promise<TResult>;
  /**
   * @deprecated The generic is a cast. Use `.returns({ 200: Schema })`, or `.returns<T>()` before the call (D-29).
   */
  fetchWith<TResponse>(
    this: PathReady<TMissing>,
    method: HTTPMethod | Lowercase<HTTPMethod>,
    options?: HTTPAdditionalOptions<unknown>
  ): Promise<HTTPResponse<TResponse>>;
  fetchWith(method: HTTPMethod | Lowercase<HTTPMethod>, options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    const normalized = String(method).trim().toUpperCase() as HTTPMethod;
    return this.execute(normalized, options);
  }

  /**
   * Returns a clone with additional path segments. A segment may hold `{placeholders}`, which `.path({ ... })` fills
   * (decision D-29): `.route("v1/jobs/{jobId}").path({ jobId })`. The compiler then refuses the verb until it has.
   *
   * @example
   * ```ts
   * const order = http.route("orders", "{orderId}").path({ orderId: 42 });
   * ```
   */
  route<P extends readonly (string | number | boolean)[]>(...segments: P): HTTP<TResult, TMissing | PathNames<P[number]>> {
    return this.derive<TResult, TMissing | PathNames<P[number]>>(({ builder }) => {
      builder.route(...segments);
    });
  }

  /**
   * Fills the `{placeholders}` of the route, each value written into the URL percent-encoded (`"a b/c"` becomes `a%20b%2Fc`):
   *
   * ```ts
   * const getJob = http.route("v1/admin/refunds/{jobId}").returns({ 200: JobResponse });   // a prefix
   * const res = await getJob.path({ jobId }).get();
   * ```
   *
   * The compiler checks the keys against the route: a missing, misspelt or extra key is an error, and the verbs are not
   * callable until every placeholder has a value. A route built from a `string` at run time can't be checked that way, so
   * the same mistakes fail when `.path` is called (AM4101 for a placeholder with no value, AM4102 for a key the route has no
   * placeholder for), or when the request is sent (AM4101).
   *
   * The request also takes the route as its template, `/v1/admin/refunds/{jobId}`, which the ledger records,
   * so exchanges are grouped by route rather than by the ids in them. It returns a new client.
   *
   * @example
   * ```ts
   * const res = await http.route("jobs/{jobId}").path({ jobId: "a b" }).get(); // /jobs/a%20b
   * ```
   */
  path(values: PathValues<TMissing>): HTTP<TResult, never> {
    return this.derive<TResult, never>(({ builder }) => {
      builder.fillPath(values);
    });
  }

  /** @internal Derives a client with a literal path. */
  [literalPathSymbol](path: string, options: { readonly replaceRoute?: boolean } = {}) {
    return this.derive(({ builder }) => {
      const request = builder.request;
      if (options.replaceRoute) request.route = [];
      else if (request.literalPathStart !== undefined) request.route = request.route.slice(0, request.literalPathStart);
      request.literalPathStart = request.route.length;
      request.route.push(...path.replace(/^\//, "").split("/"));
    });
  }

  /**
   * A derived client that records this route template (such as `/orders/{id}`) in the ledger. `.path({ ... })` does
   * this for a route written with `{placeholders}`, so it is for a route built some other way. It does not change
   * the URL.
   *
   * @example
   * ```ts
   * const order = http.route("orders", 42).template("/orders/{id}");
   * ```
   */
  template(pathTemplate: string) {
    return this.derive(({ builder }) => {
      builder.template(pathTemplate);
    });
  }

  /**
   * Sets how query arrays and objects are written for this client in place, and returns it; only the keys given change.
   * Clients derived earlier are unaffected. {@link HTTP.queryFormat} is the variant that derives.
   *
   * @example
   * ```ts
   * http.sharedQueryFormat({ arrayFormat: "comma" });
   * ```
   */
  sharedQueryFormat(options: QueryParamSerializationOptions) {
    this.builder.queryFormat(options);
    return this;
  }

  /**
   * A derived client with its own query serialisation; only the keys given change, and `serializer: null` removes a
   * custom one. By default arrays repeat the key and objects use `key[child]`.
   *
   * @example
   * ```ts
   * await http.queryFormat({ arrayFormat: "brackets" }).param("size", ["s", "m"]).get();
   * ```
   */
  queryFormat(options: QueryParamSerializationOptions) {
    return this.derive(({ builder }) => {
      builder.queryFormat(options);
    });
  }

  /**
   * Types and validates the response by status (decision D-26). Each key is a status (`200`) or a status class
   * (`"4xx"`, for every status of the class that has no schema of its own); each value is a Standard Schema, or a parser
   * shape `.schema(...)` takes. The request resolves with a union of responses, one member per status, so
   * `res.status === 202` narrows `res.data` to that status's schema:
   *
   * ```ts
   * const res = await http.route("v1", "jobs").data(body).returns({ 202: CreateJob, "4xx": Problem }).post();
   * if (res.status === 202) res.data.jobId;       // typed by CreateJob
   * const job = res.expect(202).data;             // or throw, and narrow
   * ```
   *
   * A body that does not match its status's schema fails the call with an `HTTPSchemaValidationError`. A status-class
   * schema accepts an empty body without validating it (gateways send empty 401 and 403 responses); a schema written
   * for one status still validates. A status with no schema resolves as `HTTPResponse<unknown>`.
   *
   * A later `.returns({ ... })` replaces the schemas of an earlier one (and any `.schema(...)` registered), so what the
   * response is typed as is what it is validated against. It returns a new client; the one it was called on is unchanged.
   *
   * @example
   * ```ts
   * const Order = { parse: (data: unknown) => data as { id: string } };
   * const res = await http.route("orders", 7).returns({ 200: Order }).get();
   * if (res.status === 200) res.data.id;
   * ```
   */
  returns<S extends ReturnsMap>(this: NotStreaming<TResult>, schemas: S): HTTP<Fixed<ResponsesOf<S>>, TMissing>;
  /**
   * The one visible cast (D-29): the response is `HTTPResponse<T>`, and nothing is validated. For a quick script, or a
   * suite on its way to `.returns({ ... })`. A request without `.returns(...)` resolves with `HTTPResponse<unknown>`.
   *
   * ```ts
   * const res = await http.route("menu", name).returns<MenuReply>().get();
   * ```
   */
  returns<T>(): HTTP<HTTPResponse<T>, TMissing>;
  returns(schemas?: ReturnsMap): unknown {
    return this.derive<HTTPResponse<unknown, number>>(({ meta }) => {
      if (schemas === undefined) {
        return;
      }
      // The map describes every response the request resolves with, so what an earlier call or `.schema(...)` registered
      // goes: the type and the validation are the same set.
      const described = new SchemaMap();
      meta.schemaMap(described);
      for (const [key, parser] of Object.entries(schemas ?? {})) {
        if (parser === undefined) {
          continue;
        }
        described.markDescribed();
        const statusClass = /^([1-5])xx$/.exec(key);
        if (statusClass) {
          meta.schemaClass(parser, Number(statusClass[1]) as 1 | 2 | 3 | 4 | 5);
          continue;
        }
        const status = /^\d{3}$/.test(key) ? Number(key) : 0;
        if (status < 100 || status > 599) {
          throw new HTTPBuilderError(
            "AM4105",
            `.returns({ ... }) takes a status (200) or a status class ("4xx") as each key, and "${key}" is neither.`
          );
        }
        meta.schema(parser, status as StatusCode);
      }
    });
  }

  /**
   * Registers a schema for statuses (or `{ from, to }` ranges) on this client in place, and returns it. It adds to the
   * schemas already there, including those of `.returns(...)`. Clients derived earlier are unaffected.
   *
   * @deprecated Use `.returns({ 200: Schema, "4xx": Problem })` on the request, which validates the same way and types
   * the response by status (decision D-26). `sharedSchema(...)` goes away with `.schema(...)` before 1.0.
   *
   * @example
   * ```ts
   * http.sharedSchema({ parse: (data: unknown) => data }, 200, 201);
   * ```
   */
  sharedSchema(parser: SchemaParser, ...codes: StatusCode[]): HTTP<HTTPResponse<unknown>, TMissing>;
  sharedSchema(
    parser: SchemaParser,
    ...ranges: { from: StatusCode; to: StatusCode }[]
  ): HTTP<HTTPResponse<unknown>, TMissing>;
  sharedSchema(
    parser: SchemaParser,
    ...args: (StatusCode | { from: StatusCode; to: StatusCode })[]
  ) {
    this.meta.schema(parser, ...(args as never[]));
    // A parser registered after `.returns(...)` is validated against, so the type the earlier call gave no longer holds.
    return this as unknown as HTTP<HTTPResponse<unknown>, TMissing>;
  }

  /**
   * A derived client that validates the given statuses (or `{ from, to }` ranges) with a schema; the response stays
   * typed `HTTPResponse<unknown>`.
   *
   * @deprecated Use `.returns({ 200: Schema, "4xx": Problem })`: the same validation, keyed by status, and the response
   * is typed by the schemas, discriminated by status (decision D-26).
   *
   * @example
   * ```ts
   * const checked = http.schema({ parse: (data: unknown) => data }, { from: 400, to: 499 });
   * ```
   */
  schema(parser: SchemaParser, ...codes: StatusCode[]): HTTP<HTTPResponse<unknown>, TMissing>;
  schema(
    parser: SchemaParser,
    ...ranges: { from: StatusCode; to: StatusCode }[]
  ): HTTP<HTTPResponse<unknown>, TMissing>;
  schema(
    parser: SchemaParser,
    ...args: (StatusCode | { from: StatusCode; to: StatusCode })[]
  ) {
    // Typed as `HTTPResponse<unknown>` whatever `.returns(...)` said before it: `.schema` does not type a response.
    return this.derive(({ meta }) => {
      meta.schema(parser, ...(args as never[]));
    }) as unknown as HTTP<HTTPResponse<unknown>, TMissing>;
  }

  /**
   * Transforms the resolved response into another shape.
   *
   * The response has already been parsed and schema-validated before the
   * transformer runs. This is a convenient way to project a response into
   * a domain model while keeping type inference on the return value.
   *
   * It returns a small wrapper with the verbs, `fetchWith` and `stream` only, not an `HTTP`.
   *
   * @example
   * ```ts
   * const status = await http.route("menu").transform((response) => response.status).get();
   * ```
   */
  transform<TResponse, TOutput>(
    transformer: (response: HTTPResponse<TResponse>) => TOutput | Promise<TOutput>
  ) {
    return new HTTPTransformClient<TResponse, TOutput>(this, transformer);
  }

  /**
   * Adds a query parameter to this client in place, and returns it; clients derived earlier are unaffected. Values
   * merge with what the parameter already has: lists are joined, objects merged, a single value replaces.
   * {@link HTTP.param} is the variant that derives.
   *
   * @example
   * ```ts
   * http.sharedParam("lang", "en");
   * ```
   */
  sharedParam(name: string, value: Record<string, unknown>): this;
  sharedParam(
    name: string,
    value: (string | number | boolean | null | undefined)[]
  ): this;
  sharedParam(name: string, ...value: (string | number | boolean)[]): this;
  sharedParam(name: string, value: unknown, ...rest: unknown[]) {
    this.builder.param(name, toParamValue(value, rest));
    return this;
  }

  /**
   * A derived client with a query parameter added. Several values make a list. A list joins an inherited list, an
   * object is merged into an inherited one, and a single value replaces what was there.
   *
   * @example
   * ```ts
   * const hot = http.param("tag", "hot", "seasonal");
   * ```
   */
  param(name: string, value: Record<string, unknown>): HTTP<TResult, TMissing>;
  param(
    name: string,
    value: (string | number | boolean | null | undefined)[]
  ): HTTP<TResult, TMissing>;
  param(name: string, ...value: (string | number | boolean)[]): HTTP<TResult, TMissing>;
  param(name: string, value: unknown, ...rest: unknown[]) {
    return this.derive(({ builder }) => {
      builder.param(name, toParamValue(value, rest));
    });
  }

  /**
   * Adds several query parameters to this client in place, as {@link HTTP.sharedParam} does, and returns it.
   *
   * @example
   * ```ts
   * http.sharedParams({ lang: "en", page: 1 });
   * ```
   */
  sharedParams(dict: Record<string, unknown>) {
    this.builder.params(dict);
    return this;
  }

  /**
   * A derived client with several query parameters added, as {@link HTTP.param} does; `undefined` removes one.
   *
   * @example
   * ```ts
   * await http.route("menu").params({ page: 2, limit: 10 }).get();
   * ```
   */
  params(dict: Record<string, unknown>) {
    return this.derive(({ builder }) => {
      builder.params(dict);
    });
  }

  /**
   * Sets the request body of this client in place, and returns it (`undefined` removes it); clients derived earlier are
   * unaffected. {@link HTTP.data} is the variant that derives.
   *
   * @example
   * ```ts
   * http.sharedData({ shop: "riverside" });
   * ```
   */
  sharedData<T>(data: T | undefined) {
    this.builder.data(data);
    return this;
  }

  /**
   * A derived client with a request body (`undefined` removes it). The default transport sends a plain object or
   * array as JSON, and strings, bytes, `Blob`, `FormData` and `URLSearchParams` as they are.
   *
   * @example
   * ```ts
   * await http.route("orders").data({ drink: "latte" }).post();
   * ```
   */
  data<T>(data: T | undefined) {
    return this.derive(({ builder }) => {
      builder.data(data);
    });
  }

  /**
   * Derives a client that sends exactly these bytes as the request body: no JSON encoding, no content type of its own,
   * nothing re-serialised. Use it to send a malformed or hand-built payload on purpose, for example to check how a
   * server answers a body that is not valid JSON. An explicit `.header("content-type", ...)` says what the bytes are.
   *
   * Takes a string, an `ArrayBuffer`, a typed array or a `Buffer`. Anything else is refused with AM4106: an object is
   * sent with `.data(...)`, which encodes it as JSON.
   *
   * @example
   * ```ts
   * // a truncated JSON body, sent as it is
   * type Problem = { title: string };
   * const res = await http.route("v1", "jobs").raw('{"batchSize":').returns<Problem>().post();
   * ```
   */
  raw(body: string | ArrayBuffer | ArrayBufferView): HTTP<TResult, TMissing> {
    if (!isRawBody(body)) {
      throw new HTTPBuilderError(
        "AM4106",
        `.raw(...) sends a string or bytes exactly as given, and was passed ${describeValue(body)}. To send an object as JSON, use .data(...).`
      );
    }
    return this.derive(({ builder }) => {
      builder.raw(body);
    }) as HTTP<TResult, TMissing>;
  }

  /**
   * Derives a client that sends a message the way an envelope delivers it: the envelope writes the body and the headers
   * of the POST, and the readable message (the payload and attributes you gave, with the id and time that were sent) is
   * kept on the request beside them, so a later reading of the exchange can show it. The message is written again each
   * time the request is sent, from your objects as they are then, and what is kept is a copy of exactly that. A header
   * set after it wins, as for any request, and so does a later `.data(...)` or `.raw(...)`, which replace the body and
   * drop the message.
   *
   * An object body is sent as JSON; text and bytes are sent exactly as the envelope wrote them.
   *
   * @example
   * ```ts
   * import { HTTP } from "@autometa/http";
   * import { debezium, nest, pubsubPush } from "@autometa/http/envelopes";
   * declare const http: HTTP;
   *
   * // a Debezium change inside a Pub/Sub push
   * const delivery = nest(pubsubPush({ subscription: "projects/p/subscriptions/menu" }), debezium());
   * await http.route("menu").message(delivery, { payload: { op: "c", source: { table: "menu" } } }).post();
   * ```
   */
  message<P>(envelope: Envelope<P>, message: Message<P>): HTTP<TResult, TMissing> {
    return this.derive(({ builder }) => {
      writeMessage(builder, envelope, message);
    }) as HTTP<TResult, TMissing>;
  }

  /**
   * Sets a header on this client in place, and returns it; clients derived earlier are unaffected. A function is called
   * before each attempt, and `null` removes the header. Names ignore case. {@link HTTP.header} is the variant that
   * derives.
   *
   * @example
   * ```ts
   * let token = "first";
   * http.sharedHeader("x-token", () => token);
   * ```
   */
  sharedHeader(
    name: string,
    value:
      | string
      | number
      | boolean
      | null
      | (string | number | boolean)[]
      | (() => HeaderPrimitive | Promise<HeaderPrimitive>)
  ) {
    this.builder.header(name, value);
    return this;
  }

  /**
   * A derived client with a header set. A function is called before each attempt (it may be async), a list is joined
   * with commas, and `null` removes the header. Names ignore case.
   *
   * @example
   * ```ts
   * await http.header("accept-language", "en").route("menu").get();
   * ```
   */
  header(
    name: string,
    value:
      | string
      | number
      | boolean
      | null
      | (string | number | boolean)[]
      | (() => HeaderPrimitive | Promise<HeaderPrimitive>)
  ) {
    return this.derive(({ builder }) => {
      builder.header(name, value);
    });
  }

  /**
   * A derived client that does not send `name`, though this one does; this client is unchanged.
   *
   * @example
   * ```ts
   * await http.withoutHeader("x-api-key").route("menu").get();
   * ```
   */
  withoutHeader(name: string) {
    return this.derive(({ builder }) => {
      builder.header(name, null);
    });
  }

  /**
   * Sets several headers on this client in place, as {@link HTTP.sharedHeader} does, and returns it.
   *
   * @example
   * ```ts
   * http.sharedHeaders({ "x-shop": "riverside", "x-till": 3 });
   * ```
   */
  sharedHeaders(dict: Record<string, HeaderPrimitive | HeaderPrimitive[]>) {
    this.builder.headers(dict);
    return this;
  }

  /**
   * A derived client with several headers set, as {@link HTTP.header} does; this client is unchanged.
   *
   * @example
   * ```ts
   * const till = http.headers({ "x-shop": "riverside", "x-till": 3 });
   * ```
   */
  headers(dict: Record<string, HeaderPrimitive | HeaderPrimitive[]>) {
    return this.derive(({ builder }) => {
      builder.headers(dict);
    });
  }

  /**
   * Adds a hook on this client in place, run before each attempt is sent, and returns the client. `description`
   * names it if it throws. Clients derived earlier are unaffected.
   *
   * @example
   * ```ts
   * http.sharedOnSend("stamp the time", (request) => {
   *   request.headers["x-sent-at"] = new Date().toISOString();
   * });
   * ```
   */
  sharedOnSend(description: string, hook: RequestHook) {
    this.meta.onBeforeSend(description, hook);
    return this;
  }

  /**
   * A derived client with a hook run before each attempt is sent; `description` names it if it throws.
   *
   * @example
   * ```ts
   * const traced = http.onSend("log the url", (request) => console.log(request.fullUrl));
   * ```
   */
  onSend(description: string, hook: RequestHook) {
    return this.derive(({ meta }) => {
      meta.onBeforeSend(description, hook);
    });
  }

  /**
   * Adds a hook on this client in place, run for each response before schema validation, and returns the client. A hook
   * that throws fails the call. Clients derived earlier are unaffected.
   *
   * @example
   * ```ts
   * http.sharedOnReceive("log the status", (response) => console.log(response.status));
   * ```
   */
  sharedOnReceive(description: string, hook: ResponseHook<unknown>) {
    this.meta.onReceiveResponse(description, hook);
    return this;
  }

  /**
   * A derived client with a hook run for each response before schema validation; a hook that throws fails the call.
   *
   * @example
   * ```ts
   * const watched = http.onReceive("log the status", (response) => console.log(response.status));
   * ```
   */
  onReceive(description: string, hook: ResponseHook<unknown>) {
    return this.derive(({ meta }) => {
      meta.onReceiveResponse(description, hook);
    });
  }

  /**
   * Sets on this client, in place, whether a status of 500 or above throws, and returns it. Clients derived earlier are
   * unaffected. It is off unless set.
   *
   * @example
   * ```ts
   * http.sharedThrowOnServerError(true);
   * ```
   */
  sharedThrowOnServerError(value: boolean) {
    this.meta.throwOnServerError(value);
    return this;
  }

  /**
   * A derived client that throws an `HTTPError` for a status of 500 or above (off unless set), or resolves it like any
   * other.
   *
   * @example
   * ```ts
   * await http.throwOnServerError(true).route("menu").get();
   * ```
   */
  throwOnServerError(value: boolean) {
    return this.derive(({ meta }) => {
      meta.throwOnServerError(value);
    });
  }

  /**
   * Sends a GET request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").get();
   * ```
   */
  get(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  get<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  get(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("GET", options);
  }

  /**
   * Sends a POST request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").data({ drink: "latte" }).post();
   * ```
   */
  post(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  post<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  post(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("POST", options);
  }

  /**
   * Sends a PUT request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").data({ drink: "latte" }).put();
   * ```
   */
  put(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  put<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  put(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("PUT", options);
  }

  /**
   * Sends a PATCH request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").data({ drink: "latte" }).patch();
   * ```
   */
  patch(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  patch<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  patch(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("PATCH", options);
  }

  /**
   * Sends a QUERY request: the safe, idempotent method that carries a request body (IETF httpbis "The HTTP QUERY
   * Method"), for a search too large or too structured for a query string. The body goes in with `.data(...)`. The
   * response is typed by `.returns(...)`, and `HTTPResponse<unknown>` without it.
   *
   * @example
   * ```ts
   * const res = await http.route("orders", "search").data({ drink: "latte" }).query();
   * ```
   */
  query(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  query<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  query(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("QUERY", options);
  }

  /**
   * Sends a DELETE request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").delete();
   * ```
   */
  delete(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  delete<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  delete(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("DELETE", options);
  }

  /**
   * Sends a HEAD request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").head();
   * ```
   */
  head(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  head<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  head(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("HEAD", options);
  }

  /**
   * Sends an OPTIONS request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").options();
   * ```
   */
  options(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  options<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  options(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("OPTIONS", options);
  }

  /**
   * Sends a TRACE request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").trace();
   * ```
   */
  trace(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  trace<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  trace(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("TRACE", options);
  }

  /**
   * Sends a CONNECT request with what the chain has set up. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it. Any status resolves unless `throwOnServerError` or a schema says otherwise.
   *
   * @example
   * ```ts
   * const res = await http.route("orders").connect();
   * ```
   */
  connect(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<TResult>;
  /**
   * @deprecated The generic on the verb is a cast. Describe the response with `.returns({ 200: Schema })`, or cast
   * visibly with `.returns<T>()` before the verb (decision D-29). It keeps working until it is removed.
   */
  connect<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>>;
  connect(options?: HTTPAdditionalOptions<unknown>): Promise<unknown> {
    return this.execute("CONNECT", options);
  }

  /**
   * Re-sends the same request until `until(response)` returns `true`, then
   * resolves with that response. Unlike {@link HTTP.retry}, which only re-sends
   * when a request throws, polling is driven by the response itself (for example
   * a job status in the body), and waits a fixed `interval` between requests.
   *
   * At least one of `timeout` (overall, milliseconds or a string such as
   * `'30s'`) or `attempts` (max requests) is required. The budget and the waits
   * come from the same retry core as `ensure.eventually`. When the budget is exhausted an {@link HTTPPollTimeoutError} is
   * thrown with the last response attached. Errors thrown by an individual
   * request (after any configured `retry` policy) or by `until` are propagated
   * unchanged.
   *
   * The response is typed by `.returns(...)`, and `until` is given that type, so it narrows by status:
   *
   * @example
   * ```ts
   * const Job = { parse: (data: unknown) => data as { status: string } };
   * const done = await http
   *   .route("jobs", 7)
   *   .returns({ 200: Job })
   *   .poll({
   *     until: (res) => res.status === 200 && res.data.status !== "running",
   *     interval: 500,
   *     timeout: 30_000,
   *   });
   * ```
   */
  poll(this: PathReady<TMissing>, options: HTTPPollOptionsOf<TResult>): Promise<TResult>;
  /**
   * @deprecated The generic is a cast. Describe the response with `.returns({ 200: Schema })` (or cast visibly with
   * `.returns<T>()`) and call `.poll({ ... })` without it (decision D-29). It keeps working until it is removed.
   */
  poll<TResponse>(this: PathReady<TMissing>, options: HTTPPollOptions<TResponse>): Promise<HTTPResponse<TResponse>>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async poll(options: HTTPPollOptionsOf<any>): Promise<unknown> {
    const { until, timeout, attempts, interval, method = "GET", requestOptions } = options;

    let last: HTTPResponse<unknown> | undefined;
    try {
      // The budget, the waits and the "never sleep past the deadline" rule are the generic
      // retry core's, shared with ensure.eventually.
      const result = await pollUntil<HTTPResponse<unknown>>(
        async ({ attempt, elapsed }) => {
          const response = await this.execute<unknown>(method, requestOptions);
          last = response;
          const done = await until(response, { attempt, elapsedMs: elapsed() });
          return done ? { done: true, value: response } : { done: false };
        },
        {
          name: "HTTP.poll",
          invalid: (message) => new AutomationError(message),
          ...(timeout !== undefined ? { timeout } : {}),
          ...(attempts !== undefined ? { attempts } : {}),
          ...(interval !== undefined ? { interval } : {}),
        }
      );

      if (result.done) {
        return result.value;
      }
      const response = last as HTTPResponse<unknown>;
      throw new HTTPPollTimeoutError(response.request, response, {
        attempts: result.attempts,
        elapsedMs: result.elapsedMs,
        reason: result.reason === "attempts" ? "attempts" : "timeout",
      });
    } catch (error) {
      // The last response is not handed over either.
      releaseBody(last?.data);
      throw error;
    }
  }

  /**
   * Sends the request with the given method; every verb ends here. It is not `async`, so that importing a step file
   * under introspection is refused (`AM1108`) by the call itself. Prefer a verb or {@link HTTP.fetchWith}.
   *
   * @internal
   *
   * @example
   * ```ts
   * const res = await http.route("menu").execute("GET");
   * ```
   */
  execute<TResponse>(method: HTTPMethod, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>> {
    refuseDuringIntrospection(
      `Sending an HTTP ${method} request`,
      "Send requests from a hook or a step, not while a step file is imported."
    );
    return this.dispatch<TResponse>(method, options);
  }

  private async dispatch<TResponse>(
    method: HTTPMethod,
    options?: HTTPAdditionalOptions<unknown>
  ) {
    // A spec given by name is loaded before the first call and kept: a call is asynchronous, a client's construction is not.
    const spec = typeof this.spec === "string" ? await resolveNamedSpec(this.spec) : this.spec;
    const call: CallState = { key: {}, spec, attempt: 0, settled: false };
    try {
      return await this.dispatchAttempts<TResponse>(method, options, call);
    } catch (error) {
      try {
        // However the call ended (a plugin threw, a retry callback rejected, the caller cancelled
        // during the backoff, a header factory failed on a retry), plugins that saw it start hear that
        // it is over, with the attempts actually sent and the last response that arrived.
        const { last } = call;
        if (last && !call.settled) {
          call.settled = true;
          await this.runSettledPlugins({
            request: last.request,
            options: last.options,
            exchange: { key: call.key, attempt: call.attempt, ...(call.spec ? { spec: call.spec } : {}) },
            error,
            ...traceOfCall(call),
            ...(last.response ? { response: last.response } : {}),
          });
        }
        throw error;
      } finally {
        // No response is handed over, so a streamed body nobody else can reach is let go of, after the plugins saw it.
        releaseBody(call.last?.response?.data);
      }
    }
  }

  private async dispatchAttempts<TResponse>(
    method: HTTPMethod,
    options: HTTPAdditionalOptions<unknown> | undefined,
    call: CallState
  ) {
    const baseBuilder = this.builder.clone().method(method);
    refuseUnfilledPlaceholders(baseBuilder.request);
    const meta = this.meta.derive().build();
    if (meta.streamResponse && meta.schemas.describesResponses) {
      throw new HTTPBuilderError(
        "AM4109",
        ".returns({ ... }) validates a body, and a streamed body is not read, so they cannot be combined. " +
          "Drop .asStream() / .streamResponse(true), or drop .returns({ ... }) (.returns<T>() validates nothing and is fine)."
      );
    }
    // `mask` and `keepCredentials` are Autometa's: neither reaches the transport. `redirects` is checked before anything is sent.
    const {
      mask: requestMask,
      keepCredentials: requestKeep,
      ...sendable
    } = (options ?? {}) as HTTPAdditionalOptions<unknown> & { mask?: unknown; keepCredentials?: unknown };
    const requestLayers = requestMaskLayers(requestMask);
    const { keepCredentials: clientKeep, ...clientOptions } = meta.options;
    const keepCredentials = (requestKeep ?? clientKeep) === true;
    const baseOptions = mergeOptions(clientOptions, sendable);
    if ("redirects" in baseOptions && baseOptions.redirects !== undefined) {
      redirectMode(baseOptions.redirects);
    }
    if (meta.streamResponse) {
      (baseOptions as Record<string, unknown>).streamResponse = true;
    }
    const retryPolicy = meta.retry;
    const maxRetries = retryPolicy?.attempts ?? 0;

    for (let retriesUsed = 0; ; ) {
      const attemptBuilder = baseBuilder.clone();
      await attemptBuilder.resolveDynamicHeaders();
      // The send boundary of a message: the body, the headers and the record of them come from this one reading.
      writeAsSent(attemptBuilder);
      const request = attemptBuilder.build();
      request.method = method;
      if (requestLayers.length > 0) {
        request.masking = [...(request.masking ?? []), ...requestLayers];
      }
      // A rule that is for an operation needs the operationId the spec gives this request.
      if (call.spec && needsOperation(request.masking)) {
        const operationId = matchOperation(call.spec, method, request)?.operationId;
        if (operationId !== undefined) {
          request.operationId = operationId;
        }
      }

      const attemptOptions = {
        ...baseOptions,
      } as HTTPAdditionalOptions<unknown> & { signal?: AbortSignal };

      let timeoutController: AbortController | undefined;
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

      if (typeof meta.timeoutMs === "number" && meta.timeoutMs > 0) {
        const setup = createTimeoutController(meta.timeoutMs);
        timeoutController = setup.controller;
        timeoutHandle = setup.timer;
      }

      const existingSignal = attemptOptions.signal;
      const signals: AbortSignal[] = [];
      if (existingSignal) {
        signals.push(existingSignal);
      }
      signals.push(...this.lifetimes);
      // What the caller (or the client's lifetime) can cancel: unlike the timeout, an abort of these is final, so it is
      // neither retried nor waited out during a backoff.
      const callerSignals = [...signals];
      if (timeoutController) {
        signals.push(timeoutController.signal);
      }

      // The transport is given a signal of this call's own, never a source: `fetch` keeps the listener it adds, which on a
      // signal that outlives the call (a worker's lifetime) is one more for every request.
      const combinedSignal = combineAbortSignals(signals);
      attemptOptions.signal = combinedSignal.signal;

      if (combinedSignal.signal.aborted) {
        const reason = (combinedSignal.signal.reason as unknown) ?? createAbortError();
        throw new HTTPTransportError(request, reason);
      }

      // Before the plugins and hooks, so that one that signs the request signs the trace headers too.
      const scenario = currentLedgerContext();
      const traced = startRequestTrace({
        enabled: meta.tracing,
        scope: scenario?.attempt ?? scenario?.pickle,
        call: call.key,
        headers: request.headers,
        overrides: sendable["headers"],
        ...(scenario?.pickle?.name === undefined
          ? {}
          : { scenario: { name: scenario.pickle.name, ...(scenario.pickle.uri ? { uri: scenario.pickle.uri } : {}) } }),
      });
      // `call.key` is the same for every attempt, so a plugin can tell the attempts of one call
      // from two calls.
      const exchange = {
        key: call.key,
        attempt: retriesUsed + 1,
        ...(call.spec ? { spec: call.spec } : {}),
        ...(traced ? { trace: traced } : {}),
      };

      const written = writtenBy(request, attemptOptions);
      const requestContext: HTTPRequestContext = {
        request,
        options: attemptOptions,
        exchange,
      };

      call.attempt = exchange.attempt;
      call.last = { request, options: attemptOptions };

      let response: HTTPResponse<unknown> | undefined;
      // The body as the transport gave it: a stream is still being received after the attempt ends.
      let received: unknown;
      // This attempt's span, when the run exports them, and when the server answered.
      let endSpan: ReturnType<typeof startRequestSpan>;
      let answeredAt: number | undefined;
      let settledResponse: HTTPResponse<TResponse>;

      try {
        await this.runRequestPlugins(requestContext);
        await this.runOnSendHooks(meta, request);
        // After every plugin and hook, so what one of them added is judged too.
        if (!keepCredentials) {
          withholdCredentials(request, attemptOptions, {
            written,
            owners: attemptBuilder.credentialOwners(),
            callHeaders: sendable["headers"],
          });
        }
        // Read after every plugin and hook, so the record holds what the server gets.
        const traceparent = traced ? sentTraceparent(request.headers, sendable["headers"]) : undefined;
        const wire = traceparent === undefined ? undefined : parseTraceparent(traceparent);
        if (wire) {
          call.trace ??= { traceId: wire.traceId, sampled: wire.sampled, startMs: performance.timeOrigin + performance.now(), spanIds: [] };
          call.trace.spanIds.push(wire.spanId);
        }
        // Only when what is sent is what Autometa made: a plugin or the suite may have put its own `traceparent` there.
        if (traced && wire?.spanId === traced.spanId) {
          endSpan = startRequestSpan({
            scope: scenario?.attempt ?? scenario?.pickle,
            context: traced,
            method,
            url: () => request.fullUrl,
            template: () => (call.spec ? matchOperation(call.spec, method, request)?.template : undefined) ?? request.template,
          });
        }
        // While it is being sent, an instrumentation of the suite's own cannot add a second `traceparent` under it.
        const release = traceparent === undefined ? undefined : keepTraceparent(traceparent);
        let raw;
        try {
          raw = await this.transport
            .send(request, attemptOptions)
            .catch((cause) => {
              throw new HTTPTransportError(request, cause);
            });
        } finally {
          release?.();
        }

        answeredAt = Date.now();
        received = raw.data;
        response = this.buildResponse(raw, request);
        call.last.response = response;
        const isStreaming = meta.streamResponse;
        if (!isStreaming) {
          response.data = transformResponse(response.data, {
            status: response.status,
            method,
            headers: response.headers,
            parseAs: meta.parseAs,
          });
          await this.runParsedPlugins({ request, response, options: attemptOptions, exchange });
        }

        if (meta.throwOnServerError && response.status >= 500) {
          throw new HTTPServerError(request, response);
        }

        await this.runOnReceiveHooks(meta, response);

        let validated: HTTPResponse<TResponse>;
        if (meta.streamResponse) {
          validated = response as HTTPResponse<TResponse>;
        } else {
          try {
            validated = this.validateResponse<TResponse>(response, meta);
          } catch (cause) {
            throw new HTTPSchemaValidationError(request, response, cause, nonJsonNote(response));
          }
        }

        await this.runResponsePlugins({
          request,
          response: validated,
          options: attemptOptions,
          exchange,
        });

        settledResponse = validated;
        endSpan?.({ status: validated.status, ...(answeredAt === undefined ? {} : { endMs: answeredAt }) });
      } catch (thrown) {
        // Now, before the retry's backoff.
        endSpan?.({
          ...(response ? { status: response.status } : {}),
          ...(answeredAt === undefined ? {} : { endMs: answeredAt }),
          error: thrown,
        });
        const normalized = thrown instanceof HTTPError ? thrown : (thrown as unknown);
        const retryAttempt = retriesUsed + 1;
        const policy = retryPolicy;
        let canRetry = false;
        if (policy !== undefined && !callerSignals.some((signal) => signal.aborted) && retryAttempt <= maxRetries) {
          // A `retryOn` callback that never settles must not hold a call whose client or caller has given up.
          const watch = watchAbort(callerSignals);
          try {
            const verdict = await Promise.race([
              this.shouldRetryRequest(normalized, policy, retryAttempt, request),
              watch.aborted.then(() => false),
            ]);
            canRetry = verdict === true;
          } finally {
            watch.stop();
          }
        }

        if (!canRetry || policy === undefined) {
          await this.runErrorPlugins({
            request,
            options: attemptOptions,
            error: normalized,
            exchange,
          });
          throw normalized;
        }

        // This attempt's response is never handed over.
        releaseBody(response?.data);
        retriesUsed += 1;
        const cancelled = await this.delayRetry(retryAttempt, policy, callerSignals);
        if (cancelled) {
          const stopped = new HTTPTransportError(request, cancelled.reason ?? createAbortError());
          await this.runErrorPlugins({ request, options: attemptOptions, error: stopped, exchange });
          throw stopped;
        }
        continue;
      } finally {
        if (timeoutHandle !== undefined) {
          clearTimeout(timeoutHandle);
        }
        // A streamed body keeps the link until it is read or let go of, so that an abort still ends the reading.
        whenBodyDone(received, combinedSignal.dispose);
      }

      // Reached only when the attempt succeeded. Outside the `try`, so a plugin that throws from
      // `onSettled` fails the call instead of being mistaken for a failed attempt and retried.
      call.settled = true;
      await this.runSettledPlugins({
        request,
        options: attemptOptions,
        response: settledResponse,
        exchange,
        ...traceOfCall(call),
      });
      return settledResponse;
    }
  }

  private async runRequestPlugins(context: HTTPRequestContext) {
    for (const plugin of this.plugins()) {
      if (plugin.onRequest) {
        await plugin.onRequest(context);
      }
    }
  }

  private async runParsedPlugins(context: HTTPParsedContext) {
    for (const plugin of this.plugins()) {
      if (plugin.onParsed) {
        await plugin.onParsed(context);
      }
    }
  }

  private async runResponsePlugins(context: HTTPResponseContext) {
    for (const plugin of this.plugins()) {
      if (plugin.onResponse) {
        await plugin.onResponse(context);
      }
    }
  }

  private async runErrorPlugins(context: HTTPErrorContext) {
    for (const plugin of this.plugins()) {
      if (plugin.onError) {
        await plugin.onError(context);
      }
    }
  }

  private async runSettledPlugins(context: HTTPSettledContext) {
    for (const plugin of this.plugins()) {
      if (plugin.onSettled) {
        await plugin.onSettled(context);
      }
    }
  }

  private async runOnSendHooks(
    meta: MetaConfig,
    request: HTTPRequest<unknown>
  ) {
    for (const [description, hook] of meta.onSend) {
      try {
        await hook(request);
      } catch (error) {
        throw new AutomationError(
          `An error occurred in onSend hook "${description}"`,
          { cause: error as Error }
        );
      }
    }
  }

  private async runOnReceiveHooks(
    meta: MetaConfig,
    response: HTTPResponse<unknown>
  ) {
    for (const [description, hook] of meta.onReceive) {
      try {
        await hook(response);
      } catch (error) {
        throw new AutomationError(
          `An error occurred in onReceive hook "${description}"`,
          { cause: error as Error }
        );
      }
    }
  }

  private validateResponse<T>(response: HTTPResponse<unknown>, meta: MetaConfig) {
    const validated = meta.schemas.validate(
      response.status as StatusCode,
      response.data,
      meta.requireSchema
    ) as T;
    response.data = validated;
    return response as HTTPResponse<T>;
  }

  private buildResponse<T>(
    raw: {
      status: StatusCode;
      statusText: string;
      headers: Record<string, string | string[]>;
      data: T;
      redirects?: readonly RedirectHop[];
    },
    request: HTTPRequest<unknown>
  ) {
    return HTTPResponseBuilder.create()
      .status(raw.status)
      .statusText(raw.statusText)
      .headers(normalizeHeaders(raw.headers))
      .data(raw.data)
      .request(request)
      .redirects(raw.redirects ?? [])
      .build();
  }

  private plugins() {
    return [...this.sharedPlugins, ...this.scopedPlugins];
  }

  private async shouldRetryRequest(
    error: unknown,
    policy: HTTPRetryOptions,
    attempt: number,
    request: HTTPRequest<unknown>
  ) {
    if (attempt > policy.attempts) {
      return false;
    }

    const response = error instanceof HTTPError ? error.response : undefined;

    if (policy.retryOn) {
      const retryContext = response
        ? { error, attempt, request, response }
        : { error, attempt, request };
      return await policy.retryOn(retryContext);
    }

    if (error instanceof HTTPTransportError) {
      return true;
    }

    if (response && response.status >= 500) {
      return true;
    }

    return false;
  }

  /**
   * Waits out the backoff, ending the wait at once when one of `signals` aborts (the policy's own `delay` callback is
   * abandoned too, so one that never settles cannot hold the call). Returns the signal that aborted, or undefined.
   */
  private async delayRetry(
    attempt: number,
    policy: HTTPRetryOptions,
    signals: readonly AbortSignal[] = []
  ): Promise<AbortSignal | undefined> {
    const { delay } = policy;
    const watch = watchAbort(signals);
    try {
      let duration: number | undefined;
      if (typeof delay === "function") {
        const outcome = await Promise.race([Promise.resolve(delay(attempt)).then((value) => ({ value })), watch.aborted.then((signal) => ({ signal }))]);
        if ("signal" in outcome) {
          return outcome.signal;
        }
        duration = outcome.value;
      } else {
        const base = typeof delay === "number" ? delay : 100;
        switch (policy.backoff ?? "linear") {
          case "fixed":
            duration = base;
            break;
          case "exponential":
            duration = base * 2 ** (attempt - 1);
            break;
          default:
            duration = base * attempt;
        }
      }

      const already = signals.find((signal) => signal.aborted);
      if (already) {
        return already;
      }
      if (!duration || duration <= 0) {
        return undefined;
      }

      const wait: { timer?: ReturnType<typeof setTimeout> } = {};
      try {
        return await Promise.race([
          new Promise<undefined>((resolve) => {
            wait.timer = setTimeout(() => resolve(undefined), duration);
          }),
          watch.aborted,
        ]);
      } finally {
        if (wait.timer !== undefined) {
          clearTimeout(wait.timer);
        }
      }
    } finally {
      watch.stop();
    }
  }

  private derive<TNextResult extends HTTPResponse<unknown, number> = TResult, TNextMissing extends string = TMissing>(
    mutate?: (state: {
      builder: HTTPRequestBuilder<HTTPRequest<unknown>>;
      meta: MetaConfigBuilder;
      plugins: HTTPPlugin[];
    }) => void,
    overrides?: {
      transport?: HTTPTransport;
      spec?: HttpSpec | string | undefined;
      lifetimes?: readonly AbortSignal[];
    }
  ): HTTP<TNextResult, TNextMissing> {
    const builder = this.builder.clone();
    const meta = this.meta.derive();
    const plugins = [...this.scopedPlugins];

    if (mutate) {
      mutate({ builder, meta, plugins });
    }

    return new HTTP<TNextResult, TNextMissing>(
      overrides?.transport ?? this.transport,
      builder,
      meta,
      this.sharedPlugins,
      plugins,
      overrides && "spec" in overrides ? overrides.spec : this.spec,
      overrides?.lifetimes ?? this.lifetimes
    );
  }
}

/**
 * A request with a `{placeholder}` in its route that `.path({ ... })` never filled would go to a URL with the braces in it.
 * The compiler stops that for a route written as a literal; this is the check for one built at run time. The literal path of
 * a `[literalPathSymbol]` call is sent as written, so it is not looked at.
 */
function refuseUnfilledPlaceholders(request: HTTPRequest<unknown>) {
  const names = placeholdersIn(request.route.slice(0, routeLimit(request)));
  if (names.length > 0) {
    throw new HTTPBuilderError(
      "AM4101",
      `${names.map((name) => `{${name}}`).join(", ")} in the route ${pathOf(request.route.slice(0, routeLimit(request)))} has no value. ` +
        `Call .path({ ${names.join(": ..., ")}: ... }) before the verb.`
    );
  }
}

/** The call's trace for `onSettled`, when its requests carried one: a copy, so a plugin keeps what it was given. */
function traceOfCall(call: CallState): { trace?: NonNullable<CallState["trace"]> } {
  return call.trace ? { trace: { ...call.trace, spanIds: [...call.trace.spanIds] } } : {};
}

/**
 * A promise of the first of `signals` to abort, and `stop()` to remove the listeners. It never rejects, and stays pending
 * when nothing aborts, so it can be raced against work that may not finish.
 */
function watchAbort(signals: readonly AbortSignal[]): { aborted: Promise<AbortSignal>; stop(): void } {
  const removers: Array<() => void> = [];
  const aborted = new Promise<AbortSignal>((resolve) => {
    for (const signal of signals) {
      if (signal.aborted) {
        resolve(signal);
        continue;
      }
      const onAbort = () => resolve(signal);
      signal.addEventListener("abort", onAbort, { once: true });
      removers.push(() => signal.removeEventListener("abort", onAbort));
    }
  });
  return { aborted, stop: () => removers.forEach((remove) => remove()) };
}

class HTTPTransformClient<TResponse, TResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private base: HTTP<any, any>;
  private transform: (response: HTTPResponse<TResponse>) => TResult | Promise<TResult>;

  constructor(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    base: HTTP<any, any>,
    transform: (response: HTTPResponse<TResponse>) => TResult | Promise<TResult>
  ) {
    this.base = base;
    this.transform = transform;
  }

  fetchWith(method: HTTPMethod | Lowercase<HTTPMethod>, options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>(String(method).trim().toUpperCase() as HTTPMethod, options).then((response) => this.transform(response));
  }

  get(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("GET", options).then((response) => this.transform(response));
  }

  post(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("POST", options).then((response) => this.transform(response));
  }

  put(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("PUT", options).then((response) => this.transform(response));
  }

  patch(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("PATCH", options).then((response) => this.transform(response));
  }

  delete(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("DELETE", options).then((response) => this.transform(response));
  }

  head(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("HEAD", options).then((response) => this.transform(response));
  }

  options(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("OPTIONS", options).then((response) => this.transform(response));
  }

  query(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("QUERY", options).then((response) => this.transform(response));
  }

  trace(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("TRACE", options).then((response) => this.transform(response));
  }

  connect(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.execute<TResponse>("CONNECT", options).then((response) => this.transform(response));
  }

  stream(options?: HTTPAdditionalOptions<unknown>) {
    // Not async: a refusal during introspection (AM1108) must throw from this call, not become a rejected promise.
    return this.base.stream<TResponse>(options).then((response) => this.transform(response));
  }
}

function mergeOptions(
  base: HTTPAdditionalOptions<unknown>,
  overrides?: HTTPAdditionalOptions<unknown>
) {
  if (!overrides) {
    return { ...base } as HTTPAdditionalOptions<unknown>;
  }

  const merged = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  return merged as HTTPAdditionalOptions<unknown>;
}

function normalizeHeaders(headers: Record<string, string | string[]>) {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    next[key] = Array.isArray(value) ? value.join(",") : String(value);
  }
  return next;
}

function toParamValue(value: unknown, rest: unknown[]): ParamValue {
  if (rest.length > 0) {
    return [value, ...rest] as ParamValue;
  }
  return value as ParamValue;
}

interface CombinedAbortSignal {
  signal: AbortSignal;
  dispose: () => void;
}

interface TimeoutSetup {
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
}

function createTimeoutController(timeoutMs: number): TimeoutSetup {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(createAbortError(`Request timed out after ${timeoutMs} ms`));
  }, timeoutMs);
  maybeUnrefTimer(timer);
  return { controller, timer };
}

function combineAbortSignals(signals: AbortSignal[]): CombinedAbortSignal {
  const controller = new AbortController();

  const aborted = signals.find((signal) => signal.aborted);
  if (aborted) {
    controller.abort((aborted.reason as unknown) ?? createAbortError());
    return { signal: controller.signal, dispose: () => undefined };
  }

  const listeners: Array<{ signal: AbortSignal; listener: () => void }> = [];

  for (const signal of signals) {
    const listener = () => {
      controller.abort((signal.reason as unknown) ?? createAbortError());
    };
    signal.addEventListener("abort", listener, { once: true });
    listeners.push({ signal, listener });
  }

  const dispose = () => {
    for (const { signal, listener } of listeners) {
      signal.removeEventListener("abort", listener);
    }
  };

  controller.signal.addEventListener("abort", dispose, { once: true });

  return { signal: controller.signal, dispose };
}

function maybeUnrefTimer(timer: ReturnType<typeof setTimeout>) {
  if (typeof timer === "object" && timer !== null) {
    const maybeTimer = timer as { unref?: () => void };
    if (typeof maybeTimer.unref === "function") {
      maybeTimer.unref();
    }
  }
}

function createAbortError(message = "The operation was aborted.") {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function describeValue(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "an array";
  if (typeof value === "object") return "an object";
  return value === undefined ? "undefined" : `a ${typeof value}`;
}

/**
 * What a schema failure adds when the body was not JSON (D-163): a schema validates a parsed body, so a page, a file or
 * an empty answer from a gateway fails it for a reason the schema's own message does not give. Empty when the body was
 * JSON, or a JSON string.
 */
function nonJsonNote(response: HTTPResponse<unknown>): string | undefined {
  const what = describeNonJsonBody(response.data, response.headers);
  return what === undefined
    ? undefined
    : `The response body is ${what}, not JSON. If the server sends JSON under the wrong content type, call .parseAs("json").`;
}
