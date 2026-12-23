import { HTTPStatusError } from "./errors";
import type { HTTPRequest } from "./http-request";
import type { RedirectHop } from "./redirects";
import type { StatusClass, StatusesOf } from "./responses";
import { parseExpectation } from "./status-expectation";
import type { StatusCode } from "./types";

/** The statuses an `expect(...)` argument that narrows stands for: a code, a class, or a list of them. */
export type ExpectedStatuses<E> = E extends number
  ? E
  : E extends StatusClass
    ? StatusesOf<E>
    : E extends readonly (infer Item)[]
      ? ExpectedStatuses<Item>
      : never;

/** The members of a response union that can have one of `Statuses`, each narrowed to those statuses. */
export type Narrowed<R, Statuses extends number> =
  R extends HTTPResponse<infer Body, infer Status>
    ? [Extract<Status, Statuses>] extends [never]
      ? never
      : HTTPResponse<Body, Extract<Status, Statuses>>
    : never;

/**
 * Immutable view of a completed HTTP response produced by {@link HTTP}.
 *
 * Use {@link HTTPResponseBuilder} to clone or modify instances in a safe way.
 */
export class HTTPResponse<T = unknown, S extends number = StatusCode> {
  /**
   * HTTP status code returned by the remote service. On a response typed by `.returns({ ... })` this is the literal
   * status (or union of statuses) the member of the response union stands for, so `if (res.status === 202)` narrows
   * `res.data` to that status's schema.
   */
  status!: S;

  /**
   * Human-readable text accompanying {@link status}.
   */
  statusText = "";

  /**
   * Response payload after all transformations and schema validation.
   */
  data!: T;

  /**
   * Normalised response headers keyed by lowercase header names.
   */
  headers: Record<string, string> = {};

  /**
   * Original request that produced this response.
   */
  request!: HTTPRequest<unknown>;

  /**
   * The redirects the client followed to reach this response, in order: the status, the URL asked and the `Location` of each
   * hop. Empty when the first answer was the response, and always empty under `redirects: "manual"`, where the 3xx is the
   * response. The URLs are as they were sent: a failure or a report shows them with their credentials masked.
   */
  redirects: readonly RedirectHop[] = [];

  /**
   * Creates a shallow clone from an existing response instance.
   */
  static fromRaw<T, S extends number = StatusCode>(response: HTTPResponse<T, S>) {
    const next = new HTTPResponse<T, S>();
    next.status = response.status;
    next.statusText = response.statusText;
    next.data = response.data;
    next.headers = { ...response.headers };
    next.request = response.request;
    next.redirects = response.redirects;
    return next;
  }

  /**
   * A precondition on the status: the response itself when it has one of the statuses expected, and otherwise an
   * `HTTPStatusError` (a failure, with no code) that says the method, the URL and the status, with the exchange attached. It is hard: it throws
   * at once, even among soft assertions, because the next line uses what it narrows (decision D-28 item 3). A response with
   * the wrong status resolves like any other, so a step that never looks at the status passes; this is how it looks.
   *
   * It takes a status, a class, a reason name or a comparison:
   *
   * ```ts
   * const job = res.expect(202).data;        // typed by the schema for 202 when the request has `.returns({ 202: Schema })`
   * res.expect("2xx");                       // any success
   * res.expect("Created");                   // by name, in any casing
   * res.expect("<500");                      // anything but a server error
   * res.expect([200, 204]);                  // any of these
   * ```
   *
   * A status, a class and a list of them narrow `status` and `data`. A name or a comparison is checked when it runs, and the
   * type is left as it was. Use `ensure(res).toHaveStatus(...)` when the status is what the step is testing.
   */
  expect<Self extends HTTPResponse<unknown, number>, E extends StatusCode | StatusClass | readonly (StatusCode | StatusClass)[]>(
    this: Self,
    expected: E
  ): Narrowed<Self, ExpectedStatuses<E>>;
  expect<Self extends HTTPResponse<unknown, number>>(
    this: Self,
    expected: string | readonly (number | string)[]
  ): Self;
  expect(expected: number | string | readonly (number | string)[]): unknown {
    const parsed = parseExpectation(expected);
    if (!parsed.matches(this.status)) {
      throw new HTTPStatusError(this.request, this, parsed.label);
    }
    return this;
  }

  mapData<K>(value: K): HTTPResponse<K>;
  mapData<K>(transform: (response: T) => K): HTTPResponse<K>;
  /**
   * Returns a new response with identical metadata but a transformed payload.
   *
   * A function is called with `data`; any other value becomes the new `data`. Give the type argument with a function, or
   * the first overload infers the function itself as the new data's type.
   *
   * @example
   * ```ts
   * type Product = { name: string };
   * const product = await http.route("products", 1).returns<Product>().get();
   * const named = product.mapData<string>((body) => body.name);
   * ```
   */
  mapData<K>(transform: K | ((response: T) => K)): HTTPResponse<K> {
    const nextValue =
      typeof transform === "function" ? (transform as (input: T) => K)(this.data) : transform;
    return new HTTPResponseBuilder()
      .status(this.status as StatusCode)
      .statusText(this.statusText)
      .headers(this.headers)
      .request(this.request)
      .redirects(this.redirects)
      .data(nextValue)
      .build() as HTTPResponse<K>;
  }
}

/**
 * Fluent builder used by {@link HTTP} to create {@link HTTPResponse} instances.
 */
export class HTTPResponseBuilder {
  private response = new HTTPResponse();

  /**
   * Creates a new empty builder.
   */
  static create() {
    return new HTTPResponseBuilder();
  }

  /**
   * Produces a new builder seeded with the current response state.
   */
  derive() {
    return HTTPResponseBuilder.create()
      .status(this.response.status)
      .statusText(this.response.statusText)
      .headers({ ...this.response.headers })
      .request(this.response.request)
      .redirects(this.response.redirects)
      .data(this.response.data);
  }

  /**
   * Sets the response status code.
   */
  status(code: StatusCode) {
    this.response.status = code;
    return this;
  }

  /**
   * Sets the textual status message.
   */
  statusText(text: string) {
    this.response.statusText = text;
    return this;
  }

  /**
   * Attaches the response payload.
   */
  data<T>(data: T) {
    this.response.data = data;
    return this;
  }

  /**
   * Replaces the entire headers collection.
   */
  headers(dict: Record<string, string>) {
    this.response.headers = { ...dict };
    return this;
  }

  /**
   * Sets or overrides a single response header.
   */
  header(name: string, value: string) {
    this.response.headers[name] = value;
    return this;
  }

  /**
   * References the originating request.
   */
  request(request: HTTPRequest<unknown>) {
    this.response.request = request;
    return this;
  }

  /**
   * Records the redirects followed to reach the response.
   */
  redirects(hops: readonly RedirectHop[]) {
    this.response.redirects = [...hops];
    return this;
  }

  /**
   * Builds the immutable {@link HTTPResponse} instance.
   */
  build() {
    return this.response;
  }
}
