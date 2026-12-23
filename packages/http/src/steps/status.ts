import { StatusCodes } from "@autometa/status-codes";
import { defineParameterType } from "@autometa/suite-tree";
import { didYouMean, httpStepsError } from "./errors";

/** A status class, `"1xx"` to `"5xx"`. */
export type StatusClass = "1xx" | "2xx" | "3xx" | "4xx" | "5xx";

/** A status expectation as written: a code, class or reason name, a list of these, or a `{ min, max }` range. */
export type StatusInput =
  | number
  | string
  | readonly (number | string)[]
  | { readonly min: number; readonly max: number };

/** A parsed status expectation with the `label` used in messages. */
export type ParsedStatus =
  | { readonly kind: "exact"; readonly code: number; readonly label: string }
  | { readonly kind: "class"; readonly prefix: 1 | 2 | 3 | 4 | 5; readonly label: StatusClass }
  | { readonly kind: "range"; readonly min: number; readonly max: number; readonly label: string }
  | { readonly kind: "anyOf"; readonly items: readonly ParsedStatus[]; readonly label: string };

/** Overrides for known typos in `@autometa/status-codes` plus canonical RFC names and aliases missing from it. */
const CANONICAL_REASON_OVERRIDES: Readonly<Record<number, string>> = {
  302: "Found",
  402: "Payment Required",
  413: "Payload Too Large",
  422: "Unprocessable Content",
  423: "Locked",
  425: "Too Early",
  426: "Upgrade Required",
  428: "Precondition Required",
  504: "Gateway Timeout",
  506: "Variant Also Negotiates",
  508: "Loop Detected",
  510: "Not Extended",
};

const EXTRA_ALIASES: ReadonlyArray<readonly [string, number]> = [
  ["Found", 302],
  ["Moved Temporarily", 302],
  ["Payload Too Large", 413],
  ["Content Too Large", 413],
  ["Request Entity Too Large", 413],
  ["Unprocessable Content", 422],
  ["Unprocessable Entity", 422],
  ["Payment Required", 402],
  ["Locked", 423],
  ["Precondition Required", 428],
  ["Gateway Timeout", 504],
];

function normalizeStatusKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

const reasonByCode = new Map<number, string>();
const codeByNormalizedName = new Map<string, number>();
const displayNames: string[] = [];

for (const [constName, entry] of Object.entries(StatusCodes)) {
  const code = entry.status;
  const reason = CANONICAL_REASON_OVERRIDES[code] ?? entry.statusText;
  reasonByCode.set(code, reason);
  codeByNormalizedName.set(normalizeStatusKey(constName), code);
  codeByNormalizedName.set(normalizeStatusKey(reason), code);
  displayNames.push(reason);
}

for (const [code, reason] of Object.entries(CANONICAL_REASON_OVERRIDES)) {
  const numeric = Number(code);
  reasonByCode.set(numeric, reason);
  codeByNormalizedName.set(normalizeStatusKey(reason), numeric);
  if (!displayNames.includes(reason)) {
    displayNames.push(reason);
  }
}

for (const [alias, code] of EXTRA_ALIASES) {
  codeByNormalizedName.set(normalizeStatusKey(alias), code);
  if (!displayNames.includes(alias)) {
    displayNames.push(alias);
  }
}

const ALL_STATUS_SUGGESTIONS: readonly string[] = [
  ...displayNames,
  "1xx",
  "2xx",
  "3xx",
  "4xx",
  "5xx",
];

export function statusReason(code: number): string | undefined {
  return reasonByCode.get(code);
}

export function formatStatus(code: number, statusText?: string): string {
  const reason = statusReason(code) ?? (statusText && statusText.trim() !== "" ? statusText.trim() : undefined);
  return reason ? `${code} (${reason})` : String(code);
}

/**
 * Reads a status expectation, throwing `AM4506` for one that is not a status. `context` and `location` prefix the
 * message.
 *
 * @example
 * ```ts
 * import { parseStatusInput } from "@autometa/http/steps";
 *
 * const created = parseStatusInput("Created"); // { kind: "exact", code: 201, label: "201 (Created)" }
 * ```
 */
