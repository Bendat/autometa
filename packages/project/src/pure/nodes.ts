import { AM2108, type ProjectDiagnostic } from "./diagnostics";
import {
  absolutePath,
  featureRootDirectories,
  isPathUnder,
  pathSegments,
  platformIsCaseInsensitive,
  relativePath,
  toPosix,
} from "./paths";

/**
 * The folder paths are measured from when the caller gives no project root. It only needs to be
 * absolute and deep enough that a group root of `..` has a parent to point at.
 */
const DEFAULT_BASE = "/__autometa_project__";

/** A module as the config declares it: a name, or a name with submodules. */
export type ModuleDeclaration =
  | string
  | {
      readonly name: string;
      readonly title?: string | undefined;
      readonly submodules?: readonly ModuleDeclaration[] | undefined;
    };

/** The part of `config.modules` that decides which node a file belongs to. */
export interface ModulesInput {
  readonly stepScoping?: "scoped" | "global" | undefined;
  /**
   * Display titles keyed by node id (`modules.titles`, as `Config.resolve` writes it, with the titles written on the
   * entries merged in). A node without one is shown by its name. Ids and tags are never titled.
   */
  readonly titles?: Readonly<Record<string, string>> | undefined;
  readonly hoistedFeatures?:
    | {
        readonly scope?: "tag" | "directory" | undefined;
        readonly strict?: boolean | undefined;
      }
    | undefined;
  readonly groups?:
    | {
        readonly [group: string]: {
          readonly root: string;
          readonly modules?: readonly ModuleDeclaration[] | undefined;
        };
      }
    | undefined;
}

/** The part of the resolved config the scope rules read. Paths are relative to the project root. */
export interface ScopeConfigInput {
  /**
   * The absolute project root. Relative paths in the config, and the paths later given to the rules,
   * are measured from it, so a group root that leaves the project (`..`, `../shared`) is compared
   * correctly with files inside it. Without it the rules assume an imaginary root folder; pass the
   * real one whenever a root can climb out of the project.
   */
  readonly root?: string | undefined;
  /**
   * The platform whose path rules apply, as `process.platform` names it. On `win32` folder and drive
   * names are compared ignoring case, so a group root written `c:/repo/src/shop` matches files under
   * `C:/repo`. Defaults to the platform the code runs on; pass it to get Windows behaviour anywhere.
   */
  readonly platform?: string | undefined;
  readonly modules?: ModulesInput | undefined;
  readonly roots?: { readonly features?: readonly string[] | undefined } | undefined;
}

/** One declared group: where it lives and which modules it declares, deepest path first. */
export interface GroupIndexEntry {
  readonly group: string;
  /** The group's folder, relative to the project root (it may start with `..`). */
  readonly root: string;
  /** The group's folder as an absolute path. */
  readonly rootAbs: string;
  /** Every declared module path (submodules included), deepest first, for prefix matching. */
  readonly modulePaths: readonly (readonly string[])[];
  /** The same paths in declaration order, a parent before its submodules. */
  readonly declaredModulePaths: readonly (readonly string[])[];
}

/**
 * Everything the scope rules need from the config, in a form they can match against. Build it once
 * with {@link createScopeIndex} and pass it to every rule.
 */
export interface ScopeIndex {
  /** The absolute project root, with forward slashes. */
  readonly base: string;
  /** The display titles by node id (`modules.titles`); empty when the config gives none. */
  readonly titles: Readonly<Record<string, string>>;
  /** True when paths are compared ignoring case (Windows). */
  readonly caseInsensitive: boolean;
  readonly groups: readonly GroupIndexEntry[];
  /** The folders feature roots point at, longest first, as absolute paths. */
  readonly featureRoots: readonly string[];
  /** `modules.stepScoping`, `global` when unset. */
  readonly stepScoping: "scoped" | "global";
  /** True when steps are filtered by scope: `stepScoping` is `scoped` and at least one group is declared. */
  readonly scoped: boolean;
  readonly hoisted: { readonly mode: "tag" | "directory"; readonly strict: boolean };
}

