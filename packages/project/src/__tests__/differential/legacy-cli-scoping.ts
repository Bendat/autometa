/**
 * FROZEN COPY of the CLI's scoping code, the oracle for the differential test.
 *
 * Copied verbatim from `packages/cli/src/commands/run.ts` at commit 7a49cb56 (lines 95 to 447:
 * file to scope, feature to scope, visibility, ranking and the feature-root helpers), plus the
 * visible-step selection that `createFeatureScopePlan` did inline. Only the imports and types are
 * adapted. It is kept so `resolveProject` can be compared with what the CLI did before phase 3 of the
 * project-model redesign moved this code into `@autometa/project/pure`.
 *
 * Do not fix, tidy or extend this file: its job is to stay the same. Delete it, with the
 * differential spec, once the old scoping copies are gone (phase 6).
 */
import { dirname, extname, relative, resolve as resolvePath } from "node:path";

/* eslint-disable */

export interface LegacyFeature {
  readonly tags?: readonly string[] | undefined;
}
type SimpleFeature = LegacyFeature;

const GLOB_MAGIC_CHARACTERS = new Set(["*", "?", "[", "]", "{", "}", "(", ")", "!"]);

export function normalizeGlobLikePath(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\.\//u, "");
}

export function patternIsUnderRoot(pattern: string, root: string): boolean {
  const p = normalizeGlobLikePath(pattern);
  const r = normalizeGlobLikePath(root).replace(/\/+$/u, "");
  if (!r) {
    return false;
  }
  return p === r || p.startsWith(`${r}/`);
}

export function inferGlobBaseDirectory(pattern: string): string {
  const normalized = normalizeGlobLikePath(pattern).replace(/^!/u, "");
  for (let i = 0; i < normalized.length; i += 1) {
    if (!GLOB_MAGIC_CHARACTERS.has(normalized[i] ?? "")) {
      continue;
    }

    const prefix = normalized.slice(0, i);
    const lastSlash = prefix.lastIndexOf("/");
    if (lastSlash <= 0) {
      return ".";
    }
    const base = prefix.slice(0, lastSlash);
    return base || ".";
  }

  if (extname(normalized)) {
    return dirname(normalized);
  }

  return normalized || ".";
}

export function inferFeatureRootDirectories(
  patterns: readonly string[] | undefined,
  cwd: string
): readonly string[] {
  if (!patterns || patterns.length === 0) {
    return [];
  }

  const roots = new Set<string>();
  for (const entry of patterns) {
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }

    const base = hasGlobMagic(trimmed) ? inferGlobBaseDirectory(trimmed) : trimmed;
    const resolved = resolvePath(cwd, base);
    roots.add(resolved.replace(/\/+$/u, ""));
  }

  return Array.from(roots).sort((a, b) => b.length - a.length);
}

export type ModuleDeclaration =
  | string
  | { readonly name: string; readonly submodules?: readonly ModuleDeclaration[] | undefined };

export interface GroupIndexEntry {
  readonly group: string;
  readonly rootAbs: string;
  readonly modulePaths: readonly (readonly string[])[];
}

export type FileScope =
  | { readonly kind: "root" }
  | { readonly kind: "group"; readonly group: string }
  | { readonly kind: "module"; readonly group: string; readonly modulePath: readonly string[] };

export function flattenModuleDeclarations(
  declarations: readonly ModuleDeclaration[] | undefined,
  prefix: readonly string[] = []
): readonly (readonly string[])[] {
  if (!declarations || declarations.length === 0) {
    return [];
  }

  const results: string[][] = [];

  for (const entry of declarations) {
    if (typeof entry === "string") {
      const next = [...prefix, entry];
      results.push(next);
      continue;
    }

    const next = [...prefix, entry.name];
    results.push(next);

    const nested = flattenModuleDeclarations(entry.submodules ?? undefined, next);
    for (const path of nested) {
      results.push([...path]);
    }
  }

  // Dedupe + sort by deepest first for fast "deepest prefix" matching
  const unique = new Map<string, readonly string[]>();
  for (const path of results) {
    unique.set(path.join("/"), path);
  }

  return Array.from(unique.values()).sort((a, b) => b.length - a.length);
}

export function buildGroupIndex(config: LegacyConfig, cwd: string): readonly GroupIndexEntry[] {
  const groups = config.modules?.groups;
  if (!groups) {
    return [];
  }

  return Object.entries(groups).map(([group, groupConfig]) => {
    const rootAbs = resolvePath(cwd, groupConfig.root);
    const modulePaths = flattenModuleDeclarations(groupConfig.modules as unknown as ModuleDeclaration[]);
    return { group, rootAbs, modulePaths } satisfies GroupIndexEntry;
  });
}

