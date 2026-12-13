import type { ExecutionMode } from "@autometa/scopes";
import type { SuiteFn, TestFn } from "./types";

const MODE_TAG_ALIASES: Record<string, ExecutionMode> = {
  concurrent: "concurrent",
  sequential: "sequential",
};

/**
 * Where a mode tag was found. Kept for callers that still pass it: nothing here reads it. The `@failing` and `@fails`
 * tags are plain tags since 1.0 (D-130), and the project's plan reports them (AM2402).
 */
export interface ModeTagOrigin {
  /** Feature file URI, when known. */
  readonly uri?: string | undefined;
  readonly feature?: string | undefined;
  readonly rule?: string | undefined;
  readonly scenario?: string | undefined;
}

function normalizeTagValue(tag: string): string {
  return tag.replace(/^@/, "").trim().toLowerCase();
}

/**
 * True when one of the tags is `@skip`. The executor gives the tag no meaning of its own
 * (a `@skip` scenario runs unless the tag filter excludes it, for example with
 * `not @skip`); it is only used to name the reason on the skipped scenario's events.
 */
export const hasSkipTag = (tags: readonly string[] | undefined): boolean =>
  tags?.some((tag) => normalizeTagValue(tag) === "skip") ?? false;

export const selectSuiteByMode = (suite: SuiteFn, mode: ExecutionMode): SuiteFn => {
  switch (mode) {
    case "skip":
      return suite.skip;
    case "only":
      return suite.only;
    case "concurrent":
      return typeof suite.concurrent === "function" ? suite.concurrent : suite;
    case "sequential":
      return typeof suite.sequential === "function" ? suite.sequential : suite;
    default:
      return suite;
  }
};

export const selectTestByMode = (test: TestFn, mode: ExecutionMode): TestFn => {
  switch (mode) {
    case "skip":
      return test.skip;
    case "only":
      return test.only;
    case "concurrent":
      return typeof test.concurrent === "function" ? test.concurrent : test;
    case "sequential":
      return typeof test.sequential === "function" ? test.sequential : test;
    default:
      return test;
  }
};

export const resolveModeFromTags = (
  currentMode: ExecutionMode,
  tags: readonly string[] | undefined,
  _origin?: ModeTagOrigin
): ExecutionMode => {
  if (currentMode !== "default") {
    return currentMode;
  }

  if (!tags || tags.length === 0) {
    return currentMode;
  }

  for (const tag of tags) {
    const normalized = normalizeTagValue(tag);
    const derived = MODE_TAG_ALIASES[normalized];
    if (derived) {
      return derived;
    }
  }

  return currentMode;
};
