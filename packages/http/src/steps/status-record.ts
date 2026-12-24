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
 * The assertion record of a status check. A status is no secret, so the row says what was expected ("status is 201"), and
 * a failed one what was received.
 */
export function recordStatus(
  expected: ParsedStatus,
  response: { readonly status: number; readonly statusText?: string },
  mode: "hard" | "soft" = "hard"
): void {
  recordCheck({
    label: "status",
    mode,
    expected: written(expected),
    ...(matchesStatus(response.status, expected)
      ? {}
      : {
          failure: {
            message: `expected status ${describeStatus(expected)}, received ${formatStatus(response.status, response.statusText)}`,
            actual: response.status,
          },
        }),
  });
}