/**
 * Where a file or a feature sits in the tree: the root, a group, or a module under a group.
 * `modulePath` is the module's path below its group, for example `["refunds"]`.
 */
export type NodeScope =
  | { readonly kind: "root" }
  | { readonly kind: "group"; readonly group: string }
  | { readonly kind: "module"; readonly group: string; readonly modulePath: readonly string[] };

/** The rule that decided a feature's node. */
export type NodeOrigin = "path" | "hoisted-directory" | "scope-tag" | "root";

const ROOT: NodeScope = { kind: "root" };

/** Lists every declared module path: a parent before its submodules, duplicates removed. */
const flattenModuleDeclarations = (
  declarations: readonly ModuleDeclaration[] | undefined,
  prefix: readonly string[] = []
): readonly (readonly string[])[] => {
  if (!declarations || declarations.length === 0) {
    return [];
  }

  const results: string[][] = [];
  for (const entry of declarations) {
    if (typeof entry === "string") {
      results.push([...prefix, entry]);
      continue;
    }
    const next = [...prefix, entry.name];
    results.push(next);
    for (const path of flattenModuleDeclarations(entry.submodules ?? undefined, next)) {
      results.push([...path]);
    }
  }

  const unique = new Map<string, readonly string[]>();
  for (const path of results) {
    unique.set(path.join("/"), path);
  }
  return Array.from(unique.values());
};

/** Reads the scope rules' inputs out of the config. */
export const createScopeIndex = (config: ScopeConfigInput): ScopeIndex => {
  const modules = config.modules;
  const caseInsensitive =
    config.platform !== undefined ? config.platform === "win32" : platformIsCaseInsensitive();
  const options = { caseInsensitive };
  const base = config.root !== undefined ? absolutePath(DEFAULT_BASE, toPosix(config.root)) : DEFAULT_BASE;
  const titles: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, modules?.titles ?? {});
  const groups = Object.entries(modules?.groups ?? {}).map(([group, groupConfig]) => {
    const declaredModulePaths = flattenModuleDeclarations(groupConfig.modules);
    const rootAbs = absolutePath(base, groupConfig.root);
    return {
      group,
      root: relativePath(base, rootAbs, options),
      rootAbs,
      modulePaths: [...declaredModulePaths].sort((a, b) => b.length - a.length),
      declaredModulePaths,
    } satisfies GroupIndexEntry;
  });
  const stepScoping = modules?.stepScoping ?? "global";
  return {
    base,
    caseInsensitive,
    titles,
    groups,
    featureRoots: featureRootDirectories(config.roots?.features)
      .map((root) => absolutePath(base, root))
      .sort((a, b) => b.length - a.length),
    stepScoping,
    scoped: stepScoping === "scoped" && groups.length > 0,
    hoisted: {
      mode: modules?.hoistedFeatures?.scope ?? "tag",
      strict: modules?.hoistedFeatures?.strict ?? true,
    },
  };
};

const startsWithSegments = (haystack: readonly string[], needle: readonly string[]): boolean => {
  if (needle.length > haystack.length) {
    return false;
  }
  for (let i = 0; i < needle.length; i += 1) {
    if (haystack[i] !== needle[i]) {
      return false;
    }
  }
  return true;
};

/** `root`, `back-office` or `back-office/refunds`: the id config module selection already uses. */
export const nodeIdOf = (scope: NodeScope): string => {
  switch (scope.kind) {
    case "root":
      return "root";
    case "group":
      return scope.group;
    default:
      return `${scope.group}/${scope.modulePath.join("/")}`;
  }
};

/**
 * File to node. A file belongs to the deepest declared module path under its group's root; failing
 * that, to the group whose root contains it; failing that, to the root. `file` is relative to the
 * project root. A `node:` specifier, such as a built-in module, belongs to the root.
 */
