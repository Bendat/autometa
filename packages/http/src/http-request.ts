import { HTTPBuilderError } from "./builder-errors";
import type { MessageDelivery, RequestMessage } from "./envelopes/types";
import type { MaskLayer } from "./masking";
import { copyValue, originOf, type CredentialOwners } from "./origin-credentials";
import { nearest } from "./suggest";
import type {
  HTTPMethod,
  QueryParamSerializationOptions,
  QueryParamValue,
  QueryParamPrimitive,
} from "./types";

/** A header value; `null` and `undefined` mean no header. */
export type HeaderPrimitive = string | number | boolean | null | undefined;
/** A function that gives a header's value when a request is sent; it may be async. */
export type HeaderFactory =
  | (() => HeaderPrimitive | Promise<HeaderPrimitive>)
  | undefined;
export type ParamPrimitive = QueryParamPrimitive;
/** Query parameters by name. */
export type ParamDictionary = Record<string, ParamValue>;
/** A query parameter's value: a scalar, a list or a nested object; `undefined` removes it. */
export type ParamValue = QueryParamValue | undefined;

/** The initial fields an {@link HTTPRequest} can be constructed from. */
export interface RequestConfigBasic<T = unknown> {
  /** Headers to send. */
  headers?: Record<string, string>;
  /** Query parameters. */
  params?: Record<string, ParamValue>;
  /** Protocol, host and optional base path. */
  baseUrl?: string;
  /** Path segments after the base URL. */
  route?: string[];
  /**
   * Where the literal path begins in `route`.
   *
   * @internal
   */
  literalPathStart?: number;
  /** The HTTP method. */
  method?: HTTPMethod;
  /** The request body. */
  data?: T;
  /** How query arrays and objects are written. */
  queryOptions?: QueryParamSerializationOptions;
  /** The path template, such as `/orders/{id}`, for the ledger. */
  template?: string;
}

/** The origin a parameter was last added to for, and what was added for that origin. */
interface ParamOrigin {
  readonly origin: string | undefined;
  readonly own: ParamValue;
}

const keepDelivery = (request: object, delivery: MessageDelivery): void => {
  Object.defineProperty(request, "delivery", { value: delivery, enumerable: false, writable: true, configurable: true });
};

/**
 * Represents the request payload sent via {@link HTTP} including URL, headers and metadata.
 */
export class HTTPRequest<T = unknown> {
  /**
   * Normalised header collection that will be sent with the request.
   */
  headers: Record<string, string> = {};
  /** Query parameters, serialised into {@link HTTPRequest.fullUrl}. */
  params: Record<string, ParamValue> = {};
  /** Protocol, host and optional base path. */
  baseUrl: string | undefined;
  /** Path segments joined after the base URL. */
  route: string[] = [];
  /**
   * Where the literal path begins in `route`: from there on it is sent as written.
   *
   * @internal
   */
  literalPathStart?: number;
  /** The HTTP method, set when the request is sent. */
  method: HTTPMethod | undefined;
  /** The request body, before the transport encodes it. */
  data: T | undefined;
  /** How query arrays and objects are written. */
  queryOptions: QueryParamSerializationOptions = {};
  /**
   * The path template this request was built from, such as `/v1/orders/{id}`. `.path({ ... })` sets it from the route's
   * `{placeholders}` (unless `.template(...)` already named one), and a request hook or plugin can. The ledger records it.
   */
  template?: string;
  /**
   * The route segments as written, `{placeholders}` and all, once `.path({ ... })` has filled `route`.
   *
   * @internal
   */
  pathTemplate?: string[];
  /**
   * `template` was derived from `pathTemplate`, so a route added after `.path` updates it.
   *
   * @internal
   */
  templateDerived?: boolean;
  /**
   * `data` was set with `.raw(...)`: it is sent as bytes, exactly, with no content type of its own.
   *
   * @internal
   */
  rawBody?: boolean;
  /**
   * The readable message when the body was written by an envelope (`HTTP.message(envelope, message)`): the payload and
   * attributes as the suite gave them, beside the body on the wire. Replacing the body with `.data(...)` or `.raw(...)`
   * removes it.
   */
  message?: RequestMessage;
  /**
   * How `HTTP.message(...)` wrote the body and headers; not enumerable, so printing a request does not print it.
   *
   * @internal
   */
  declare delivery?: MessageDelivery;
  /**
   * The scopes of masking by name that apply to this request, widest first.
   *
   * @internal
   */
  masking?: readonly MaskLayer[];
  /**
   * The operationId the client's spec gave this request, set only when a masking rule needs it.
   *
   * @internal
   */
  operationId?: string;

