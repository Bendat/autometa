import { resolveTagFilterOverride } from "@autometa/config";
import { createTagMatcher, describeTagExpressionSource, type LoadedProject } from "@autometa/project";

const nonEmpty = (value: string | undefined): value is string => typeof value === "string" && value.trim().length > 0;

/**
 * The tag expression a command narrows the scenarios with, by the precedence `autometa run` uses:
 * `--tags`, then `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`, then the resolved config's
 * `test.tagFilter`. An expression that does not parse is AM1206 (exit code 2), naming where it came from.
 */
export const effectiveTags = (
  loaded: LoadedProject,
  flag: string | undefined,
  env: NodeJS.ProcessEnv
): { readonly tags: string | undefined; readonly explicit: string | undefined } => {
  const explicit = nonEmpty(flag) ? flag.trim() : undefined;
  const configured = (loaded.resolved as { test?: { tagFilter?: unknown } }).test?.tagFilter;
  const tags =
    resolveTagFilterOverride(explicit, env) ??
    (typeof configured === "string" && configured.trim().length > 0 ? configured.trim() : undefined);
  if (tags !== undefined) {
    createTagMatcher(tags, describeTagExpressionSource(tags, explicit ? { explicit, env } : { env }));
  }
  return { tags, explicit };
};
