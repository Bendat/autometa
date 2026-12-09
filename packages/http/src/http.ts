import { pollUntil } from "@autometa/assertions";
import { AutomationError } from "@autometa/errors";
import { HTTPBuilderError } from "./builder-errors";
import { createFetchTransport } from "./fetch-transport";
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
import type { HttpSpec } from "./spec";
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
  /** The most recent attempt, and the response it got, when one arrived. */
  last?: {
    request: HTTPRequest<unknown>;
    options: HTTPAdditionalOptions<unknown>;
    response?: HTTPResponse<unknown>;
  };
  settled: boolean;
}

/**
 * Where a package that knows about secrets (the suite tree's `httpClient`) installs how an error holds its request and
 * response: on `globalThis` under a registered symbol, so it applies to every copy of this package. Without one, an
 * error holds the request and the response as they were.
 */
const ERROR_VIEW = Symbol.for("@autometa/http/error-view");

interface ErrorView {
  request(request: HTTPRequest<unknown>): HTTPRequest<unknown>;
  response(response: HTTPResponse<unknown>): HTTPResponse<unknown>;
  cause?(cause: unknown): unknown;
}

const errorView = () => (globalThis as unknown as Record<symbol, ErrorView | undefined>)[ERROR_VIEW];

export class HTTPError extends AutomationError {
  readonly request: HTTPRequest<unknown>;
  readonly response: HTTPResponse<unknown> | undefined;
  readonly originalError: unknown;