  constructor(config?: RequestConfigBasic<T>) {
    if (config) {
      Object.assign(this, config);
      if (config.queryOptions) {
        this.queryOptions = { ...config.queryOptions };
      }
    }
  }

  /**
   * Full request URL derived from {@link baseUrl}, {@link route} and {@link params}.
   */
  get fullUrl() {
    const literalPathStart = this.literalPathStart !== undefined && this.literalPathStart < this.route.length
      ? this.literalPathStart
      : undefined;
    return buildFullUrl(
      this.baseUrl,
      literalPathStart === undefined ? this.route : this.route.slice(0, literalPathStart),
      this.params,
      this.queryOptions,
      literalPathStart === undefined ? undefined : `/${this.route.slice(literalPathStart).join("/")}`
    );
  }

  /**
   * Creates a deep copy of an existing request instance.
   */
  static derive<T>(original: HTTPRequest<T>) {
    const request = new HTTPRequest<T>();
    request.headers = { ...original.headers };
    request.params = copyValue(original.params);
    request.baseUrl = original.baseUrl;
    request.route = [...original.route];
    if (original.literalPathStart !== undefined) request.literalPathStart = original.literalPathStart;
    request.method = original.method;
    request.data = original.data;
    if (original.rawBody) {
      request.rawBody = true;
    }
    if (original.message !== undefined) {
      request.message = original.message;
    }
    if (original.delivery !== undefined) {
      keepDelivery(request, original.delivery);
    }
    if (original.masking !== undefined) {
      request.masking = original.masking;
    }
    if (original.operationId !== undefined) {
      request.operationId = original.operationId;
    }
    request.queryOptions = { ...original.queryOptions };
    if (original.template !== undefined) {
      request.template = original.template;
    }
    if (original.pathTemplate !== undefined) {
      request.pathTemplate = [...original.pathTemplate];
    }
    if (original.templateDerived) {
      request.templateDerived = true;
    }
    return request;
  }
}

/**
 * Fluent utility used to construct {@link HTTPRequest} instances while keeping internal state safe.
 */
export class HTTPRequestBuilder<T extends HTTPRequest<unknown>> {
  private requestInstance: T;
  private dynamicHeaders = new Map<string, HeaderFactory>();
  private queryOptions: QueryParamSerializationOptions;
  /** The origin of the first base URL: where a credential belongs when nothing later said otherwise. */
  private homeOrigin: string | undefined;
  /** The origin of the base URL each header (by lower-case name) and each parameter was set for. */
  private headerOrigins = new Map<string, string | undefined>();
  private paramOrigins = new Map<string, ParamOrigin>();
  /** The origin of the base URL the `headers` of the client's transport options were set for. */
  private optionHeaderOrigin: string | undefined;

  constructor(request: T | (() => T) = () => new HTTPRequest() as T) {
    this.requestInstance =
      typeof request === "function" ? request() : request;
    this.queryOptions = { ...this.requestInstance.queryOptions };
    this.homeOrigin = originOf(this.requestInstance.baseUrl);
  }

  /**
   * Initializes a new builder for the default {@link HTTPRequest} type.
   */
  static create<T extends HTTPRequest<unknown>>() {
    return new HTTPRequestBuilder<T>();
  }

