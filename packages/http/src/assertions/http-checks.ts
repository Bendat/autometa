/**
 * The checks behind the HTTP matchers (`toHaveStatus`, `toHaveHeader`, `toBeCacheable`, `toHaveCorrelationId`), as pure
 * functions of a response. They import nothing from the suite tree (D-101 2.5): `@autometa/http/runner` wraps each in
 * `defineMatcher`, and the same functions can sit under any other matcher chain later.
 *
 * Each returns a verdict: whether the response passes, a message that is a function of whether the check was negated, and
 * what a failure shows. A failure shows the **status**, the **header's value** or the **parsed directives**, never the
 * response: a response holds its request, and the request's headers may carry a token that is not a declared secret.
 */
import { parseExpectation, type ExpectedStatus } from "../status-expectation";

type HeadersLike = {
  get(name: string): string | null;
  has?(name: string): boolean;
  entries?: () => IterableIterator<[string, string]>;
  [Symbol.iterator]?: () => IterableIterator<[string, string]>;
};

type HeaderSource = HeadersLike | Record<string, unknown>;

/**
 * What the HTTP matchers read of a response: a numeric `status` and `headers` (a record or a `Headers`). An
 * {@link HTTPResponse}, a fetch `Response` and any other response object of that shape all fit with no adapter.
 */
export type HttpResponseLike = {
  /** The status code. */
  status: number;
  /** The status text; no check reads it. */
  statusText?: string;
  /** A `Headers` or a record; names are matched without case. */
  headers: HeaderSource;
  /** The body; no check reads it. */
  data?: unknown;
  /** No check reads it. */
  raw?: unknown;
};

/** A header value to match: exact text, a `RegExp`, values its comma list must hold, or a predicate. */
export type HeaderExpectation = string | RegExp | readonly string[] | ((value: string) => boolean);

/** The `Cache-Control` directives `toBeCacheable` asks for; a key left out is not checked. */
export interface CacheControlExpectation {
  /** The `public` or `private` directive must be present. */
  readonly cacheability?: "public" | "private";
  /** The exact `max-age`, or bounds on it. */
  readonly maxAge?: number | { readonly min?: number; readonly max?: number };
  /** The exact `s-maxage`. */
  readonly sMaxAge?: number;
  /** When `true`, `must-revalidate` or `proxy-revalidate` must be present. */
  readonly revalidate?: boolean;
  /** When `true`, `immutable` must be present. */
  readonly immutable?: boolean;
}

/**
 * What a check answers. It has the shape of the suite tree's `MatcherVerdict` (`message` is a function of `negated`;
 * `actual` and `expected` are what the failure shows after `Received:` and `Expected:`), without importing it.
 */
export interface HttpCheckVerdict {
  /** Whether the response passes, before any negation. */
  readonly pass: boolean;
  /** The failure message, given whether the check was negated. */
  readonly message: (negated: boolean) => string;
  /** What a failure shows as received. */
  readonly actual: unknown;
  /** What a failure shows as expected. */
  readonly expected?: unknown;
}

/** The header that carries a request's correlation id unless the check is told another. */
const DEFAULT_CORRELATION_HEADER = "x-correlation-id";

/**
 * `toHaveStatus(expected)`: the status is `expected`, in the grammar of `res.expect(...)`: a code (`202`), a class
 * (`"2xx"`), a reason name (`"Created"`), a comparison (`"<500"`), or a list of these, any of which will do. An
 * expectation that is none of these throws AM4104 (a usage error, not a failed check).
 */
export function checkHaveStatus(actual: HttpResponseLike, expected: ExpectedStatus): HttpCheckVerdict {
  const parsed = parseExpectation(expected, "toHaveStatus(...)");
  return {
    pass: parsed.matches(actual.status),
    message: (negated) =>
      negated ? `Expected response status not to be ${parsed.label}` : `Expected response status to be ${parsed.label}`,
    actual: actual.status,
    expected: parsed.label,
  };
}

/** `toHaveHeader(name, expected?)`: the header is present, and when `expected` is given, its value matches. */
export function checkHaveHeader(actual: HttpResponseLike, name: string, expected?: HeaderExpectation): HttpCheckVerdict {
  const value = normalizeHeaders(actual.headers)[name.toLowerCase()];
  if (expected === undefined) {
    return {
      pass: value !== undefined,
      message: (negated) => (negated ? `Expected response not to include header ${name}` : `Expected response to include header ${name}`),
      actual: value ?? "<missing>",
      expected: name,
    };
  }
  return {
    pass: matchHeaderValue(value, expected),
    message: (negated) => (negated ? `Expected header ${name} not to match` : `Expected header ${name} to match`),
    actual: value ?? "<missing>",
    expected,
  };
}

/**
 * `toBeCacheable(expected?)`: `Cache-Control` is present, allows caching (no `no-store`, no `no-cache`), and has the
 * directives `expected` asks for. A response without the header is not cacheable, so `.not` passes on it.
 */
export function checkBeCacheable(actual: HttpResponseLike, expected: CacheControlExpectation = {}): HttpCheckVerdict {
  const cacheControl = normalizeHeaders(actual.headers)["cache-control"];
  if (!cacheControl) {
    return {
      pass: false,
      message: () => "Expected Cache-Control header to be present",
      actual: "<missing>",
    };
  }
  const directives = parseCacheControl(cacheControl);
  const impliedCacheable = !("no-store" in directives || "no-cache" in directives);
  return {
    pass: impliedCacheable && evaluateCacheExpectations(directives, expected),
    message: (negated) =>
      negated ? "Expected response not to advertise cacheable directives" : "Expected response to advertise cacheable directives",
    actual: directives,
    expected,
  };
}

