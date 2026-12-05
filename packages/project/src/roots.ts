import { extname, isAbsolute, relative, resolve } from "node:path";

import fg from "fast-glob";

import { hasGlobMagic, toPosix } from "./pure/core";

/** Matches step, support and event files under a folder given without a glob. */
export const CODE_FALLBACK_GLOB = "**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}";
/** Matches feature files under a folder given without a glob. */
export const FEATURE_FALLBACK_GLOB = "**/*.feature";

/** Roots that hold something other than code the project loads: they are never in the support list. */
const NON_SUPPORT_ROOTS = new Set(["features", "steps"]);
/** The roots loaded before the others, in this order (the CLI's `ROOT_LOAD_ORDER`). */
const SUPPORT_ROOT_ORDER = ["parameterTypes", "support", "hooks", "app"];

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

const trimTrailingSlashes = (input: string): string => {
  let end = input.length;
  while (end > 0 && input[end - 1] === "/") {
    end -= 1;
  }
  return input.slice(0, end);
};

const hasFileExtension = (input: string): boolean => {
  const normalized = toPosix(input);
  const trimmed = normalized === "/" ? normalized : trimTrailingSlashes(normalized);
  if (!trimmed || trimmed === "." || trimmed === "..") {
    return false;
  }
  return Boolean(extname(trimmed));
};

const appendGlob = (entry: string, glob: string): string => {
  const normalized = toPosix(entry);
  const trimmed = normalized === "/" ? normalized : trimTrailingSlashes(normalized);
  if (!trimmed || trimmed === ".") {
    return glob;
  }
  return trimmed === "/" ? `/${glob}` : `${trimmed}/${glob}`;
};

/** A root entry as a glob: a folder gets the fallback glob appended; a glob or a file stays as written. */
export const toGlobPatterns = (entries: readonly string[] | undefined, fallbackGlob: string): string[] => {
  const patterns = new Set<string>();
  for (const entry of entries ?? []) {
    const normalized = entry.trim();
    if (!normalized) {
      continue;
    }
    patterns.add(hasGlobMagic(normalized) || hasFileExtension(normalized) ? normalized : appendGlob(normalized, fallbackGlob));
  }
  return Array.from(patterns);
};

const globOptions = (cwd: string) => ({
  cwd,
  absolute: true,
  onlyFiles: true,
  unique: true,
  followSymbolicLinks: true,
});

/** fast-glob wants forward slashes in patterns, also on Windows. */
const absolutePatternsFor = (patterns: readonly string[], cwd: string): string[] =>
  patterns.map((pattern) => toPosix(isAbsolute(pattern) ? pattern : resolve(cwd, pattern)));

/** Absolute and sorted: the order step files are loaded in. */
const sortedAbsolute = (entries: readonly string[]): string[] =>
  entries.map((entry) => resolve(entry)).sort((a, b) => a.localeCompare(b));

/** Absolute paths of the files the patterns match, sorted (the order step files are loaded in). */
export const expandPatterns = async (patterns: readonly string[], cwd: string): Promise<string[]> => {
  if (patterns.length === 0) {
    return [];
  }
  return sortedAbsolute(await fg(absolutePatternsFor(patterns, cwd), globOptions(cwd)));
};

/** `expandPatterns` without a promise, for hosts that load synchronously (Jest, Playwright's CommonJS mode). */
export const expandPatternsSync = (patterns: readonly string[], cwd: string): string[] => {
  if (patterns.length === 0) {
    return [];
  }
  return sortedAbsolute(fg.sync(absolutePatternsFor(patterns, cwd), globOptions(cwd)));
};

const isCodeFile = (file: string): boolean => {
  const lower = file.toLowerCase();
  if (lower.endsWith(".d.ts")) {
    return false;
  }
  const dot = lower.lastIndexOf(".");
  return dot !== -1 && CODE_EXTENSIONS.has(lower.slice(dot));
};

export interface RootFiles {
  /** Absolute paths. */
  readonly events: readonly string[];
  readonly support: readonly string[];
  readonly steps: readonly string[];
  readonly features: readonly string[];
}

type RootConfig = {
  readonly roots?: { readonly [name: string]: readonly string[] | undefined };
  readonly events?: readonly string[] | undefined;
};

