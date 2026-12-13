import type { ExecutionMode } from "@autometa/scopes";
import type { SuiteFn, TestFn } from "./types";

const MODE_TAG_ALIASES: Record<string, ExecutionMode> = {
  concurrent: "concurrent",
  sequential: "sequential",
  failing: "failing",
  fails: "failing",
};

/**
 * Where a mode tag was found. Kept for callers that still pass it: since 1.0 the executor no longer warns about a
 * `@failing` or `@fails` tag (the project's plan does, as AM2402), so nothing here reads it.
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

function wrapFailingTest(test: TestFn): TestFn {
  const failing = ((title: string, handler: () => void | Promise<void>, timeout?: number) => {
    const wrapped = async () => {
      let threw = false;
      try {
        await handler();
      } catch (_error) {
        threw = true;
        return;
      }

      if (!threw) {
        throw new Error("Expected scenario to fail, but it passed");
      }
    };

    test(title, wrapped, timeout);
  }) as TestFn;

  failing.skip = test.skip;
  failing.only = test.only;
  if (typeof test.concurrent === "function") {
    failing.concurrent = test.concurrent;
  }
  failing.failing = failing;
  failing.fails = failing;

  return failing;
}

function selectFailingTest(test: TestFn): TestFn {
  if (typeof test.failing === "function") {
    return test.failing;
  }
  if (typeof test.fails === "function") {
    return test.fails;
  }
  return wrapFailingTest(test);
}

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
    case "failing":
      return selectFailingTest(test);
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
