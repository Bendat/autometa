import { EnsureError, type EnsureOptions } from "@autometa/assertions";

import {
  checkBeCacheable,
  checkHaveCorrelationId,
  checkHaveHeader,
  type CacheControlExpectation,
  type HeaderExpectation,
  type HttpCheckVerdict,
  type HttpResponseLike,
} from "./http-checks";

export type { CacheControlExpectation, HeaderExpectation, HttpResponseLike };

export type StatusExpectation =
  | number
  | `${1 | 2 | 3 | 4 | 5}xx`
  | readonly [number, number]
  | { readonly min: number; readonly max: number }
  | ((status: number) => boolean);

export interface HttpEnsureChain<
  T extends HttpResponseLike = HttpResponseLike
> {
  readonly value: T;
  readonly not: HttpEnsureChain<T>;
  toHaveStatus(expectation: StatusExpectation): HttpEnsureChain<T>;
  toHaveHeader(
    name: string,
    expectation?: HeaderExpectation
  ): HttpEnsureChain<T>;
  toBeCacheable(expectation?: CacheControlExpectation): HttpEnsureChain<T>;
  toHaveCorrelationId(headerName?: string): HttpEnsureChain<T>;
}

type EnsureErrorDetails = ConstructorParameters<typeof EnsureError>[0];

export function ensureHttp<T extends HttpResponseLike>(
  response: T,
  options: EnsureOptions & { readonly negated?: boolean } = {}
): HttpEnsureChain<T> {
  return new HttpEnsureChainImpl<T>(response, {
    ...(options.label ? { label: options.label } : {}),
    negated: Boolean(options.negated),
  });
}

class HttpEnsureChainImpl<T extends HttpResponseLike>
  implements HttpEnsureChain<T>
{
  public readonly value: T;
  private readonly label: string | undefined;
  private readonly negated: boolean;

  constructor(
    value: T,
    state: { readonly label?: string; readonly negated: boolean }
  ) {
    this.value = value;
    this.label = state.label;
    this.negated = state.negated;
  }

  public get not(): HttpEnsureChain<T> {
    return new HttpEnsureChainImpl(this.value, {
      ...(this.label ? { label: this.label } : {}),
      negated: !this.negated,
    });
  }

  public toHaveStatus(expectation: StatusExpectation): HttpEnsureChain<T> {
    const { pass, description } = matchesStatus(
      this.value.status,
      expectation
    );
    if (shouldFail(pass, this.negated)) {
      const baseMessage = this.negated
        ? `Expected response status not to be ${description}`
        : `Expected response status to be ${description}`;
      this.fail({
        matcher: "toHaveStatus",
        message: baseMessage,
        actual: this.value.status,
        expected: description,
      });
    }
    return this;
  }

  public toHaveHeader(
    name: string,
    expectation?: HeaderExpectation
  ): HttpEnsureChain<T> {
    return this.judge("toHaveHeader", checkHaveHeader(this.value, name, expectation));
  }

  public toBeCacheable(
    expectation: CacheControlExpectation = {}
  ): HttpEnsureChain<T> {
    return this.judge("toBeCacheable", checkBeCacheable(this.value, expectation));
  }

  public toHaveCorrelationId(
    headerName = "x-correlation-id"
  ): HttpEnsureChain<T> {
    return this.judge("toHaveCorrelationId", checkHaveCorrelationId(this.value, headerName));
  }

  /** The check's verdict, as this chain fails on it: the same checks the HTTP matchers run (`http-checks.ts`). */
  private judge(matcher: string, verdict: HttpCheckVerdict): HttpEnsureChain<T> {
    if (shouldFail(verdict.pass, this.negated)) {
      this.fail({
        matcher,
        message: verdict.message(this.negated),
        actual: verdict.actual,
        ...(verdict.expected !== undefined ? { expected: verdict.expected } : {}),
      });
    }
    return this;
  }

  private fail(details: Omit<EnsureErrorDetails, "receivedLabel">): never {
    const merged: EnsureErrorDetails = {
      ...details,
      ...(this.label ? { receivedLabel: this.label } : {}),
    };
    throw new EnsureError(merged);
  }
}

function shouldFail(pass: boolean, negated: boolean): boolean {
  return negated ? pass : !pass;
}

function matchesStatus(
  status: number,
  expectation: StatusExpectation
): {
  pass: boolean;
  description: string;
} {
  if (typeof expectation === "number") {
    return {
      pass: status === expectation,
      description: expectation.toString(),
    };
  }

  if (typeof expectation === "string") {
    const digit = Number.parseInt(expectation.charAt(0), 10);
    if (!Number.isNaN(digit) && expectation.endsWith("xx")) {
      const min = digit * 100;
      return {
        pass: status >= min && status < min + 100,
        description: `${digit}xx`,
      };
    }
    return {
      pass: status.toString() === expectation,
      description: expectation,
    };
  }

  if (Array.isArray(expectation)) {
    const [min, max] = expectation;
    return {
      pass: status >= min && status <= max,
      description: `[${min}, ${max}]`,
    };
  }

  if (typeof expectation === "function") {
    return {
      pass: expectation(status),
      description: "predicate(status)",
    };
  }

  const range = expectation as { readonly min: number; readonly max: number };
  return {
    pass: status >= range.min && status <= range.max,
    description: `[${range.min}, ${range.max}]`,
  };
}