  constructor(
    message: string,
    request: HTTPRequest<unknown>,
    response?: HTTPResponse<unknown>,
    cause?: unknown
  ) {
    super(message, {
      cause: cause instanceof Error ? cause : undefined,
    });
    const view = errorView();
    this.request = view ? view.request(request) : request;
    this.response = response && view ? view.response(response) : response;
    this.originalError = view?.cause ? view.cause(cause) : cause;
    this.name = this.constructor.name;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class HTTPTransportError extends HTTPError {
  constructor(request: HTTPRequest<unknown>, cause: unknown) {
    super("Failed to execute HTTP request", request, undefined, cause);
    this.name = "HTTPTransportError";
  }
}

export class HTTPSchemaValidationError extends HTTPError {
  constructor(
    request: HTTPRequest<unknown>,
    response: HTTPResponse<unknown>,
    cause: unknown
  ) {
    super("Response schema validation failed", request, response, cause);
    this.name = "HTTPSchemaValidationError";
  }
}

export class HTTPServerError extends HTTPError {
  constructor(request: HTTPRequest<unknown>, response: HTTPResponse<unknown>) {
    super(`Server responded with status ${response.status}`, request, response);
    this.name = "HTTPServerError";
  }
}

/**
 * Thrown by {@link HTTP.poll} when the `until` predicate never passed within the
 * configured `timeout` / `attempts`. The last response received is available as
 * {@link HTTPPollTimeoutError.response}.
 */
export class HTTPPollTimeoutError extends HTTPError {
  readonly attempts: number;
  readonly elapsedMs: number;
  readonly reason: "timeout" | "attempts";

  constructor(
    request: HTTPRequest<unknown>,
    response: HTTPResponse<unknown>,
    details: {
      attempts: number;
      elapsedMs: number;
      reason: "timeout" | "attempts";
    }
  ) {
    const budget =
      details.reason === "timeout"
        ? "the timeout was reached"
        : "the maximum number of attempts was reached";
    super(
      `Polling condition was not met after ${details.attempts} attempt(s) over ${details.elapsedMs}ms: ${budget}. ` +
        `Last response status: ${response.status}`,
      request,
      response
    );
    this.name = "HTTPPollTimeoutError";
    this.attempts = details.attempts;
    this.elapsedMs = details.elapsedMs;
    this.reason = details.reason;
  }
}

/**
 * What {@link HTTP.create} and {@link HTTP.with} take for a client's own settings. Each is optional; `with` changes
 * only the ones it is given.
 */
export interface HTTPClientConfig {
  /**
   * The base URL (protocol, host and optional base path) requests are built on.
   */
  baseUrl?: string;
  /**
   * Headers sent with every request. A value of `undefined` is skipped, so an optional value needs no `if`.
   */
  headers?: Record<string, HeaderPrimitive | HeaderPrimitive[]>;
  /**
   * Per-request timeout in milliseconds. `null` removes a timeout the client inherited.
   */
  timeout?: number | null;
  /**
   * Retry policy. `null` removes a policy the client inherited.
   */
  retry?: HTTPRetryOptions | null;
  /**
   * An OpenAPI spec to match this client's calls against. The ledger names the operation each call
   * belongs to, and coverage counts it. Clients derived from this one inherit it; `null` removes an inherited one.
   */
  spec?: HttpSpec | null;
  /**
   * A lifetime for the client: when it aborts, every call this client or one derived from it has in flight is
   * aborted, and later calls fail at once. It is added to `abortSignal(...)` and the timeout, never replaced by
   * them, and a derived client keeps the signals it inherited.
   */
  signal?: AbortSignal;
}

/**
 * Optional configuration applied during {@link HTTP.create}.
 */
export interface HTTPCreateOptions extends HTTPClientConfig {
  /**
   * Custom transport implementation overriding the default Fetch based transport.
   */
  transport?: HTTPTransport;
  /**
   * Plugins that will be registered on every derived client instance.
   */
  plugins?: HTTPPlugin[];
}

/**
 * What {@link HTTP.with} takes: the settings of {@link HTTPClientConfig}, and a transport.
 */
export interface HTTPWithOptions extends HTTPClientConfig {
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
  private spec: HttpSpec | undefined;
  private lifetimes: readonly AbortSignal[];

  private constructor(
    transport: HTTPTransport,
    builder: HTTPRequestBuilder<HTTPRequest<unknown>>,
    meta: MetaConfigBuilder,
    sharedPlugins: HTTPPlugin[],
    scopedPlugins: HTTPPlugin[],
    spec?: HttpSpec,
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
   * Factory helper that prepares an {@link HTTP} instance with shared state.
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
   * the plugins (the ledger among them) are shared, so a call through the new client is recorded like one through this
   * one. Header values of `undefined` are skipped. `baseUrl` replaces the base URL, so a route written before it is
   * still joined to the new one.
   *
   * ```ts
   * const admin = http.with({ baseUrl: "https://admin.example/api", headers: { "x-admin": token } });
   * ```
   */
  with(options: HTTPWithOptions = {}) {
    const { baseUrl, headers, timeout, retry, spec, signal, transport } = options;
    const lifetimes = signal ? [...this.lifetimes, signal] : this.lifetimes;
    return this.derive(
      ({ builder, meta }) => {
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
      },
      {
        ...(transport ? { transport } : {}),
        ...(spec !== undefined ? { spec: spec ?? undefined } : {}),
        lifetimes,
      }
    );
  }

  /**
   * Registers a plugin applied to every client created via {@link HTTP.create}.
   */
  static registerSharedPlugin(plugin: HTTPPlugin): void {
    this.sharedPlugins = [...this.sharedPlugins, plugin];
  }

  /**
   * Replaces the shared plugin registry used by {@link HTTP.create}.
   */
  static setSharedPlugins(plugins: readonly HTTPPlugin[]): void {
    this.sharedPlugins = [...plugins];
  }

  /**
   * Returns a copy of the currently registered shared plugins.
   */
  static getSharedPlugins(): readonly HTTPPlugin[] {
    return [...this.sharedPlugins];
  }

  /**
   * Registers a plugin that runs for every request executed by this instance and the clones derived from it after this
   * call. A client this one was derived from, and the clients derived from that one earlier, do not get it: the list is
   * replaced, not added to, so a derived client's `use` cannot reach its parent.
   */
  use(plugin: HTTPPlugin) {
    this.sharedPlugins = [...this.sharedPlugins, plugin];
    return this;
  }

  /**
   * Returns a scoped clone with an additional plugin applied only to that clone.
   */
  plugin(plugin: HTTPPlugin) {
    return this.derive(({ plugins }) => {
      plugins.push(plugin);
    });
  }

  /**
   * Mutates the current instance to use a different transport implementation.
   */
  useTransport(transport: HTTPTransport) {
    this.transport = transport;
    return this;
  }

  /**
   * Produces a new client with an alternate transport without changing the original instance.
   */
  withTransport(transport: HTTPTransport) {
    return this.derive(undefined, { transport });
  }

  /**
   * Returns a client that matches its calls against an OpenAPI `spec` (`null` removes the spec the
   * client inherited). The original client is unchanged; clients derived from the result inherit it.
   */
  withSpec(spec: HttpSpec | null) {
    return this.derive(undefined, { spec: spec ?? undefined });
  }

  /**
   * Returns the OpenAPI spec attached to this client, if any.
   */
  getSpec(): HttpSpec | undefined {
    return this.spec;
  }

  /**
   * Sets the base URL shared by subsequent requests.
   */
  url(url: string) {
    this.builder.url(url);
    return this;
  }

  /**
   * Applies additional transport specific options to every request executed by this instance.
   */
  sharedOptions(options: HTTPAdditionalOptions<unknown>) {
    this.meta.options(options);
    return this;
  }

  /**
   * Returns a derived client with extra transport options applied only to that clone.
   */
  withOptions(options: HTTPAdditionalOptions<unknown>) {
    return this.derive(({ meta }) => {
      meta.options(options);
    });
  }

  /**
   * Registers an {@link AbortSignal} that will be forwarded to every request issued by this instance.
   */
  sharedAbortSignal(signal: AbortSignal | null) {
    this.meta.options({ signal: signal ?? undefined });
    return this;
  }

  /**
   * Returns a derived client configured with the provided {@link AbortSignal}.
   */
  abortSignal(signal: AbortSignal | null) {
    return this.derive(({ meta }) => {
      meta.options({ signal: signal ?? undefined });
    });
  }

  /**
   * Configures automatic retries for this instance and all derived clients.
   */
  sharedRetry(options: HTTPRetryOptions | null) {
    this.meta.retry(options);
    return this;
  }

  /**
   * Returns a derived client with custom retry behaviour.
   */
  retry(options: HTTPRetryOptions | null) {
    return this.derive(({ meta }) => {
      meta.retry(options);
    });
  }

  /**
   * Forces subsequent requests to return raw response streams without parsing.
   */
  sharedStreamResponse(enabled: boolean) {
    this.meta.streamResponse(enabled);
    return this;
  }

  /**
   * Returns a derived client configured for streaming responses.
   */
  streamResponse(enabled: boolean) {
    return this.derive(({ meta }) => {
      meta.streamResponse(enabled);
    });
  }

  /**
   * Convenience helper that returns a clone configured for streaming responses.
   */
  asStream() {
    return this.streamResponse(true);
  }

  /**
   * Executes a GET request while preserving the raw response stream.
   */
  stream<TResponse>(this: PathReady<TMissing>, options?: HTTPAdditionalOptions<unknown>): Promise<HTTPResponse<TResponse>> {
    return (this as unknown as HTTP).streamResponse(true).execute<TResponse>("GET", options);
  }

  /**
   * Sets a shared timeout (in milliseconds) applied to every request from this instance.
   */
  sharedTimeout(duration: number | null) {
    this.meta.timeout(duration);
    return this;
  }

  /**
   * Returns a derived client with a per-request timeout in milliseconds.
   */
  timeout(duration: number | null) {
    return this.derive(({ meta }) => {
      meta.timeout(duration);
    });
  }

  /**
   * Configures whether schema validation is required before resolving a response.
   */
  requireSchema(required: boolean) {
    this.meta.requireSchema(required);
    return this;
  }

  /**
   * Returns a clone with overridden plain text handling mode.
   */
  allowPlainText(allow: boolean) {
    return this.derive(({ meta }) => {
      meta.allowPlainText(allow);
    });
  }

  /**
   * Sets plain text handling for the current instance and all future requests.
   */
  sharedAllowPlainText(allow: boolean) {
    this.meta.allowPlainText(allow);
    return this;
  }

  /**
   * Adds path segments that will be included in every request.
   */
  sharedRoute(...segments: (string | number | boolean)[]) {
    this.builder.route(...segments);
    return this;
  }

  /**
   * Executes a request using the provided method.
   *
   * Use this when the verb is dynamic (e.g. provided by a parameter). It
   * behaves like calling {@link get}/{@link post}/{@link patch}, respecting any
   * route/headers/body configured earlier in the chain.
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
   * const getJob = http.route("v1/admin/cities/contract-repairs/{jobId}").returns({ 200: JobResponse });   // a prefix
   * const res = await getJob.path({ jobId }).get();
   * ```
   *
   * The compiler checks the keys against the route: a missing, misspelt or extra key is an error, and the verbs are not
   * callable until every placeholder has a value. A route built from a `string` at run time can't be checked that way, so
   * the same mistakes fail when `.path` is called (AM4101 for a placeholder with no value, AM4102 for a key the route has no
   * placeholder for), or when the request is sent (AM4101).
   *
   * The request also takes the route as its template, `/v1/admin/cities/contract-repairs/{jobId}`, which the ledger records,
   * so exchanges are grouped by route rather than by the ids in them. It returns a new client.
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
   * Returns a clone tagged with the route template (such as `/orders/{id}`) for ledger recording. `.path({ ... })` does this
   * for a route written with `{placeholders}`, so it is for a route built some other way.
   */
  template(pathTemplate: string) {
    return this.derive(({ builder }) => {
      builder.template(pathTemplate);
    });
  }

  /**
   * Applies query serialization preferences to all future requests originating from this instance.
   */
  sharedQueryFormat(options: QueryParamSerializationOptions) {
    this.builder.queryFormat(options);
    return this;
  }

  /**
   * Returns a derived client with custom query serialization that does not affect the source instance.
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
   */
  returns<S extends ReturnsMap>(schemas: S): HTTP<Fixed<ResponsesOf<S>>, TMissing>;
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
      meta.schemaMap(new SchemaMap());
      for (const [key, parser] of Object.entries(schemas ?? {})) {
        if (parser === undefined) {
          continue;
        }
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
   * Registers schema validation for one or more status codes on the current instance.
   */
  sharedSchema(parser: SchemaParser, ...codes: StatusCode[]): this;
  sharedSchema(
    parser: SchemaParser,
    ...ranges: { from: StatusCode; to: StatusCode }[]
  ): this;
  sharedSchema(
    parser: SchemaParser,
    ...args: (StatusCode | { from: StatusCode; to: StatusCode })[]
  ) {
    this.meta.schema(parser, ...(args as never[]));
    return this;
  }

  /**
   * Returns a clone with schema validation limited to the derived instance.
   *
   * @deprecated Use `.returns({ 200: Schema, "4xx": Problem })`: the same validation, keyed by status, and the response
   * is typed by the schemas, discriminated by status (decision D-26). `.schema(...)` keeps validating, and keeps
   * resolving with `HTTPResponse<unknown>`, until it is removed.
   */
  schema(parser: SchemaParser, ...codes: StatusCode[]): HTTP<TResult, TMissing>;
  schema(
    parser: SchemaParser,
    ...ranges: { from: StatusCode; to: StatusCode }[]
  ): HTTP<TResult, TMissing>;
  schema(
    parser: SchemaParser,
    ...args: (StatusCode | { from: StatusCode; to: StatusCode })[]
  ) {
    return this.derive(({ meta }) => {
      meta.schema(parser, ...(args as never[]));
    });
  }

  /**
   * Transforms the resolved response into another shape.
   *
   * The response has already been parsed and schema-validated before the
   * transformer runs. This is a convenient way to project a response into
   * a domain model while keeping type inference on the return value.
   */
  transform<TResponse, TOutput>(
    transformer: (response: HTTPResponse<TResponse>) => TOutput | Promise<TOutput>
  ) {
    return new HTTPTransformClient<TResponse, TOutput>(this, transformer);
  }

  /**
   * Sets a shared query parameter for all future requests.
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
   * Derives a client with additional query parameters.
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
   * Merges multiple shared query parameters into the instance.
   */
  sharedParams(dict: Record<string, unknown>) {
    this.builder.params(dict);
    return this;
  }

  /**
   * Derives a client with additional query parameters applied together.
   */
  params(dict: Record<string, unknown>) {
    return this.derive(({ builder }) => {
      builder.params(dict);
    });
  }

  /**
   * Sets a shared request body used by every request from this instance.
   */
  sharedData<T>(data: T | undefined) {
    this.builder.data(data);
    return this;
  }

  /**
   * Derives a client with a one-off request body.
   */
  data<T>(data: T | undefined) {
    return this.derive(({ builder }) => {
      builder.data(data);
    });
  }

  /**
   * Registers a header that will be resolved for every request on this instance.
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
   * Returns a clone with a header applied only to the resulting client.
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
   * Returns a client that does not send `name`, though the client it derives from does: what a second service must not
   * receive (the first one's key), or a negative test that leaves a header out on purpose.
   */
  withoutHeader(name: string) {
    return this.derive(({ builder }) => {
      builder.header(name, null);
    });
  }

  /**
   * Registers multiple shared headers for every downstream request.
   */
  sharedHeaders(dict: Record<string, HeaderPrimitive | HeaderPrimitive[]>) {
    this.builder.headers(dict);
    return this;
  }

  /**
   * Returns a derived client with additional headers.
   */
  headers(dict: Record<string, HeaderPrimitive | HeaderPrimitive[]>) {
    return this.derive(({ builder }) => {
      builder.headers(dict);
    });
  }

  /**
   * Registers a request hook that runs before every execution on this instance.
   */
  sharedOnSend(description: string, hook: RequestHook) {
    this.meta.onBeforeSend(description, hook);
    return this;
  }

  /**
   * Returns a clone with a request hook used only for that clone.
   */
  onSend(description: string, hook: RequestHook) {
    return this.derive(({ meta }) => {
      meta.onBeforeSend(description, hook);
    });
  }

  /**
   * Registers a response hook executed after every transport response.
   */
  sharedOnReceive(description: string, hook: ResponseHook<unknown>) {
    this.meta.onReceiveResponse(description, hook);
    return this;
  }

  /**
   * Returns a derived client with a response hook limited to that client.
   */
  onReceive(description: string, hook: ResponseHook<unknown>) {
    return this.derive(({ meta }) => {
      meta.onReceiveResponse(description, hook);
    });
  }

  /**
   * Configures whether server errors (>=500) throw by default for every request.
   */
  sharedThrowOnServerError(value: boolean) {
    this.meta.throwOnServerError(value);
    return this;
  }

  /**
   * Returns a derived client with custom server error behaviour.
   */
  throwOnServerError(value: boolean) {
    return this.derive(({ meta }) => {
      meta.throwOnServerError(value);
    });
  }

  /**
   * Executes a GET request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a POST request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a PUT request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a PATCH request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a DELETE request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a HEAD request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes an OPTIONS request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a TRACE request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * Executes a CONNECT request using the current configuration. The response is typed by `.returns(...)`, and
   * `HTTPResponse<unknown>` without it.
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
   * const done = await http
   *   .route("jobs", id)
   *   .returns({ 200: JobResponse })
   *   .poll({
   *     until: (res) => res.status === 200 && res.data.status !== "running",
   *     interval: 500,
   *     timeout: 30_000,
   *   });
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
  }

  /**
   * Not `async`, on purpose: importing a step file must not call a service, and introspection mode
   * refuses (AM1108). The refusal throws from the call itself, inside the import, so the loader sees it
   * even when the file never awaits the request (`void http.get()`); an async method would turn it into
   * a rejected promise nobody handles.
   *
   * @internal What every verb calls: `HTTPResponse<TResponse>` is the caller's to type, and this validates only what
   * the client's schemas say.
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
    const call: CallState = { key: {}, spec: this.spec, attempt: 0, settled: false };
    try {
      return await this.dispatchAttempts<TResponse>(method, options, call);
    } catch (error) {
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
          ...(last.response ? { response: last.response } : {}),
        });
      }
      throw error;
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
    const baseOptions = mergeOptions(meta.options, options);
    if (meta.streamResponse) {
      (baseOptions as Record<string, unknown>).streamResponse = true;
    }
    const retryPolicy = meta.retry;
    const maxRetries = retryPolicy?.attempts ?? 0;

    for (let retriesUsed = 0; ; ) {
      // `call.key` is the same for every attempt, so a plugin can tell the attempts of one call
      // from two calls.
      const exchange = { key: call.key, attempt: retriesUsed + 1, ...(call.spec ? { spec: call.spec } : {}) };
      const attemptBuilder = baseBuilder.clone();
      await attemptBuilder.resolveDynamicHeaders();
      const request = attemptBuilder.build();
      request.method = method;

      const attemptOptions = {
        ...baseOptions,
      } as HTTPAdditionalOptions<unknown> & { signal?: AbortSignal };

      let timeoutController: AbortController | undefined;
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      let combinedSignal: CombinedAbortSignal | undefined;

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

      if (signals.length === 1) {
        const singleSignal = signals[0];
        if (singleSignal) {
          attemptOptions.signal = singleSignal;
        } else if ("signal" in attemptOptions) {
          delete attemptOptions.signal;
        }
      } else if (signals.length > 1) {
        combinedSignal = combineAbortSignals(signals);
        attemptOptions.signal = combinedSignal.signal;
      } else if ("signal" in attemptOptions) {
        delete attemptOptions.signal;
      }

      const activeSignal = attemptOptions.signal;
      if (activeSignal?.aborted) {
        const reason = (activeSignal.reason as unknown) ?? createAbortError();
        throw new HTTPTransportError(request, reason);
      }

      const requestContext: HTTPRequestContext = {
        request,
        options: attemptOptions,
        exchange,
      };

      call.attempt = exchange.attempt;
      call.last = { request, options: attemptOptions };

      let response: HTTPResponse<unknown> | undefined;
      let settledResponse: HTTPResponse<TResponse>;

      try {
        await this.runRequestPlugins(requestContext);
        await this.runOnSendHooks(meta, request);
        const raw = await this.transport
          .send(request, attemptOptions)
          .catch((cause) => {
            throw new HTTPTransportError(request, cause);
          });

        response = this.buildResponse(raw, request);
        call.last.response = response;
        const isStreaming = meta.streamResponse;
        if (!isStreaming) {
          response.data = transformResponse(meta.allowPlainText, response.data);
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
            throw new HTTPSchemaValidationError(request, response, cause);
          }
        }

        await this.runResponsePlugins({
          request,
          response: validated,
          options: attemptOptions,
          exchange,
        });

        settledResponse = validated;
      } catch (thrown) {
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
        combinedSignal?.dispose();
      }

      // Reached only when the attempt succeeded. Outside the `try`, so a plugin that throws from
      // `onSettled` fails the call instead of being mistaken for a failed attempt and retried.
      call.settled = true;
      await this.runSettledPlugins({
        request,
        options: attemptOptions,
        response: settledResponse,
        exchange,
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
    },
    request: HTTPRequest<unknown>
  ) {
    return HTTPResponseBuilder.create()
      .status(raw.status)
      .statusText(raw.statusText)
      .headers(normalizeHeaders(raw.headers))
      .data(raw.data)
      .request(request)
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
      spec?: HttpSpec | undefined;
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
