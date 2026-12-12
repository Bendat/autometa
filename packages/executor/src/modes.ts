import type { ExecutionMode } from "@autometa/scopes";
import type { SuiteFn, TestFn } from "./types";

const MODE_TAG_ALIASES: Record<string, ExecutionMode> = {
  concurrent: "concurrent",
  sequential: "sequential",
  failing: "failing",
  fails: "failing",
};

/**
 * Where a mode tag was found, used to name the first use in the deprecation warning.
 */
export interface ModeTagOrigin {
  /** Feature file URI, when known. */
  readonly uri?: string | undefined;
  readonly feature?: string | undefined;
  readonly rule?: string | undefined;
  readonly scenario?: string | undefined;
}

const DEPRECATED_MODE_TAGS: ReadonlySet<string> = new Set(["failing", "fails"]);
const warnedDeprecatedTags = new Set<string>();

/** Forget which deprecated tags were already reported. Intended for tests. */
export function resetModeTagWarnings(): void {
  warnedDeprecatedTags.clear();
}

function describeOrigin(origin: ModeTagOrigin | undefined): string {
  if (!origin) {
    return "an unknown location";
  }
  const parts: string[] = [];
  if (origin.scenario) parts.push(`scenario "${origin.scenario}"`);
  if (origin.rule) parts.push(`rule "${origin.rule}"`);
  if (origin.feature) parts.push(`feature "${origin.feature}"`);
  const where = parts.join(" in ");
  if (origin.uri) {
    return where ? `${where} (${origin.uri})` : origin.uri;
  }
  return where || "an unknown location";
}

function warnDeprecatedModeTag(tag: string, origin: ModeTagOrigin | undefined): void {
  if (warnedDeprecatedTags.has(tag)) {
    return;
  }
  warnedDeprecatedTags.add(tag);
  process.emitWarning(
    `The @${tag} tag is deprecated and will be removed in a future major release. ` +
      `It reports a failing scenario as passed. First used by ${describeOrigin(origin)}. ` +
      `Exclude known failures with a tag filter such as "not @known-failure" ` +
      `(--tags or test.tagFilter), or end an unfinished scenario with skip(reason) from the world.`,
    {
      type: "DeprecationWarning",
      code: `AUTOMETA_DEPRECATED_TAG_${tag.toUpperCase()}`,
    }
  );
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
  origin?: ModeTagOrigin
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
      if (DEPRECATED_MODE_TAGS.has(normalized)) {
        warnDeprecatedModeTag(normalized, origin);
      }
      return derived;
    }
  }

  return currentMode;
};
