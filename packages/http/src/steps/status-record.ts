import { recordCheck } from "@autometa/assertions/internal";
import { describeStatus, formatStatus, matchesStatus, type ParsedStatus } from "./status";

/** A status as a row's sentence says it: "201" rather than "201 (Created)". */
const written = (expected: ParsedStatus): string => {
  if (expected.kind === "exact") {
    return String(expected.code);
  }
  return expected.kind === "anyOf" ? expected.items.map(written).join(" or ") : describeStatus(expected);
};

/**
 * The assertion record of a status check, of the response named `phrase`. A status is no secret, so the row says what was
 * expected ("status of the response is 201"), and a failed one what was received.
 */
export function recordStatus(
  expected: ParsedStatus,
  response: { readonly status: number; readonly statusText?: string },
  phrase: string,
  mode: "hard" | "soft" = "hard"
): void {
  const passed = matchesStatus(response.status, expected);
  recordCheck({
    matcher: "status",
    label: `status of ${phrase}`,
    mode,
    passed,
    expected: written(expected),
    ...(passed
      ? {}
      : {
          message: `expected status ${describeStatus(expected)}, received ${formatStatus(response.status, response.statusText)}`,
          values: () => ({ actual: response.status }),
        }),
  });
}
