import { inspect } from "node:util";

export interface EnsureErrorDetails {
  readonly matcher: string;
  readonly message: string;
  readonly actual?: unknown;
  readonly expected?: unknown;
  readonly receivedLabel?: string;
}

/**
 * A failed matcher. `message` is what the matcher said (call, sentence, `Expected:`, `Received:`, any diff);
 * `ensure.soft` and `ensure.all` collect this type and nothing else. A custom matcher fails by throwing one.
 */
export class EnsureError extends Error {
  /** The matcher that failed, such as `toBe`, `resolves.toEqual` or `rejects.toThrow`. */
  public readonly matcher: string;
  /** What the matcher received. Absent when that was `undefined` or the matcher gives none. */
  public readonly actual?: unknown;
  /** What the matcher expected. Absent when the matcher gives none. */
  public readonly expected?: unknown;
  /** The `label` given to `ensure(value, { label })`, when there was one. */
  public readonly label?: string;

  constructor(details: EnsureErrorDetails) {
    const formattedMessage = buildMessage(details);
    super(formattedMessage);
    this.name = "EnsureError";
    this.matcher = details.matcher;
    this.actual = details.actual;
    this.expected = details.expected;
    if (details.receivedLabel !== undefined) {
      this.label = details.receivedLabel;
    }
  }
}

function buildMessage({ matcher, message, actual, expected, receivedLabel }: EnsureErrorDetails): string {
  const parts = [message];
  const extras: string[] = [];

  if (typeof expected !== "undefined" && !containsSection(message, "Expected:")) {
    extras.push(`Expected: ${formatValue(expected)}`);
  }

  if (typeof actual !== "undefined") {
    const label = receivedLabel ? `Received ${receivedLabel}` : "Received";
    if (!containsSection(message, `${label}:`)) {
      extras.push(`${label}: ${formatValue(actual)}`);
    }
  }

  if (!namesMatcher(message.split("\n", 1)[0] ?? "", matcher)) {
    extras.push(`Matcher: ${matcher}`);
  }

  if (extras.length > 0) {
    parts.push("", ...extras);
  }

  return parts.join("\n");
}

function formatValue(value: unknown): string {
  return inspect(value, { depth: 4, maxArrayLength: 10, breakLength: 60, sorted: true });
}

/**
 * Whether a message's first line already names the matcher (as a whole word, so `toBe` is not named by
 * `toBeDefined`). A `Matcher:` line is said only when it does not, for example for `resolves.toEqual`.
 */
export function namesMatcher(firstLine: string, matcher: string): boolean {
  const escaped = matcher.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<!\\w)${escaped}(?!\\w)`).test(firstLine);
}

function containsSection(message: string, label: string): boolean {
  return message
    .split("\n")
    .some((line) => line.trimStart().startsWith(label));
}