  /**
   * Exposes the underlying request without defensive cloning.
   */
  get request() {
    return this.requestInstance;
  }

  /**
   * Resolves asynchronous header factories into concrete header values on demand.
   */
  async resolveDynamicHeaders(
    request: HTTPRequest = this.requestInstance as HTTPRequest
  ) {
    for (const [name, factory] of this.dynamicHeaders) {
      if (!factory) {
        continue;
      }
      try {
        const result = await factory();
        const lower = name.toLowerCase();
        for (const key of Object.keys(request.headers)) {
          if (key.toLowerCase() === lower) {
            delete request.headers[key];
          }
        }
        if (result === undefined || result === null) {
          continue;
        }
        request.headers[name] = String(result);
      } catch (error) {
        const cause = error as Error;
        throw new Error(
          `Failed to resolve dynamic header "${name}": ${cause.message}`
        );
      }
    }
    return this;
  }

  /**
   * Sets the root URL (protocol, host and optional base path).
   */
  url(url: string) {
    this.requestInstance.baseUrl = url;
    this.homeOrigin ??= originOf(url);
    return this;
  }

  /**
   * Appends one or more path segments to the current request route.
   */
  route(...segments: (string | number | boolean)[]) {
    const mapped = segments
      .map((segment) => String(segment))
      .filter((segment) => segment.length > 0);
    const request = this.requestInstance;
    request.route.push(...mapped);
    if (request.pathTemplate) {
      // `.path(...)` has run: what is added keeps its placeholders in the template, and fills in when `.path` is called again.
      request.pathTemplate.push(...mapped);
      refreshDerivedTemplate(request);
    }
    return this;
  }

  /**
   * Fills the `{placeholders}` of the route with `values` (percent-encoded), and gives the request the route as its template.
   * Every placeholder needs a value and every value a placeholder; a mistake is an AM4101 or AM4102 error.
   */
  fillPath(values: Record<string, string | number>) {
    const request = this.requestInstance;
    const limit = routeLimit(request);
    const names = placeholdersIn(request.route.slice(0, limit));
    const given = Object.keys(values);
    const shown = pathOf(request.pathTemplate ?? request.route.slice(0, limit));
    const unused = given.filter((name) => !names.includes(name));
    if (unused.length > 0) {
      const [first = ""] = unused;
      const near = nearest(first, names);
      throw new HTTPBuilderError(
        "AM4102",
        `.path({ ... }) has ${unused.map((name) => `"${name}"`).join(", ")}, but the route ${shown} has ` +
          (names.length > 0 ? `only ${names.map((name) => `{${name}}`).join(", ")}.` : "no {placeholders}.") +
          (near ? ` Did you mean "${near}"?` : "")
      );
    }
    const missing = names.filter((name) => values[name] === undefined || values[name] === null);
    const empty = names.filter((name) => values[name] === "");
    if (missing.length > 0 || empty.length > 0) {
      const lacking = [...missing.map((name) => `{${name}} has no value`), ...empty.map((name) => `{${name}} is an empty string, which would shorten the URL`)];
      throw new HTTPBuilderError("AM4101", `.path({ ... }): in the route ${shown}, ${lacking.join("; ")}.`);
    }
    if (names.length === 0) {
      return this;
    }
    for (const segment of request.route.slice(0, limit)) {
      const dot = dotSegmentFrom(segment, values);
      if (dot !== undefined) {
        throw new HTTPBuilderError(
          "AM4108",
          `.path({ ... }) in the route ${shown} would make the URL segment "${dot}", which a URL resolves to a parent path. ` +
            `Give the placeholder a value that is not "." or "..".`
        );
      }
    }
    request.pathTemplate ??= request.route.slice(0, limit);
    for (let index = 0; index < limit; index += 1) {
      request.route[index] = fillSegment(request.route[index] ?? "", values);
    }
    refreshDerivedTemplate(request);
    return this;
  }