export function normalizePathSegments(input: string): string[] {
  const normalized = input.replace(/\\/g, "/");
  return normalized.split("/").filter(Boolean);
}

export function isPathUnderRoot(fileAbs: string, rootAbs: string): boolean {
  const rel = relative(rootAbs, fileAbs);
  if (rel === "") {
    return true;
  }
  return !rel.startsWith("..") && !rel.startsWith("../") && !rel.startsWith("..\\");
}

export function startsWithSegments(haystack: readonly string[], needle: readonly string[]): boolean {
  if (needle.length > haystack.length) {
    return false;
  }
  for (let i = 0; i < needle.length; i += 1) {
    if (haystack[i] !== needle[i]) {
      return false;
    }
  }
  return true;
}

export function resolveFileScope(fileAbs: string, groupIndex: readonly GroupIndexEntry[]): FileScope {
  if (fileAbs.startsWith("node:")) {
    return { kind: "root" };
  }

  for (const entry of groupIndex) {
    if (!isPathUnderRoot(fileAbs, entry.rootAbs)) {
      continue;
    }

    const rel = relative(entry.rootAbs, fileAbs);
    const segments = normalizePathSegments(rel);

    for (const modulePath of entry.modulePaths) {
      if (startsWithSegments(segments, modulePath)) {
        return {
          kind: "module",
          group: entry.group,
          modulePath,
        };
      }
    }

    return {
      kind: "group",
      group: entry.group,
    };
  }

  return { kind: "root" };
}

export function resolveHoistedDirectoryScope(options: {
  readonly featureAbsPath: string;
  readonly hoistedFeatureRootsAbs: readonly string[];
  readonly groupIndex: readonly GroupIndexEntry[];
  readonly strict: boolean;
}): FileScope {
  const rootAbs = options.hoistedFeatureRootsAbs.find((root) =>
    isPathUnderRoot(options.featureAbsPath, root)
  );
  if (!rootAbs) {
    return { kind: "root" };
  }

  const rel = relative(rootAbs, options.featureAbsPath);
  const segments = normalizePathSegments(rel);
  const dirSegments = segments.slice(0, -1);
  if (dirSegments.length === 0) {
    return { kind: "root" };
  }

  const group = dirSegments[0];
  if (!group) {
    return { kind: "root" };
  }

  const groupEntry = options.groupIndex.find((entry) => entry.group === group);
  if (!groupEntry) {
    if (options.strict) {
      throw new Error(
        `[autometa] Feature "${options.featureAbsPath}" is under "${rootAbs}" and implies group "${group}", but "${group}" is not declared in config.modules.groups.`
      );
    }
    return { kind: "root" };
  }

  const moduleSegments = dirSegments.slice(1);
  if (moduleSegments.length === 0) {
    return { kind: "group", group };
  }

  for (const modulePath of groupEntry.modulePaths) {
    if (startsWithSegments(moduleSegments, modulePath)) {
      return { kind: "module", group, modulePath };
    }
  }

  if (options.strict) {
    throw new Error(
      `[autometa] Feature "${options.featureAbsPath}" is under "${rootAbs}" and implies module "${group}:${moduleSegments.join(":")}", but no matching module is declared in config.modules.groups.${group}.modules.`
    );
  }

  return { kind: "group", group };
}