export const nodeForFile = (index: ScopeIndex, file: string): NodeScope => {
  if (file.startsWith("node:")) {
    return ROOT;
  }

  const options = { caseInsensitive: index.caseInsensitive };
  const fileAbs = absolutePath(index.base, file);
  for (const entry of index.groups) {
    if (!isPathUnder(fileAbs, entry.rootAbs, options)) {
      continue;
    }

    const segments = pathSegments(relativePath(entry.rootAbs, fileAbs, options));
    for (const modulePath of entry.modulePaths) {
      if (startsWithSegments(segments, modulePath)) {
        return { kind: "module", group: entry.group, modulePath };
      }
    }
    return { kind: "group", group: entry.group };
  }

  return ROOT;
};

/** A feature's folder implies a group or module that the config does not declare. */
const hoistedDirectoryNode = (
  index: ScopeIndex,
  uri: string
): { readonly node: NodeScope; readonly problem?: string } => {
  const options = { caseInsensitive: index.caseInsensitive };
  const uriAbs = absolutePath(index.base, uri);
  const rootAbs = index.featureRoots.find((candidate) => isPathUnder(uriAbs, candidate, options));
  if (rootAbs === undefined) {
    return { node: ROOT };
  }
  const root = relativePath(index.base, rootAbs, options) || ".";

  const dirSegments = pathSegments(relativePath(rootAbs, uriAbs, options)).slice(0, -1);
  const group = dirSegments[0];
  if (!group) {
    return { node: ROOT };
  }

  const groupEntry = index.groups.find((entry) => entry.group === group);
  if (!groupEntry) {
    if (index.hoisted.strict) {
      return {
        node: ROOT,
        problem: `Feature "${uri}" is under "${root}" and implies group "${group}", but "${group}" is not declared in config.modules.groups.`,
      };
    }
    return { node: ROOT };
  }

  const moduleSegments = dirSegments.slice(1);
  if (moduleSegments.length === 0) {
    return { node: { kind: "group", group } };
  }

  for (const modulePath of groupEntry.modulePaths) {
    if (startsWithSegments(moduleSegments, modulePath)) {
      return { node: { kind: "module", group, modulePath } };
    }
  }

  if (index.hoisted.strict) {
    return {
      node: { kind: "group", group },
      problem: `Feature "${uri}" is under "${root}" and implies module "${group}:${moduleSegments.join(":")}", but no matching module is declared in config.modules.groups.${group}.modules.`,
    };
  }

  return { node: { kind: "group", group } };
};

/**
 * Reads a feature's `@scope` tag: `@scope(back-office)`, `@scope(back-office:refunds)`, and the
 * `:` and `=` spellings (`@scope:back-office`, `@scope=back-office/refunds`). The first tag that
 * parses wins.
 */
export const parseScopeTag = (
  tags: readonly string[] | undefined
): { readonly group: string; readonly modulePath?: readonly string[] } | undefined => {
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

    const parts = raw.replace(/\//g, ":").split(":").filter(Boolean);
    const [group, ...rest] = parts;
    if (!group) {
      continue;
    }

    return rest.length > 0 ? { group, modulePath: rest } : { group };
  }

  return undefined;
};

/** What {@link nodeForFeature} decided, and the problems it found on the way. */
export interface FeatureNode {
  readonly node: NodeScope;
  readonly origin: NodeOrigin;
  /** AM2108 errors: a directory-scoped feature implies a group or module the config does not declare. */
  readonly diagnostics: readonly ProjectDiagnostic[];
}

/**
 * Feature to node. The file rule applies to the feature's path (`uri`, relative to the project
 * root). If that gives the root and `hoistedFeatures.scope` is `directory`, the first folder under a
 * feature root names the group and the next ones the module; an undeclared group or module is an
 * AM2108 error while `hoistedFeatures.strict` is true (the default). In `tag` mode, the default, a
 * hoisted feature stays at the root unless it carries a `@scope` tag. A `@scope` tag overrides the
 * path, except that `@scope(<group>)` on a feature already inside that group keeps the node the path
 * gave, so a module is never downgraded to its group.
 */