  /**
   * Records the route path template (for example `/orders/{id}`) for the exchange ledger.
   */
  template(pathTemplate: string) {
    const request = this.requestInstance;
    request.template = pathTemplate;
    // A template named by hand is not derived from the route, so a route added after it leaves it alone.
    delete request.templateDerived;
    return this;
  }

  /**
   * Adds or removes a query parameter value.
   */
  param(name: string, value: ParamValue) {
    if (value === undefined) {
      delete this.requestInstance.params[name];
      this.paramOrigins.delete(name);
      return this;
    }

    // What was added for this origin is kept apart from what an earlier one had: only that part is this origin's own.
    const origin = this.origin;
    const before = this.paramOrigins.get(name);
    const sameOrigin = before !== undefined && (before.origin ?? this.homeOrigin) === (origin ?? this.homeOrigin);
    this.paramOrigins.set(name, { origin, own: mergeParam(sameOrigin ? before.own : undefined, value) });
    this.requestInstance.params[name] = mergeParam(this.requestInstance.params[name], value);
    return this;
  }

  /**
   * Merges a dictionary of query parameters into the request.
   */
  params(dict: Record<string, unknown>) {
    for (const [key, value] of Object.entries(dict)) {
      this.param(key, value as ParamValue);
    }
    return this;
  }

  /**
   * Changes how query arrays and objects are written; only the keys given change, and `serializer: null` removes it.
   */
  queryFormat(options: QueryParamSerializationOptions) {
    if (options.arrayFormat !== undefined) {
      this.queryOptions.arrayFormat = options.arrayFormat;
    }
    if (options.objectFormat !== undefined) {
      this.queryOptions.objectFormat = options.objectFormat;
    }
    if (Object.prototype.hasOwnProperty.call(options, "serializer")) {
      const serializer = options.serializer ?? undefined;
      if (serializer) {
        this.queryOptions.serializer = serializer;
      } else {
        delete this.queryOptions.serializer;
      }
    }
    this.requestInstance.queryOptions = { ...this.queryOptions };
    return this;
  }

  /**
   * Sets the request body payload. Passing `undefined` removes the body.
   */
  data<K>(data: K | undefined) {
    delete this.requestInstance.rawBody;
    delete this.requestInstance.message;
    delete this.requestInstance.delivery;
    if (data === undefined) {
      delete this.requestInstance.data;
      return this;
    }
    this.requestInstance.data = data;
    return this;
  }

  /**
   * Sets the request body to be sent exactly as given (see `HTTP.raw`). The last of `.data` and `.raw` wins.
   */
  raw(body: string | ArrayBuffer | ArrayBufferView) {
    this.requestInstance.data = body;
    this.requestInstance.rawBody = true;
    delete this.requestInstance.message;
    delete this.requestInstance.delivery;
    return this;
  }

  /**
   * Records the readable message the body was written from (see `HTTP.message`). Call it after `.data` or `.raw`,
   * which remove it.
   */
  message(message: RequestMessage, delivery?: MessageDelivery) {
    this.requestInstance.message = message;
    if (delivery !== undefined) {
      keepDelivery(this.requestInstance, delivery);
    }
    return this;
  }

  /**
   * The origin of the current base URL, which what is set now belongs to.
   *
   * @internal
   */
  get origin() {
    return originOf(this.requestInstance.baseUrl);
  }

  /**
   * The origin a header was set for; `undefined` for the client's first.
   *
   * @internal
   */
  headerOrigin(name: string) {
    return this.headerOrigins.get(name.toLowerCase());
  }

  /**
   * Writes a header again, keeping it with `origin` whatever the base URL is now.
   *
   * @internal
   */
  rewriteHeader(name: string, value: HeaderPrimitive, origin: string | undefined) {
    this.header(name, value);
    this.headerOrigins.set(name.toLowerCase(), origin);
    return this;
  }