export function parseStatusInput(input: StatusInput, context?: string, location?: string): ParsedStatus {
  const prefix = context ? `${context}: ` : "";
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 100 || input > 599) {
      throw httpStepsError(
        "AM4506",
        `${prefix}invalid HTTP status code ${String(input)}. Expected an integer between 100 and 599.`,
        location ? { location } : undefined
      );
    }
    return { kind: "exact", code: input, label: formatStatus(input) };
  }

  if (typeof input === "string") {
    const trimmed = input.trim().replace(/^['"]|['"]$/g, "");
    if (trimmed === "") {
      throw httpStepsError(
        "AM4506",
        `${prefix}HTTP status cannot be empty. Expected a code (201), status class ("2xx"), or reason name ("Created").`,
        location ? { location } : undefined
      );
    }
    const classMatch = /^([1-5])xx$/i.exec(trimmed);
    if (classMatch) {
      const digit = Number(classMatch[1]) as 1 | 2 | 3 | 4 | 5;
      const label = `${digit}xx` as StatusClass;
      return { kind: "class", prefix: digit, label };
    }
    if (/^\d+$/.test(trimmed)) {
      const numeric = Number.parseInt(trimmed, 10);
      if (numeric < 100 || numeric > 599) {
        throw httpStepsError(
          "AM4506",
          `${prefix}invalid HTTP status code ${trimmed}. Expected an integer between 100 and 599.`,
          location ? { location } : undefined
        );
      }
      return { kind: "exact", code: numeric, label: formatStatus(numeric) };
    }
    const known = codeByNormalizedName.get(normalizeStatusKey(trimmed));
    if (known !== undefined) {
      return { kind: "exact", code: known, label: formatStatus(known) };
    }
    throw httpStepsError(
      "AM4506",
      `${prefix}unknown HTTP status "${trimmed}".${didYouMean(trimmed, ALL_STATUS_SUGGESTIONS, 5)}`,
      location ? { location } : undefined
    );
  }

  if (Array.isArray(input)) {
    if (input.length === 0) {
      throw httpStepsError(
        "AM4506",
        `${prefix}status list cannot be empty.`,
        location ? { location } : undefined
      );
    }
    const items = input.map((item) => parseStatusInput(item, context, location));
    return {
      kind: "anyOf",
      items,
      label: items.map((item) => item.label).join(" or "),
    };
  }

  if (typeof input === "object" && input !== null && "min" in input && "max" in input) {
    const { min, max } = input;
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 100 || max > 599 || min > max) {
      throw httpStepsError(
        "AM4506",
        `${prefix}invalid HTTP status range { min: ${String(min)}, max: ${String(max)} }. Expected integers 100 <= min <= max <= 599.`,
        location ? { location } : undefined
      );
    }
    return { kind: "range", min, max, label: `${min}-${max}` };
  }

  throw httpStepsError(
    "AM4506",
    `${prefix}unsupported status expectation ${JSON.stringify(input)}.`,
    location ? { location } : undefined
  );
}

export function matchesStatus(actual: number, expected: ParsedStatus): boolean {
  switch (expected.kind) {
    case "exact":
      return actual === expected.code;
    case "class":
      return actual >= expected.prefix * 100 && actual < (expected.prefix + 1) * 100;
    case "range":
      return actual >= expected.min && actual <= expected.max;
    case "anyOf":
      return expected.items.some((item) => matchesStatus(actual, item));
  }
}

export function describeStatus(expected: ParsedStatus): string {
  return expected.label;
}

/**
 * Parameter type for suites that write their own `{statusCode}` steps
 * (e.g. `Then my 'Place Order' request succeeded with 'Accepted'`).
 */
export const statusCodeParam = defineParameterType({
  name: "statusCode",
  regexp: [/'([^']+)'/, /"([^"]+)"/, /([1-5]xx|[1-5]\d{2}|[A-Za-z][A-Za-z0-9 _-]*)/],
  transformer: (raw: string) => parseStatusInput(raw),
});
