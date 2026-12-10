import {
  defineFacet,
  ensureHttp,
  type FacetContext,
  type HTTPResponse,
  type HttpEnsureChain,
  type HttpResponseLike,
  type HeaderExpectation,
  type CacheControlExpectation,
  type StatusExpectation,
} from "@autometa/core";
import type { TableRecord } from "@autometa/core/gherkin";

import { normalizeValue, resolveJsonPath } from "./json";

/** What the assertions read of the Brew Buddy client: the last response, and its body. */
export interface ResponseSource {
  readonly lastResponse?: HTTPResponse<unknown> | undefined;
  readonly lastResponseBody?: unknown;
}

interface Placeholder {
  readonly __placeholder: "timestamp";
}

type ExpectedValue = unknown | Placeholder;

type PathExpectation = {
  readonly path: string;
  readonly value: ExpectedValue;
};

export function requireResponse(client: ResponseSource): HTTPResponse<unknown> {
  if (!client.lastResponse) {
    throw new Error("No HTTP response recorded for the current scenario.");
  }
  return client.lastResponse;
}

/**
 * What the facets read of the suite's world: the `client` fixture of `suite.ts`. A facet says what it needs by typing its
 * context with it (`FacetContext<ClientNeed>`), and the node that declares the facet has to provide it.
 */
export interface ClientNeed {
  readonly app: { readonly client: ResponseSource };
}

/** The part of a facet's context the assertions below use, so they can be exercised without a suite. */
export type AssertionContext = Pick<FacetContext, "ensure" | "isNot">;

interface ResponseAssertions {
  readonly ensure: () => HttpEnsureChain<HttpResponseLike>;
  hasStatus(expectation: StatusExpectation): void;
  hasHeader(name: string, expectation?: HeaderExpectation): void;
  isCacheable(expectation?: CacheControlExpectation): void;
  hasCorrelationId(headerName?: string): void;
}

interface JsonAssertions {
  contains(expectations: Iterable<PathExpectation>): void;
  array(path: string): unknown[];
}

/**
 * `ensure.response.hasStatus(200)` and, with no method of its own for it, `ensure.not.response.hasStatus(404)`. The HTTP
 * chain has its own negation, so the facet hands it `isNot` (a check written by hand).
 */
const responseAssertions = ({ isNot }: AssertionContext, client: ResponseSource): ResponseAssertions => {
  const label = "http response";
  const chain = (detail?: string): HttpEnsureChain<HttpResponseLike> => {
    const received = requireResponse(client);
    return ensureHttp(received, {
      label: detail ? `${label} (${detail})` : label,
      negated: isNot,
    });
  };

  return {
    ensure: chain,
    hasStatus(expectation: StatusExpectation) {
      chain(`status ${expectation}`).toHaveStatus(expectation);
    },
    hasHeader(name: string, expectation?: HeaderExpectation) {
      chain(`header ${name}`).toHaveHeader(name, expectation);
    },
    isCacheable(expectation?: CacheControlExpectation) {
      chain("cacheability").toBeCacheable(expectation);
    },
    hasCorrelationId(headerName?: string) {
      chain(`correlation id${headerName ? ` (${headerName})` : ""}`).toHaveCorrelationId(headerName);
    },
  };
};

/** `ensure.json.contains(...)`: the facet's `ensure` is negated under `ensure.not.json`, so it needs no code for that. */
const jsonAssertions = ({ ensure }: AssertionContext, client: ResponseSource): JsonAssertions => {
  const bodyLabel = "response json";
  const ensureBody = () =>
    // IMPORTANT: Negation (`ensure.not.json.*`) should invert the assertions, not the
    // preconditions needed to evaluate them: `ensure.always` is not negated.
    ensure.always(client.lastResponseBody, { label: bodyLabel }).toBeDefined()
      .value;

  return {
    contains(expectations: Iterable<PathExpectation>) {
      const body = ensureBody();
      for (const { path, value } of expectations) {
        const label = `json path ${path}`;
        const resolved = resolveJsonPath(body, path);
        const actual = ensure(resolved, { label }).value;

        if (isTimestampPlaceholder(value)) {
          ensure(typeof actual, { label: `Expected ${path} to be a timestamp string.` }).toStrictEqual("string");
          ensure(String(actual).length > 0, { label: `Expected ${path} to contain a non-empty timestamp.` }).toBeTruthy();
          continue;
        }

        ensure(actual, { label: `Value at path ${path} mismatch.` }).toEqual(value);
      }
    },
    array(path: string) {
      const body = ensureBody();
      const label = `json path ${path}`;
      const resolved = resolveJsonPath(body, path);
      return ensure(resolved, { label }).toBeInstanceOf(Array).value as unknown[];
    },
  };
};

/** `assertions: { facets: { response, json } }`: each reads the scenario's `client` fixture from the world it is built for. */
export const response = defineFacet(
  (context: FacetContext<ClientNeed>) => responseAssertions(context, context.world.app.client)
);
export const json = defineFacet(
  (context: FacetContext<ClientNeed>) => jsonAssertions(context, context.world.app.client)
);

export { jsonAssertions, responseAssertions };

export function toPathExpectations(records: readonly TableRecord[]): PathExpectation[] {
  return records.map((record) => {
    const rawPath = record.path;
    if (rawPath === undefined || rawPath === null) {
      throw new Error('Expectation table row is missing a "path" column');
    }
    const path = String(rawPath);
    if (!path.trim()) {
      throw new Error('Expectation table row contains an empty "path" value');
    }
    return {
      path,
      value: normalizeValue(record.value),
    };
  });
}

function isTimestampPlaceholder(value: unknown): value is Placeholder {
  return Boolean(
    value &&
      typeof value === "object" &&
      (value as Partial<Placeholder>).__placeholder === "timestamp"
  );
}