  /**
   * Records which origin the `headers` of transport options belong to.
   *
   * @internal
   */
  ownOptionHeaders(options: Record<string, unknown>) {
    if ("headers" in options) {
      this.optionHeaderOrigin = this.origin;
    }
    return this;
  }

  /**
   * Sets a single header using direct values or a lazy factory.
   */
  header(
    name: string,
    value:
      | HeaderPrimitive
      | HeaderPrimitive[]
      | (() => HeaderPrimitive | Promise<HeaderPrimitive>)
  ) {
    // Header names are case-insensitive: setting `Api-Key` replaces an inherited `api-key`, and `null` removes it
    // whatever its casing. The name as last written is the one that is kept.
    this.forgetHeader(name);
    this.headerOrigins.set(name.toLowerCase(), this.origin);

    if (typeof value === "function") {
      this.dynamicHeaders.set(name, value);
      return this;
    }

    if (value === undefined || value === null) {
      return this;
    }

    if (Array.isArray(value)) {
      const filtered = value.filter(
        (item) => item !== undefined && item !== null
      );
      this.requestInstance.headers[name] = filtered.map(String).join(",");
      return this;
    }

    this.requestInstance.headers[name] = String(value);
    return this;
  }

  /** Drops every header, static or lazy, whose name is `name` in any casing. */
  private forgetHeader(name: string) {
    const lower = name.toLowerCase();
    for (const key of Object.keys(this.requestInstance.headers)) {
      if (key.toLowerCase() === lower) {
        delete this.requestInstance.headers[key];
      }
    }
    for (const key of [...this.dynamicHeaders.keys()]) {
      if (key.toLowerCase() === lower) {
        this.dynamicHeaders.delete(key);
      }
    }
  }

  /**
   * Replaces or merges multiple headers in one call.
   */
  headers(dict: Record<string, HeaderPrimitive | HeaderPrimitive[]>) {
    for (const [key, value] of Object.entries(dict)) {
      this.header(key, value as HeaderPrimitive | HeaderPrimitive[]);
    }
    return this;
  }

  /**
   * Stores the HTTP verb ensuring consistent casing.
   */
  method(method: HTTPMethod) {
    this.requestInstance.method = method.toUpperCase() as HTTPMethod;
    return this;
  }

  /**
   * Returns a copy-on-write builder pointing at the same request state.
   */
  derive() {
    return this.clone();
  }

  /**
   * Produces a deep copy of the builder and the underlying request.
   */
  clone() {
    const request = HTTPRequest.derive(this.requestInstance) as T;
    const builder = new HTTPRequestBuilder<T>(request);
    builder.dynamicHeaders = new Map(this.dynamicHeaders);
    builder.queryOptions = { ...this.queryOptions };
    builder.requestInstance.queryOptions = { ...this.queryOptions };
    builder.homeOrigin = this.homeOrigin;
    builder.headerOrigins = new Map(this.headerOrigins);
    builder.paramOrigins = new Map(this.paramOrigins);
    builder.optionHeaderOrigin = this.optionHeaderOrigin;
    return builder;
  }

  /**
   * The origin each header and parameter belongs to: the one it was set for, else the client's first.
   *
   * @internal
   */
  credentialOwners(): CredentialOwners {
    return {
      home: this.homeOrigin,
      optionHeaders: this.optionHeaderOrigin ?? this.homeOrigin,
      header: (name) => this.headerOrigin(name) ?? this.homeOrigin,
      param: (name) => this.paramOrigins.get(name)?.origin ?? this.homeOrigin,
      ownParam: (name) => this.paramOrigins.get(name)?.own,
    };
  }

  /**
   * Returns the current request without resolving header factories.
   */
  build() {
    this.requestInstance.queryOptions = { ...this.queryOptions };
    return this.requestInstance as HTTPRequest<T>;
  }

