import { isDeepStrictEqual } from "node:util";

import { recordCheck } from "@autometa/assertions/internal";
import type { Masking } from "../masking";
import { shownExpected, shownHeaderSides, type Comparison } from "./masked-comparison";

/*
 * The assertion records of the header and body steps. A record holds what was received and expected once the client's mask
 * rules have been applied to both, as the exchange ledger applies them (declared secrets are masked as the row is written),
 * and says values were withheld only where a mask did hide something.
 */

interface Outcome {
  readonly label: string;
  readonly mode: "hard" | "soft" | undefined;
  /** The masked words of the failed comparison; absent when it passed. */
  readonly failure?: string;
}

const base = ({ label, mode, failure }: Outcome) => ({
  label,
  mode: mode ?? ("hard" as const),
  passed: failure === undefined,
  ...(failure !== undefined ? { message: failure } : {}),
});

/** An `objectContaining` or `arrayContaining` of the step's expected side, as the values it was made of. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(plain);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const matcher = value as { asymmetricMatch?: unknown; sample?: unknown; toString(): string };
  if (typeof matcher.asymmetricMatch === "function") {
    const kind = matcher.toString();
    return kind === "ObjectContaining" || kind === "ArrayContaining" ? plain(matcher.sample) : value;
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (prototype !== Object.prototype && prototype !== null) {
    return value;
  }
  return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, plain(part)]));
}

export function recordHeader(
  outcome: Outcome & { readonly name: string; readonly actual: unknown; readonly expected: unknown; readonly masking: Masking }
): void {
  const { name, actual, expected, masking } = outcome;
  recordCheck({
    ...base(outcome),
    matcher: "header",
    values: () => {
      const shown = shownHeaderSides(name, actual, expected, masking);
      return { ...shown, withheld: shown.actual !== actual || shown.expected !== expected };
    },
  });
}

export function recordBody(
  outcome: Outcome & { readonly comparison: () => Comparison; readonly masking: Masking; readonly contains?: boolean }
): void {
  const { comparison, masking } = outcome;
  recordCheck({
    ...base(outcome),
    matcher: "body",
    ...(outcome.contains ? { expectedPrefix: "at least " } : {}),
    values: () => {
      const compared = comparison();
      const expected = shownExpected(compared, masking);
      return {
        actual: compared.shown,
        expected: plain(expected),
        withheld: !isDeepStrictEqual(compared.shown, compared.actual) || !isDeepStrictEqual(expected, compared.expected),
      };
    },
  });
}
