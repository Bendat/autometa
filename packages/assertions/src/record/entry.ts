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
    readonly rows?: number;
  };
  readonly attempts?: number;
  readonly lastFailure?: string;
  readonly folded?: {
    readonly checked: number;
    readonly failed: number;
    readonly total?: number;
    readonly failures?: readonly FoldedFailure[];
  };
  readonly failure?: { readonly message: string; readonly expected?: unknown; readonly actual?: unknown };
  readonly withheld?: true;
  readonly omitted?: { readonly passed: number; readonly failed?: number };
}