  /**
   * Resolves lazy headers before returning the request.
   */
  async buildAsync() {
    await this.resolveDynamicHeaders();
    this.requestInstance.queryOptions = { ...this.queryOptions };
    return this.requestInstance as HTTPRequest<T>;
  }
}

/** A value added to the one a parameter had: lists are joined, objects are merged, anything else replaces it. */
function mergeParam(existing: ParamValue, value: ParamValue): ParamValue {
  if (Array.isArray(value)) {
    const list = value.filter((item): item is QueryParamValue => item !== undefined && item !== null);
    return Array.isArray(existing) ? [...existing, ...list] : list;
  }
  if (value && typeof value === "object") {
    const added = Object.fromEntries(
      Object.entries(value as Record<string, QueryParamValue>).filter(([, item]) => item !== undefined)
    );
    return isPlainObject(existing) ? ({ ...existing, ...added } as ParamValue) : (added as ParamValue);
  }
  return value;
}

/**
 * `value` without its leading and trailing `/`. A loop, not a regex: `/^\/+|\/+$/` takes time quadratic in a long run of
 * `/` that is not at the end, which a route segment from the caller can be.
 */
function trimSlashes(value: string) {
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === SLASH) start += 1;
  while (end > start && value.charCodeAt(end - 1) === SLASH) end -= 1;
  return value.slice(start, end);
}

/** `value` without its trailing `/`, as `trimSlashes` does for both ends (linear, for the same reason). */
function trimTrailingSlashes(value: string) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === SLASH) end -= 1;
  return value.slice(0, end);
}

const SLASH = 0x2f;

function buildFullUrl(
  baseUrl: string | undefined,
  route: string[],
  params: Record<string, ParamValue>,
  options?: QueryParamSerializationOptions,
  literalPath?: string
) {
  const pathSegments = route
    .map((segment) => String(segment))
    .filter((segment) => segment.length > 0)
    .map((segment) => trimSlashes(segment));

  const query = buildQueryString(params, options);

  if (baseUrl && /^https?:\/\//i.test(baseUrl)) {
    const url = new URL(baseUrl);
    if (pathSegments.length > 0) {
      const basePath = trimSlashes(url.pathname);
      const combined = [basePath, ...pathSegments].filter(Boolean).join("/");
      url.pathname = `/${combined}`;
    }
    if (literalPath !== undefined) {
      const prefix = trimTrailingSlashes(url.pathname);
      url.pathname = `${prefix}${literalPath.startsWith("/") ? literalPath : `/${literalPath}`}`;
    }
    // The base URL's own query (a signed URL's signature) is kept as written, and the parameters are added to it.
    url.search = [url.search.slice(1), query].filter(Boolean).join("&");
    return url.toString();
  }

  const trimmedBase = trimTrailingSlashes(baseUrl ?? "");
  const joinedPath = pathSegments.join("/");
  let path = [trimmedBase, joinedPath]
    .filter((segment) => segment && segment.length > 0)
    .join(trimmedBase && joinedPath ? "/" : "");

  if (literalPath !== undefined) {
    path = `${trimTrailingSlashes(path)}${literalPath.startsWith("/") ? literalPath : `/${literalPath}`}`;
  }

  if (!path && !query) {
    return "";
  }

  if (!path) {
    return query ? `?${query}` : "";
  }

  return query ? `${path}?${query}` : path;
}

