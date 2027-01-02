/**
 * The HTTP matchers and the `http` facet, as the suite tree's `defineMatcher` and `defineFacet` values (design HC6, D-101).
 *
 * The checks themselves are pure functions in `../assertions/http-checks` (they import nothing from the suite tree); this file
 * only wraps them. `httpClient(...)` brings both to the node that declares it and to every node below, so a node with the
 * client writes nothing. A node with no client opts in to the matchers by declaring them:
 * `assertions: { matchers: { ...httpMatchers } }`.
 */
import type { EnsureOptions } from "@autometa/assertions";
import { defineFacet, defineMatcher } from "@autometa/suite-tree";
import type { FacetChain, Narrowing } from "@autometa/suite-tree";
import {
  checkBeCacheable,
  checkHaveCorrelationId,
  checkHaveHeader,
  checkHaveStatus,
  type CacheControlExpectation,
  type HeaderExpectation,
  type HttpResponseLike,
} from "../assertions/http-checks";
import type { ExpectedStatuses, HTTPResponse, Narrowed } from "../http-response";
import type { HttpReplyOf } from "../ledger/replies";
import { lastHttpResponse, type HttpExchangeFilter } from "../ledger/ledger";
import type { StatusClass } from "../responses";
import type { ExpectedStatus } from "../status-expectation";
import type { StatusCode } from "../types";

/**
 * What a passed `toHaveStatus(expected)` proves about a response `R` the step holds: for a status, a class or a list of them,
 * the members of an `HTTPResponse` union that can have that status, each narrowed to it (`res.expect(...)`'s own rule). A
 * reason name, a comparison, a `number` that is not a literal, and a subject that is not an `HTTPResponse` narrow nothing.
 */
export type NarrowByStatus<R, E> = E extends StatusCode | StatusClass | readonly (StatusCode | StatusClass)[]
  ? // `any`: any response, whatever its body and status (a class is invariant in them, so `unknown` would leave most out).
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [R] extends [HTTPResponse<any, any>]
    ? Narrowed<R, ExpectedStatuses<E>>
    : R
  : R;

/** What `toHaveStatus` proves: it is what makes `ensure(res).toHaveStatus(202).value` the 202 member of the response union. */
export interface StatusNarrowing extends Narrowing {
  /** The type the subject has after `toHaveStatus` passes. */
  readonly to: NarrowByStatus<this["subject"], this["args"][0]>;
}

/**
 * The matchers `httpClient(...)` brings, and the ones a tree with no client declares to opt in. The subject is any object with
 * a numeric `status` and `headers` (a record or a `Headers`): an `HTTPResponse`, a fetch `Response` and any other response
 * object of that shape all fit with no adapter.
 *
 * - `toHaveStatus(expected)`: a status (`202`), a class (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`), or a
 *   list of these, any of which will do. On a hard, positive chain it narrows a response union to the matching members.
 * - `toHaveHeader(name, expected?)`: present, and when `expected` is given, its value matches (text, a `RegExp`, a list of
 *   values the header's comma list must hold, or a predicate).
 * - `toBeCacheable(expected?)`: `Cache-Control` allows caching and has the directives asked for.
 * - `toHaveCorrelationId(headerName?)`: the header (`x-correlation-id` unless named) is present and not blank.
 *
 * A failure shows the status, the header's value or the parsed directives, never the response, which holds its request.
 */
export const httpMatchers = Object.freeze({
  /** The status matches a code, class, reason name, comparison or list; it can narrow a response union. */
  toHaveStatus: defineMatcher<HttpResponseLike, [expected: ExpectedStatus], StatusNarrowing>({ check: checkHaveStatus }),
  /** A header is present and, when an expectation is given, matches it. */
  toHaveHeader: defineMatcher({
    check: (actual: HttpResponseLike, name: string, expected?: HeaderExpectation) => checkHaveHeader(actual, name, expected),
  }),
  /** `Cache-Control` allows caching and has the directives asked for. */
  toBeCacheable: defineMatcher({
    check: (actual: HttpResponseLike, expected?: CacheControlExpectation) => checkBeCacheable(actual, expected),
  }),
  /** The correlation header (`x-correlation-id` unless named) is present and not blank. */
  toHaveCorrelationId: defineMatcher({
    check: (actual: HttpResponseLike, headerName?: string) => checkHaveCorrelationId(actual, headerName),
  }),
});

/** The type of {@link httpMatchers}. */
export type HttpMatchers = typeof httpMatchers;

/**
 * `ensure.http.last(filter)`: the matchers over the response of the last call this scenario made that matches the filter.
 * It reads the scenario's ledger, not a member of the world, so it needs nothing of the node beyond being brought by the
 * client that wrote the ledger. The chain follows the node's mode, and `ensure.not.http.last(filter)` is negated.
 *
 * It is read both ways, so its chain proves nothing about the reply (`FacetChain`): `.value` is the reply as recorded. To
 * read a narrowed body, assert on a response you hold: `ensure(res).toHaveStatus(202).value.data`.
 */
export const httpFacet = defineFacet(({ ensure }) => ({
  last: <const F extends HttpExchangeFilter>(filter: F, options?: EnsureOptions) =>
    ensure(lastHttpResponse(filter), options) as unknown as FacetChain<HttpReplyOf<F>, HttpMatchers>,
}));