export function parseScopeOverrideTag(tags: readonly string[] | undefined):
  | { readonly group: string; readonly modulePath?: readonly string[] }
  | undefined {
  if (!tags || tags.length === 0) {
    return undefined;
  }

  for (const tag of tags) {
    const match = tag.match(/^@scope(?::|=|\()(.+?)(?:\))?$/u);
    if (!match) {
      continue;
    }

    const raw = (match[1] ?? "").trim();
    if (!raw) {
      continue;
    }

    const normalized = raw.replace(/\//g, ":");
    const parts = normalized.split(":").filter(Boolean);
    const [group, ...rest] = parts;
    if (!group) {
      continue;
    }

    return rest.length > 0
      ? { group, modulePath: rest }
      : { group };
  }

  return undefined;
}

export function resolveFeatureScope(
  options: {
    readonly featureAbsPath: string;
    readonly feature: SimpleFeature;
    readonly groupIndex: readonly GroupIndexEntry[];
    readonly hoistedFeatureRootsAbs: readonly string[];
    readonly hoistedFeatureScopingMode: "tag" | "directory";
    readonly hoistedFeatureScopingStrict: boolean;
  }
): FileScope {
  const override = parseScopeOverrideTag(options.feature.tags);
  const fileScope = resolveFileScope(options.featureAbsPath, options.groupIndex);
  const inferred = (() => {
    if (fileScope.kind !== "root") {
      return fileScope;
    }

    if (options.hoistedFeatureScopingMode !== "directory") {
      return fileScope;
    }

    return resolveHoistedDirectoryScope({
      featureAbsPath: options.featureAbsPath,
      hoistedFeatureRootsAbs: options.hoistedFeatureRootsAbs,
      groupIndex: options.groupIndex,
      strict: options.hoistedFeatureScopingStrict,
    });
  })();

  if (override) {
    if (override.modulePath && override.modulePath.length > 0) {
      return { kind: "module", group: override.group, modulePath: override.modulePath };
    }

    // Treat `@scope(<group>)` as "belongs to group", not an instruction to
    // downgrade a module-scoped feature (inferred from the file path).
    if (inferred.kind === "module" && inferred.group === override.group) {
      return inferred;
    }
    if (inferred.kind === "group" && inferred.group === override.group) {
      return inferred;
    }

    return { kind: "group", group: override.group };
  }

  return inferred;
}

export function isVisibleStepScope(stepScope: FileScope, featureScope: FileScope): boolean {
  if (featureScope.kind === "root") {
    return stepScope.kind === "root";
  }

  if (featureScope.kind === "group") {
    if (stepScope.kind === "root") {
      return true;
    }
    return stepScope.kind === "group" && stepScope.group === featureScope.group;
  }

  // featureScope.kind === "module"
  if (stepScope.kind === "root") {
    return true;
  }
  if (stepScope.kind === "group") {
    return stepScope.group === featureScope.group;
  }
  if (stepScope.kind === "module") {
    return stepScope.group === featureScope.group
      && startsWithSegments(featureScope.modulePath, stepScope.modulePath);
  }

  return false;
}

export function stepScopeRank(scope: FileScope): number {
  switch (scope.kind) {
    case "module":
      return 200 + scope.modulePath.length;
    case "group":
      return 100;
    default:
      return 0;
  }
}


export function hasGlobMagic(input: string): boolean {
  return /[*?{}()[\]!,@+]/.test(input);
}

export interface LegacyStep {
  readonly id: string;
  readonly source?: { readonly file?: string };
}

export interface LegacyConfig {
  readonly roots: { readonly features: readonly string[] };
  readonly modules?: {
    readonly stepScoping?: "scoped" | "global";
    readonly hoistedFeatures?: { readonly scope?: "tag" | "directory"; readonly strict?: boolean };
    readonly groups?: Record<string, { readonly root: string; readonly modules?: readonly ModuleDeclaration[] }>;
  };
}

/** The visible-step selection from `createFeatureScopePlan`, with the tie-break as it stands on main. */
export function legacyVisibleSteps(
  allSteps: readonly LegacyStep[],
  options: {
    featureAbsPath: string;
    feature: SimpleFeature;
    cwd: string;
    config: LegacyConfig;
    groupIndex: readonly GroupIndexEntry[];
    hoistedFeatureRootsAbs: readonly string[];
    /** `registration` is what main does; `id-string` is what main did before ef6e8912. */
    tieBreak?: "registration" | "id-string";
  }
): LegacyStep[] {
  const scopingMode = options.config.modules?.stepScoping ?? "global";
  const useScopedSteps = scopingMode === "scoped" && options.groupIndex.length > 0;
  if (!useScopedSteps) {
    return [...allSteps];
  }
  const featureFileScope = resolveFeatureScope({
    featureAbsPath: options.featureAbsPath,
    feature: options.feature,
    groupIndex: options.groupIndex,
    hoistedFeatureRootsAbs: options.hoistedFeatureRootsAbs,
    hoistedFeatureScopingMode: options.config.modules?.hoistedFeatures?.scope ?? "tag",
    hoistedFeatureScopingStrict: options.config.modules?.hoistedFeatures?.strict ?? true,
  });
  const scopeOf = (definition: LegacyStep): FileScope => {
    const file = definition.source?.file;
    return file
      ? resolveFileScope(resolvePath(options.cwd, file), options.groupIndex)
      : ({ kind: "root" } as const);
  };
  const visible = allSteps.filter((definition) => isVisibleStepScope(scopeOf(definition), featureFileScope));
  const ranked = visible.map((definition, index) => ({ definition, index, rank: stepScopeRank(scopeOf(definition)) }));
  if (options.tieBreak === "id-string") {
    ranked.sort((a, b) => b.rank - a.rank || a.definition.id.localeCompare(b.definition.id));
  } else {
    ranked.sort((a, b) => b.rank - a.rank || a.index - b.index);
  }
  return ranked.map((entry) => entry.definition);
}
