import { composeTagExpression, resolveTagFilterOverride } from "@autometa/config";
import { createTagMatcher, describeTagExpressionSource, type LoadedProject } from "@autometa/project";

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

/** Where AM1206 says an exclusion came from. */
export const EXCLUDE_SOURCE = "test.exclude in the config";

/**
 * The tag expression a command narrows the scenarios with. The selection follows the precedence `autometa run` uses:
 * `--tags`, then `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`, then the resolved config's `test.tagFilter`. The
 * exclusion is the resolved config's `test.exclude` (absent when `--no-exclude` or `AUTOMETA_NO_EXCLUDE` dropped it) and
 * holds whichever selection won. `tags` is the two together, `(<selection>) and not (<exclusion>)`, which is what to
 * match scenarios with. An expression that does not parse is AM1206 (exit code 2), naming where it came from.
 */
export const effectiveTags = (
  loaded: LoadedProject,
  flag: string | undefined,
  env: NodeJS.ProcessEnv
): {
  readonly tags: string | undefined;
  readonly selection: string | undefined;
  readonly exclude: string | undefined;
  readonly explicit: string | undefined;
} => {
  const explicit = nonEmpty(flag) ? flag.trim() : undefined;
  const test = (loaded.resolved as { test?: { tagFilter?: unknown; exclude?: unknown } }).test;
  const configured = test?.tagFilter;
  const selection =
    resolveTagFilterOverride(explicit, env) ??
    (typeof configured === "string" && configured.trim().length > 0 ? configured.trim() : undefined);
  const excluded = test?.exclude;
  const exclude = typeof excluded === "string" && excluded.trim().length > 0 ? excluded.trim() : undefined;
  if (selection !== undefined) {
    createTagMatcher(selection, describeTagExpressionSource(selection, explicit ? { explicit, env } : { env }));
  }
  if (exclude !== undefined) {
    createTagMatcher(exclude, EXCLUDE_SOURCE);
  }
  return { tags: composeTagExpression(selection, exclude), selection, exclude, explicit };
};

/** The line that names an exclusion in effect, for a run's header and a listing: `Excluding`, the expression, then `(test.exclude)`. */
export const exclusionLine = (exclude: string): string => `Excluding ${exclude} (test.exclude)`;
