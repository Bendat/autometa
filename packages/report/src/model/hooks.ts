/**
 * A hook's kind, as Autometa's events name it (`beforeStep`), and what it says: the hook's keyword, and whether it runs
 * before or after what it sets up. Read from what the run recorded, never from where the hook sits among the steps.
 */

/** `Before` and `After` for a scenario's own hooks, as they are written; `BeforeStep`, `BeforeAll` and the rest. */
export const hookKeywordOf = (kind: string): string =>
  kind === "beforeScenario" ? "Before" : kind === "afterScenario" ? "After" : `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

/** Whether a hook of this kind sets up or tears down, when its kind says. */
export const hookPlaceOf = (kind: string): "before" | "after" | undefined => {
  if (kind.startsWith("before") || kind === "setup") return "before";
  if (kind.startsWith("after") || kind === "teardown") return "after";
  return undefined;
};

/** A hook's keyword: its kind's when the run recorded it, else `Before` or `After`, else none (its name is its label). */
export const keywordOf = (hook: { hook?: string | undefined; type?: "before" | "after" | undefined }): string | undefined => {
  if (hook.hook !== undefined) return hookKeywordOf(hook.hook);
  if (hook.type === undefined) return undefined;
  return hook.type === "before" ? "Before" : "After";
};

/** A Cucumber hook's type, as the kind it is (`BEFORE_TEST_STEP` is `beforeStep`). A run's hooks say no more than that. */
export const CUCUMBER_HOOK_KINDS: Readonly<Record<string, string>> = {
  BEFORE_TEST_CASE: "beforeScenario",
  AFTER_TEST_CASE: "afterScenario",
  BEFORE_TEST_STEP: "beforeStep",
  AFTER_TEST_STEP: "afterStep",
};
