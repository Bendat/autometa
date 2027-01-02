/**
 * The fields of `application/vnd.autometa.assertion+json` version 1 (`AssertionRecord` in `@autometa/messages`, which
 * this package does not depend on), without `version`.
 */
export interface FoldedFailure {
  readonly index: number;
  readonly matcher: string;
  readonly label?: string;
  readonly message: string;
}

export interface AssertionEntry {
  readonly matcher: string;
  readonly label?: string;
  readonly mode: "hard" | "soft" | "polled";
  readonly passed: boolean;
  readonly source?: string;
  readonly expected?: string;
  readonly compared?: {
    readonly actual?: string;
    readonly truncated?: true;
    readonly columns?: readonly string[];
    /** The expected table's row count. */
    readonly rows?: number;
    /** A table's compared cells, a list for each row of the subject, in the order of `columns`. */
    readonly cells?: readonly (readonly string[])[];
  };
  readonly attempts?: number;
  /** The library that made the check, when a matcher handed it to one. */
  readonly delegate?: "playwright";
  readonly lastFailure?: string;
  readonly folded?: {
    readonly checked: number;
    readonly failed: number;
    readonly total?: number;
    readonly failures?: readonly FoldedFailure[];
  };
  readonly failure?: {
    readonly message: string;
    readonly expected?: unknown;
    readonly actual?: unknown;
    /** A limit left part of `expected` or `actual` out. */
    readonly lossy?: true;
  };
  readonly withheld?: true;
  /** A secret, a credential or a field a mask rule names was masked in a value the record holds. */
  readonly masked?: true;
  readonly omitted?: { readonly passed: number; readonly failed?: number };
}
