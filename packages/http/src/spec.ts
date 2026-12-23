/**
 * What the client needs from an OpenAPI spec to name the operation a call belongs to. A loaded
 * `@autometa/openapi` spec (`loadSpec(...)`, or the generated `spec.ts`) fits as it is, so this
 * package does not depend on the OpenAPI package: the client only calls `match`.
 */

/** The operation a request matched in a spec. */
export interface HttpSpecMatch {
  /** The spec's `operationId`, or the id derived from the method and path. */
  readonly operationId: string;
  /** The spec's path template, such as `/v1/orders/{orderId}`. */
  readonly template: string;
  /**
   * True when more than one template fitted the request and the tie-break chose this one
   * (fewest parameter segments, then longest literal prefix).
   */
  readonly ambiguous: boolean;
}

/** A single operation exposed on an {@link HttpSpec} (structurally compatible with `@autometa/openapi`'s `SpecOperation`). */
export interface HttpSpecOperation {
  /** The `operationId`, or one derived from the method and path. */
  readonly id: string;
  /** The method. */
  readonly method: string;
  /** The path template, such as `/orders/{orderId}`. */
  readonly path: string;
  /** The documented responses, by status key. */
  readonly responses?: readonly { readonly status: string }[];
}

/** A spec a client can be given with `HTTP.create({ spec })` or `http.withSpec(spec)`. */
export interface HttpSpec {
  /** The name the spec goes by in reports. */
  readonly name: string;
  /** `sha256:` and the hex digest of the spec, so a report names the exact document it measured. */
  readonly hash: string;
  /**
   * The operation for a method and a request path **relative to the client's base URL**, such as
   * `/v1/orders/42`: no host, no query string. The spec strips its own `servers` path prefix.
   * `undefined` when the spec documents no such operation.
   */
  match(method: string, path: string): HttpSpecMatch | undefined;
  /** Optional list of operations in the spec (present on `@autometa/openapi` `SpecHandle`s). */
  readonly operations?: readonly HttpSpecOperation[];
  /** Optional operation lookup by `operationId` (present on `@autometa/openapi` `SpecHandle`s). */
  operation?(id: string): HttpSpecOperation;
}
