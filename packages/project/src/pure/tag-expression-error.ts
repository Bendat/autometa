/**
 * The error for a tag expression that does not parse (AM1206). This file imports only the error base, from
 * `@autometa/errors` (which imports nothing), so the pure core, the executor and the runner plugins share one message.
 */

import { DiagnosticError } from "@autometa/errors";

/** The diagnostic code for a tag expression that does not parse. See the error-code registry. */
export const AM1206 = "AM1206";

/** Exit code the CLI uses for a plan, usage or config error. */
export const TAG_EXPRESSION_EXIT_CODE = 2;

/**
 * Where a tag expression came from, for the message. Free text is allowed so a caller can name
 * its own source, for example `a hook's tags option`.
 */
export type TagExpressionSource = string;

/**
 * Names the source of a tag expression the way `resolveTagFilterOverride` picks it: an explicit
 * `--tags` value, then `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`, then the config.
 */
export const describeTagExpressionSource = (
  expression: string,
  options: { readonly explicit?: string; readonly env?: NodeJS.ProcessEnv } = {}
): TagExpressionSource => {
  const wanted = expression.trim();
  if (options.explicit !== undefined && options.explicit.trim() === wanted) {
    return "--tags";
  }
  const env = options.env ?? process.env;
  for (const name of ["AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS"] as const) {
    if (env[name]?.trim() === wanted) {
      return name;
    }
  }
  return "test.tagFilter in the config";
};

/**
 * A hint for the parser errors that do not explain themselves. `@cucumber/tag-expressions` throws
 * a bare `empty stack` when an operator is missing an operand (`"@a and"`, `"not"`).
 */
const hintFor = (reason: string): string | undefined =>
  /empty stack/iu.test(reason)
    ? "An operator (and, or, not) is missing an operand; remove a dangling operator or add the tag it needs."
    : undefined;

const reasonOf = (cause: unknown): string => {
  const text = cause instanceof Error ? cause.message : String(cause);
  // The parser prefixes its message with the expression; keep only the part after "because of".
  // Plain string search, not a regular expression: the text is the user's input.
  const marker = "because of ";
  const at = text.indexOf(marker);
  if (at < 0) {
    return text.trim();
  }
  const rest = text.slice(at + marker.length);
  const syntax = "syntax error: ";
  return (rest.startsWith(syntax) ? rest.slice(syntax.length) : rest).trim();
};

/**
 * Thrown when a tag expression does not parse. It names the expression and where it came from and
 * carries the stable code `AM1206` and the CLI exit code (2).
 */
export class TagExpressionError extends DiagnosticError {
  readonly code = AM1206;
  readonly exitCode = TAG_EXPRESSION_EXIT_CODE;
  readonly expression: string;
  readonly source: TagExpressionSource;
  readonly reason: string;
  readonly hint: string | undefined;

  constructor(expression: string, source: TagExpressionSource, cause: unknown) {
    const reason = reasonOf(cause);
    const hint = hintFor(reason);
    super(
      AM1206,
      `Invalid tag expression "${expression}" (from ${source}): ${reason}.` +
        (hint ? ` ${hint}` : "") +
        ` Join tags with and, or and not, and balance the brackets, for example "@smoke and not @slow".`,
      { exitCode: TAG_EXPRESSION_EXIT_CODE, ...(cause !== undefined ? { cause } : {}) }
    );
    this.name = "TagExpressionError";
    this.expression = expression;
    this.source = source;
    this.reason = reason;
    this.hint = hint;
  }

  static isTagExpressionError(value: unknown): value is TagExpressionError {
    return value instanceof TagExpressionError;
  }
}