function buildQueryString(
  params: Record<string, ParamValue>,
  options?: QueryParamSerializationOptions
) {
  if (!params || Object.keys(params).length === 0) {
    return "";
  }

  const serializer = options?.serializer ?? undefined;
  if (serializer) {
    return serializer(params);
  }

  const arrayFormat = options?.arrayFormat ?? "repeat";
  const objectFormat = options?.objectFormat ?? "brackets";
  const search = new URLSearchParams();
  const append = (key: string, value: unknown) => {
    if (value === undefined || value === null) {
      return;
    }
    search.append(key, String(value));
  };

  const encode = (key: string, value: ParamValue) => {
    if (value === undefined || value === null) {
      return;
    }

    if (Array.isArray(value)) {
      const filtered = value.filter(
        (item) => item !== undefined && item !== null
      ) as ParamValue[];
      if (filtered.length === 0) {
        return;
      }
      switch (arrayFormat) {
        case "json": {
          append(key, JSON.stringify(filtered));
          return;
        }
        case "comma": {
          const joined = filtered.map((item) => String(item)).join(",");
          append(key, joined);
          return;
        }
        case "indices": {
          filtered.forEach((item, index) => {
            encode(`${key}[${index}]`, item);
          });
          return;
        }
        case "brackets": {
          filtered.forEach((item) => {
            encode(`${key}[]`, item);
          });
          return;
        }
        default: {
          filtered.forEach((item) => {
            encode(key, item);
          });
          return;
        }
      }
    }

    if (isPlainObject(value)) {
      if (objectFormat === "json") {
        append(key, JSON.stringify(value));
        return;
      }
      for (const [childKey, childValue] of Object.entries(
        value as Record<string, ParamValue>
      )) {
        const nextKey =
          objectFormat === "dot"
            ? `${key}.${childKey}`
            : `${key}[${childKey}]`;
        encode(nextKey, childValue);
      }
      return;
    }

    append(key, value);
  };

  for (const [key, value] of Object.entries(params)) {
    encode(key, value);
  }

  return search.toString();
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** A `{name}` in a route segment. */
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_.-]*)\}/g;

/** How many route segments are the route proper: the literal path of a `[literalPathSymbol]` call is written as is. */
export function routeLimit(request: HTTPRequest<unknown>) {
  return request.literalPathStart !== undefined && request.literalPathStart < request.route.length
    ? request.literalPathStart
    : request.route.length;
}

/** The `{placeholders}` of the segments, in order and without repeats. */
export function placeholdersIn(segments: readonly string[]): string[] {
  const names: string[] = [];
  for (const segment of segments) {
    for (const match of segment.matchAll(PLACEHOLDER)) {
      const name = match[1];
      if (name !== undefined && !names.includes(name)) {
        names.push(name);
      }
    }
  }
  return names;
}

/** The segments as a path: `/v1/jobs/{jobId}`. */
export function pathOf(segments: readonly string[]) {
  const joined = segments.map((segment) => trimSlashes(segment)).filter((segment) => segment.length > 0).join("/");
  return `/${joined}`;
}

/** A dot segment as a URL reads it: `.` or `..`, with `%2e` in either case standing for a dot. Bounded, so it is linear. */
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/**
 * The first piece of a route segment that the substitution makes a dot segment, or `undefined`. The pieces are split on
 * the `/` written in the route, so `jobs/{id}` is checked as `jobs` and `{id}`; the value itself is not split (it is
 * encoded, so its `/` cannot start a segment).
 */
function dotSegmentFrom(segment: string, values: Record<string, string | number>): string | undefined {
  for (const piece of segment.split("/")) {
    const filled = piece.replace(PLACEHOLDER, (whole, name: string) => {
      const value = values[name];
      return value === undefined || value === null ? whole : String(value);
    });
    if (filled !== piece && DOT_SEGMENT.test(filled)) {
      return filled;
    }
  }
  return undefined;
}

function fillSegment(segment: string, values: Record<string, string | number>) {
  return segment.replace(PLACEHOLDER, (whole, name: string) => {
    const value = values[name];
    return value === undefined || value === null ? whole : encodeURIComponent(String(value));
  });
}

function refreshDerivedTemplate(request: HTTPRequest<unknown>) {
  if (request.pathTemplate && (request.template === undefined || request.templateDerived)) {
    request.template = pathOf(request.pathTemplate);
    request.templateDerived = true;
  }
}
