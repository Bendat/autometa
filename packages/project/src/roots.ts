import { extname, isAbsolute, relative, resolve } from "node:path";

import fg from "fast-glob";

import { hasGlobMagic, toPosix } from "./pure";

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

/** Absolute paths of the files the patterns match, sorted (the order step files are loaded in). */
export const expandPatterns = async (patterns: readonly string[], cwd: string): Promise<string[]> => {
  if (patterns.length === 0) {
    return [];
  }
  const absolutePatterns = patterns.map((pattern) => (isAbsolute(pattern) ? pattern : resolve(cwd, pattern)));
  // fast-glob wants forward slashes in patterns, also on Windows.
  const entries = await fg(absolutePatterns.map(toPosix), {
    cwd,
    absolute: true,
    onlyFiles: true,
    unique: true,
    followSymbolicLinks: true,
  });
  return entries.map((entry) => resolve(entry)).sort((a, b) => a.localeCompare(b));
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

/**
 * The files a resolved config's roots match, in the order the CLI loads them: events, then the
 * `parameterTypes`, `support`, `hooks` and `app` roots, then any other root, then `steps`. A file
 * that more than one root matches is listed once, at its first place. Feature files are listed
 * separately.
 */
export const expandRoots = async (
  config: {
    readonly roots?: { readonly [name: string]: readonly string[] | undefined };
    readonly events?: readonly string[] | undefined;
  },
  root: string
): Promise<RootFiles> => {
  const roots = config.roots ?? {};
  const seen = new Set<string>();
  const unique = (files: readonly string[]): string[] =>
    files.filter((file) => {
      if (seen.has(file)) {
        return false;
      }
      seen.add(file);
      return true;
    });

  const codeFiles = async (entries: readonly string[] | undefined): Promise<string[]> =>
    unique((await expandPatterns(toGlobPatterns(entries, CODE_FALLBACK_GLOB), root)).filter(isCodeFile));

  const events = await codeFiles(config.events);
  const support: string[] = [];
  for (const name of SUPPORT_ROOT_ORDER) {
    support.push(...(await codeFiles(roots[name])));
  }
  for (const [name, entries] of Object.entries(roots)) {
    if (NON_SUPPORT_ROOTS.has(name) || SUPPORT_ROOT_ORDER.includes(name)) {
      continue;
    }
    support.push(...(await codeFiles(entries)));
  }
  const steps = await codeFiles(roots.steps);

  const features = (await expandPatterns(toGlobPatterns(roots.features, FEATURE_FALLBACK_GLOB), root)).filter((file) =>
    file.toLowerCase().endsWith(".feature")
  );
  return { events, support, steps, features };
};

/** A path relative to the project root, with forward slashes. */
export const toRelative = (root: string, file: string): string => toPosix(relative(root, file));
