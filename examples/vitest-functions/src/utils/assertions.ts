import {
  ensureHttp,
  type HTTPResponse,
  type HttpEnsureChain,
  type HttpResponseLike,
  type HeaderExpectation,
  type CacheControlExpectation,
  type StatusExpectation,
} from "@autometa/core";
import type { AssertionPlugin, EnsurePluginFacets } from "@autometa/core";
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

interface ResponseAssertions {
  readonly ensure: () => HttpEnsureChain<HttpResponseLike>;
  hasStatus(expectation: StatusExpectation): void;
  hasStatusNot(expectation: StatusExpectation): void;
  hasHeader(name: string, expectation?: HeaderExpectation): void;
  hasHeaderNot(name: string, expectation?: HeaderExpectation): void;
  isCacheable(expectation?: CacheControlExpectation): void;
  hasCorrelationId(headerName?: string): void;
}

interface JsonAssertions {
  contains(expectations: Iterable<PathExpectation>): void;
  array(path: string): unknown[];
}

const responsePlugin: AssertionPlugin<ResponseSource, ResponseAssertions> = ({ ensure, isNot }) =>
  (client) => {
    const label = "http response";
    const chain = (detail?: string): HttpEnsureChain<HttpResponseLike> => {
      const response = requireResponse(client);
      return ensureHttp(response, {
        label: detail ? `${label} (${detail})` : label,
        negated: isNot,
      });
    };

    return {
      ensure: chain,
      hasStatus(expectation: StatusExpectation) {
        chain(`status ${expectation}`).toHaveStatus(expectation);
      },
      hasStatusNot(expectation: StatusExpectation) {
        chain(`status not ${expectation}`).not.toHaveStatus(expectation);
      },
      hasHeader(name: string, expectation?: HeaderExpectation) {
        chain(`header ${name}`).toHaveHeader(name, expectation);
      },
      hasHeaderNot(name: string, expectation?: HeaderExpectation) {
        chain(`header ${name} not`).not.toHaveHeader(name, expectation);
      },
      isCacheable(expectation?: CacheControlExpectation) {
        chain("cacheability").toBeCacheable(expectation);
      },
      hasCorrelationId(headerName?: string) {
        chain(`correlation id${headerName ? ` (${headerName})` : ""}`).toHaveCorrelationId(headerName);
      },
    };
  };

const jsonPlugin: AssertionPlugin<ResponseSource, JsonAssertions> = ({ ensure }) =>
  (client) => {
    const bodyLabel = "response json";
    const ensureBody = () =>
      // IMPORTANT: Plugin-level negation (`ensure.not.json.*`) should invert the
      // assertions, not the preconditions needed to evaluate them.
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

export const brewBuddyPlugins = {
  response: responsePlugin,
  json: jsonPlugin,
} as const;

export type BrewBuddyEnsureFacets = EnsurePluginFacets<
  ResponseSource,
  typeof brewBuddyPlugins
>;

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
