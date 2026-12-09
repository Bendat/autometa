import type { AssertionPlugin, EnsureOptions } from "@autometa/assertions";

import type { HTTPResponse } from "../http-response";
import { lastHttpResponse, type HttpExchangeFilter } from "../ledger/ledger";
import {
  ensureHttp,
  type HttpEnsureChain,
  type HttpResponseLike,
} from "./http-ensure";

/**
 * Callable facet attached as `ensure.http(...)`.
 *
 * Supports plugin-level negation: `ensure.not.http(response)`.
 * Also supports chain-level negation: `ensure.http(response).not...`.
 */
export type HttpAssertionsFacet = (<T = unknown>(
  response: HttpResponseLike | HTTPResponse<T>,
  options?: EnsureOptions
) => HttpEnsureChain<HttpResponseLike>) & {
  /**
   * `ensure.http.last({ method, path, operationId })`: the same matchers, over the response of the last call this
   * scenario made that matches the filter, without passing the response around. Throws AM4107 when none matches.
   *
   * @example
   * ensure.http.last({ method: "POST", path: "/v1/jobs" }).toHaveStatus(202);
   */
  last(filter: HttpExchangeFilter, options?: EnsureOptions): HttpEnsureChain<HttpResponseLike>;
};

/**
 * Assertion plugin that provides HTTP response matchers as a facet.
 *
 * This keeps the base `ensure(value)` matcher chain domain-agnostic.
 */
export const httpAssertionsPlugin = <World>(): AssertionPlugin<World, HttpAssertionsFacet> =>
  ({ isNot }) =>
  (_world) => {
    const chainFor = (response: HttpResponseLike, options?: EnsureOptions) =>
      ensureHttp(response, {
        ...(options?.label ? { label: options.label } : {}),
        negated: isNot,
      });

    const call = <T = unknown>(response: HttpResponseLike | HTTPResponse<T>, options?: EnsureOptions) =>
      chainFor(response as HttpResponseLike, options);
    const last = (filter: HttpExchangeFilter, options?: EnsureOptions) =>
      chainFor(lastHttpResponse(filter) as HttpResponseLike, options);

    const facet: HttpAssertionsFacet = Object.assign(call, { last });
    return facet;
  };
