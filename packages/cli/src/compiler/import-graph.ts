import { isAbsolute, join, relative, resolve } from "node:path";

import type { BuildOptions, Metafile } from "esbuild";
import type { BuilderConfig } from "@autometa/config";

import { compilerExternals, esbuildBuild } from "./module-compiler";

/**
 * Which files import which, as esbuild saw the project's event, support and step files (D-153 item 2 and 3). Paths are from the
 * project root, with forward slashes, as the project model names its files; a file outside the root starts with `../`.
 * Only files esbuild bundled are in it: a package left to Node (`@autometa/*`, anything in `builder.external`) and a Node
 * built-in are not.
 */
export interface ImportGraph {
  /** Whether the bundle holds the file. */
  has(file: string): boolean;
  /**
   * Every file that imports `file`, directly or through others, sorted. A file is never its own importer, and a file the bundle
   * does not hold has none.
   */
  importersOf(file: string): readonly string[];
  /**
   * Every file `file` imports, directly or through others, sorted. A file never reaches itself, and a file the bundle does not
   * hold reaches nothing.
   */
  importsOf(file: string): readonly string[];
  /** What each file imports directly, sorted, for the files that import anything: what {@link importGraphFromEdges} reads back. */
  edges(): ImportEdges;
}

/** What each file imports directly, from the project root: the part of an {@link ImportGraph} a watch keeps between runs. */
export type ImportEdges = Readonly<Record<string, readonly string[]>>;

const toPosix = (path: string): string => path.replace(/\\/gu, "/");

/** The files reached from `file` along `next`, transitively, sorted; `file` itself only when it is not its own start. */
const closure = (file: string, next: ReadonlyMap<string, ReadonlySet<string>>): readonly string[] => {
  const found = new Set<string>();
  const pending = [file];
  while (pending.length > 0) {
    for (const target of next.get(pending.pop() as string) ?? []) {
      if (!found.has(target)) {
        found.add(target);
        pending.push(target);
      }
    }
  }
  found.delete(file);
  return Array.from(found).sort();
};

const graphOf = (known: ReadonlySet<string>, forward: ReadonlyMap<string, ReadonlySet<string>>): ImportGraph => {
  const reverse = new Map<string, Set<string>>();
  for (const [file, targets] of forward) {
    for (const target of targets) {
      let importers = reverse.get(target);
      if (!importers) {
        importers = new Set();
        reverse.set(target, importers);
      }
      importers.add(file);
    }
  }
  return {
    has: (file) => known.has(file),
    importersOf: (file) => closure(file, reverse),
    importsOf: (file) => closure(file, forward),
    edges: () =>
      Object.fromEntries(
        Array.from(forward)
          .filter(([, targets]) => targets.size > 0)
          .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
          .map(([file, targets]) => [file, Array.from(targets).sort()])
      ),
  };
};

/**
 * The graph an esbuild metafile describes. `base` is the folder the metafile's paths are relative to (esbuild's
 * `absWorkingDir`) and `projectRoot` the folder the graph's paths are made relative to.
 */
export function importGraphFromMetafile(metafile: Metafile, projectRoot: string, base: string = projectRoot): ImportGraph {
  const named = (path: string): string => toPosix(relative(projectRoot, resolve(base, path)));
  const known = new Set<string>();
  const forward = new Map<string, Set<string>>();
  for (const [input, details] of Object.entries(metafile.inputs)) {
    const file = named(input);
    known.add(file);
    const targets = forward.get(file) ?? new Set<string>();
    forward.set(file, targets);
    for (const edge of details.imports) {
      // `external` marks what esbuild left to Node; it is not a file of the bundle.
      if (edge.external === true) {
        continue;
      }
      targets.add(named(edge.path));
    }
  }
  return graphOf(known, forward);
}

/** The graph {@link ImportGraph.edges} listed: every file named as an importer or as imported is known. */
export function importGraphFromEdges(edges: ImportEdges): ImportGraph {
  const known = new Set<string>();
  const forward = new Map<string, Set<string>>();
  for (const [file, targets] of Object.entries(edges)) {
    known.add(file);
    forward.set(file, new Set(targets));
    for (const target of targets) {
      known.add(target);
    }
  }
  return graphOf(known, forward);
}

export interface BuildImportGraphOptions {
  /** The folder paths are relative to, and esbuild's working folder, as the compiler uses it. */
  readonly projectRoot: string;
  /** `builder` from the config: its `tsconfig` and `external` decide what esbuild resolves. */
  readonly builder?: BuilderConfig | undefined;
}

/**
 * Bundles the files in memory, as `compileModules` bundles them (same externals, same tsconfig), and returns who imports whom.
 * Nothing is written and nothing runs. It answers `undefined` when esbuild cannot bundle them (a syntax error, a missing
 * import): the run reports that itself, and the caller treats every changed file as unplaced.
 */
export async function buildImportGraph(
  entries: readonly string[],
  options: BuildImportGraphOptions
): Promise<ImportGraph | undefined> {
  if (entries.length === 0) {
    return importGraphFromMetafile({ inputs: {}, outputs: {} }, options.projectRoot);
  }
  const tsconfig = options.builder?.tsconfig ? resolve(options.projectRoot, options.builder.tsconfig) : undefined;
  const buildOptions: BuildOptions = {
    absWorkingDir: options.projectRoot,
    // Named entries, so two files whose output would share a name (steps/foo.ts and steps/foo.js) do not collide.
    entryPoints: Object.fromEntries(
      entries.map((entry, index) => [`entry-${index}`, isAbsolute(entry) ? entry : resolve(options.projectRoot, entry)])
    ),
    // Never written (`write: false`); esbuild still wants one output folder for several entry points.
    outdir: join(options.projectRoot, ".autometa-import-graph"),
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    metafile: true,
    external: compilerExternals(options.builder),
    logLevel: "silent",
    treeShaking: false,
    ...(tsconfig ? { tsconfig } : {}),
  };
  try {
    const built = await esbuildBuild(buildOptions);
    return built.metafile ? importGraphFromMetafile(built.metafile, options.projectRoot) : undefined;
  } catch {
    return undefined;
  }
}