/** `toHaveCorrelationId(headerName?)`: the header (`x-correlation-id` unless named) is present and not blank. */
export function checkHaveCorrelationId(actual: HttpResponseLike, headerName: string = DEFAULT_CORRELATION_HEADER): HttpCheckVerdict {
  const value = normalizeHeaders(actual.headers)[headerName.toLowerCase()];
  return {
    pass: typeof value === "string" && value.trim().length > 0,
    message: (negated) =>
      negated ? `Expected header ${headerName} to be missing or empty` : `Expected header ${headerName} to be present`,
    actual: value ?? "<missing>",
    expected: headerName,
  };
}

/** The four checks by matcher name. */
export const httpChecks = Object.freeze({
  /**
   * Whether the status matches a code, class, reason name, comparison or list of them.
   *
   * @example
   * ```ts
   * import { httpChecks } from "@autometa/http";
   *
   * const verdict = httpChecks.toHaveStatus({ status: 201, headers: {} }, "2xx");
   * ```
   */
  toHaveStatus: checkHaveStatus,
  /**
   * Whether a header is present and, when an expectation is given, matches it.
   *
   * @example
   * ```ts
   * import { httpChecks } from "@autometa/http";
   *
   * const verdict = httpChecks.toHaveHeader({ status: 200, headers: { "content-type": "application/json" } }, "content-type", /json/);
   * ```
   */
  toHaveHeader: checkHaveHeader,
  /**
   * Whether `Cache-Control` is present, allows caching and has the directives asked for.
   *
   * @example
   * ```ts
   * import { httpChecks } from "@autometa/http";
   *
   * const verdict = httpChecks.toBeCacheable({ status: 200, headers: { "cache-control": "public, max-age=60" } }, { maxAge: 60 });
   * ```
   */
  toBeCacheable: checkBeCacheable,
  /**
   * Whether the correlation header (`x-correlation-id` unless named) is present and not blank.
   *
   * @example
   * ```ts
   * import { httpChecks } from "@autometa/http";
   *
   * const verdict = httpChecks.toHaveCorrelationId({ status: 200, headers: { "x-correlation-id": "order-7" } });
   * ```
   */
  toHaveCorrelationId: checkHaveCorrelationId,
});

/** A response's headers with lower-case names, whether it holds a `Headers` or a record. */
export function normalizeHeaders(source: HeaderSource): Record<string, string> {
  const result: Record<string, string> = {};

  // Headers instance (or anything structurally compatible)
  if (typeof (source as HeadersLike).get === "function") {
    const entries = (source as HeadersLike).entries;
    const iterator = entries ? entries.call(source) : (source as HeadersLike)[Symbol.iterator]?.call(source);
    if (iterator) {
      for (const [name, value] of iterator) {
        result[String(name).toLowerCase()] = String(value);
      }
      return result;
    }
  }

  // Plain record
  for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
    result[String(key).toLowerCase()] = String(value);
  }

  return result;
}

function matchHeaderValue(actual: string | undefined, expected: HeaderExpectation): boolean {
  if (actual === undefined) {
    return false;
  }

  if (typeof expected === "string") {
    return actual === expected;
  }

  if (expected instanceof RegExp) {
    return expected.test(actual);
  }

  if (Array.isArray(expected as unknown[])) {
    const list = expected as readonly string[];
    const actualParts = actual
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    return list.every((value) => actualParts.includes(value));
  }

  return (expected as (value: string) => boolean)(actual);
}

type CacheDirectives = Record<string, string | true>;

function parseCacheControl(value: string): CacheDirectives {
  const directives: CacheDirectives = {};
  for (const segment of value.split(",")) {
    const trimmed = segment.trim();
    if (!trimmed) {
      continue;
    }
    const [rawName, rawParameter] = trimmed.split("=", 2);
    const name = rawName?.trim();
    if (!name) {
      continue;
    }
    if (rawParameter === undefined) {
      directives[name.toLowerCase()] = true;
      continue;
    }
    const parameter = rawParameter.trim().replace(/^"|"$/g, "");
    directives[name.toLowerCase()] = parameter;
  }
  return directives;
}

function evaluateCacheExpectations(directives: CacheDirectives, expectation: CacheControlExpectation): boolean {
  if (expectation.cacheability) {
    if (!(expectation.cacheability in directives)) {
      return false;
    }
  }

  if (expectation.maxAge !== undefined) {
    const raw = directives["max-age"];
    if (typeof raw !== "string") {
      return false;
    }
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      return false;
    }
    if (typeof expectation.maxAge === "number") {
      if (parsed !== expectation.maxAge) {
        return false;
      }
    } else {
      const { min, max } = expectation.maxAge;
      if (min !== undefined && parsed < min) {
        return false;
      }
      if (max !== undefined && parsed > max) {
        return false;
      }
    }
  }

  if (expectation.sMaxAge !== undefined) {
    const raw = directives["s-maxage"];
    if (typeof raw !== "string") {
      return false;
    }
    const parsed = Number.parseInt(raw, 10);
    if (Number.isNaN(parsed) || parsed !== expectation.sMaxAge) {
      return false;
    }
  }

  if (expectation.revalidate) {
    if (!("must-revalidate" in directives || "proxy-revalidate" in directives)) {
      return false;
    }
  }

  if (expectation.immutable && !("immutable" in directives)) {
    return false;
  }

  return true;
}