/** What `expandRoots` matches, in the order it lists the results; shared by the async and sync forms. */
interface RootPlan {
  readonly code: readonly { readonly kind: "events" | "support" | "steps"; readonly patterns: readonly string[] }[];
  readonly features: readonly string[];
}

const planRoots = (config: RootConfig): RootPlan => {
  const roots = config.roots ?? {};
  const code: { kind: "events" | "support" | "steps"; patterns: readonly string[] }[] = [
    { kind: "events", patterns: toGlobPatterns(config.events, CODE_FALLBACK_GLOB) },
  ];
  for (const name of SUPPORT_ROOT_ORDER) {
    code.push({ kind: "support", patterns: toGlobPatterns(roots[name], CODE_FALLBACK_GLOB) });
  }
  for (const [name, entries] of Object.entries(roots)) {
    if (NON_SUPPORT_ROOTS.has(name) || SUPPORT_ROOT_ORDER.includes(name)) {
      continue;
    }
    code.push({ kind: "support", patterns: toGlobPatterns(entries, CODE_FALLBACK_GLOB) });
  }
  code.push({ kind: "steps", patterns: toGlobPatterns(roots.steps, CODE_FALLBACK_GLOB) });
  return { code, features: toGlobPatterns(roots.features, FEATURE_FALLBACK_GLOB) };
};

const collectRoots = (plan: RootPlan, matched: readonly (readonly string[])[], features: readonly string[]): RootFiles => {
  // A file is listed once, at its first place in the load order, but a steps root always lists the
  // files it matches, even when an earlier root (support, events, an `app` folder that holds the step
  // folder) matched them first. Which step files a feature's node can see is decided from the steps
  // list; the adapters, which load events and steps and not support, would otherwise never import a
  // step file that a support root also matches. A file in two lists is imported once.
  const seen = new Set<string>();
  const lists = { events: [] as string[], support: [] as string[], steps: [] as string[] };
  plan.code.forEach((group, index) => {
    for (const file of matched[index] ?? []) {
      if (!isCodeFile(file)) {
        continue;
      }
      if (group.kind === "steps" ? !lists.steps.includes(file) : !seen.has(file)) {
        lists[group.kind].push(file);
      }
      seen.add(file);
    }
  });
  return {
    ...lists,
    features: features.filter((file) => file.toLowerCase().endsWith(".feature")),
  };
};

/** The patterns `roots.steps` expands to: what a definitions manifest records so a later run can expand them again. */
export const stepRootPatterns = (config: RootConfig): string[] =>
  toGlobPatterns((config.roots ?? {}).steps, CODE_FALLBACK_GLOB);

/**
 * The step files a list of patterns matches under `root`, as `expandRoots` lists them: code files only,
 * sorted, relative to the root with forward slashes. Synchronous, because `bind` is.
 */
export const expandStepFilesSync = (patterns: readonly string[], root: string): string[] =>
  expandPatternsSync(patterns, root)
    .filter(isCodeFile)
    .map((file) => toRelative(root, file));

/**
 * The files a resolved config's roots match, in the order the CLI loads them: events, then the
 * `parameterTypes`, `support`, `hooks` and `app` roots, then any other root, then `steps`. A file
 * that more than one root matches is listed once, at its first place, except that the `steps` list
 * keeps every file the steps root matches, so a step file under an `app` or `support` folder stays a
 * step file. Feature files are listed separately.
 */
export const expandRoots = async (config: RootConfig, root: string): Promise<RootFiles> => {
  const plan = planRoots(config);
  const matched: string[][] = [];
  for (const group of plan.code) {
    matched.push(await expandPatterns(group.patterns, root));
  }
  return collectRoots(plan, matched, await expandPatterns(plan.features, root));
};

/** `expandRoots` without a promise: the same lists, read synchronously. */
export const expandRootsSync = (config: RootConfig, root: string): RootFiles => {
  const plan = planRoots(config);
  return collectRoots(
    plan,
    plan.code.map((group) => expandPatternsSync(group.patterns, root)),
    expandPatternsSync(plan.features, root)
  );
};

/** A path relative to the project root, with forward slashes. */
export const toRelative = (root: string, file: string): string => toPosix(relative(root, file));