export const nodeForFeature = (
  index: ScopeIndex,
  feature: { readonly uri: string; readonly tags?: readonly string[] | undefined }
): FeatureNode => {
  const diagnostics: ProjectDiagnostic[] = [];
  const fileNode = nodeForFile(index, feature.uri);

  let inferred: NodeScope = fileNode;
  let inferredOrigin: NodeOrigin = fileNode.kind === "root" ? "root" : "path";
  if (fileNode.kind === "root" && index.hoisted.mode === "directory") {
    const hoisted = hoistedDirectoryNode(index, feature.uri);
    inferred = hoisted.node;
    inferredOrigin = hoisted.node.kind === "root" ? "root" : "hoisted-directory";
    if (hoisted.problem) {
      diagnostics.push({
        code: AM2108,
        severity: "error",
        message: hoisted.problem,
        uri: feature.uri,
        node: nodeIdOf(hoisted.node),
      });
    }
  }

  const override = parseScopeTag(feature.tags);
  if (!override) {
    return { node: inferred, origin: inferredOrigin, diagnostics };
  }

  if (override.modulePath && override.modulePath.length > 0) {
    return {
      node: { kind: "module", group: override.group, modulePath: override.modulePath },
      origin: "scope-tag",
      diagnostics,
    };
  }

  if (
    (inferred.kind === "module" || inferred.kind === "group") &&
    inferred.group === override.group
  ) {
    return { node: inferred, origin: inferredOrigin, diagnostics };
  }

  return { node: { kind: "group", group: override.group }, origin: "scope-tag", diagnostics };
};

/**
 * Whether a step defined on `stepNode` is visible to a feature on `featureNode`. A feature on the
 * root sees root steps; on a group, root and that group's; on a module, root, its group, and every
 * module on its path (a module's ancestors).
 */
export const isVisible = (stepNode: NodeScope, featureNode: NodeScope): boolean => {
  if (featureNode.kind === "root") {
    return stepNode.kind === "root";
  }

  if (featureNode.kind === "group") {
    if (stepNode.kind === "root") {
      return true;
    }
    return stepNode.kind === "group" && stepNode.group === featureNode.group;
  }

  if (stepNode.kind === "root") {
    return true;
  }
  if (stepNode.kind === "group") {
    return stepNode.group === featureNode.group;
  }
  return (
    stepNode.group === featureNode.group &&
    startsWithSegments(featureNode.modulePath, stepNode.modulePath)
  );
};

/** How specific a node is: modules over groups over the root, and a deeper module over a shallower one. */
export const nodeRank = (scope: NodeScope): number => {
  switch (scope.kind) {
    case "module":
      return 200 + scope.modulePath.length;
    case "group":
      return 100;
    default:
      return 0;
  }
};

/**
 * Orders `items` by descending `rank`, keeping the input order between items of equal rank. Equal
 * rank is broken by position in the input, never by comparing ids as strings, which would put
 * `step-10` before `step-9`. The input must already be in registration order. Returns a new array.
 */
export const orderByRank = <T>(items: readonly T[], rank: (item: T) => number): T[] =>
  items
    .map((item, position) => ({ item, position, rank: rank(item) }))
    .sort((a, b) => b.rank - a.rank || a.position - b.position)
    .map(({ item }) => item);

/**
 * The steps a feature on `featureNode` can use, most specific first. Under `stepScoping: scoped` with
 * at least one group declared, steps are filtered by {@link isVisible} and ranked by {@link nodeRank};
 * otherwise every step is visible, in the order given. `steps` must be in registration order, and
 * `fileOf` gives the file a step was registered in (relative to the project root), or `undefined`
 * for a step that belongs to the root.
 */
export const visibleSteps = <T>(
  index: ScopeIndex,
  steps: readonly T[],
  featureNode: NodeScope,
  fileOf: (step: T) => string | undefined
): T[] => {
  if (!index.scoped) {
    return [...steps];
  }

  const nodeOf = (step: T): NodeScope => {
    const file = fileOf(step);
    return file ? nodeForFile(index, file) : ROOT;
  };

  return orderByRank(
    steps.filter((step) => isVisible(nodeOf(step), featureNode)),
    (step) => nodeRank(nodeOf(step))
  );
};
