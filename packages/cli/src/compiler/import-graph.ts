import { isAbsolute, join, relative, resolve } from "node:path";

import type { BuildOptions, Metafile } from "esbuild";
import type { BuilderConfig } from "@autometa/config";

import { compilerExternals, esbuildBuild } from "./module-compiler";

/**
 * Which files import which, as esbuild saw the project's event, support and step files (D-153 item 3). Paths are from the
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
}

const toPosix = (path: string): string => path.replace(/\\/gu, "/");

/**
 * The graph an esbuild metafile describes. `base` is the folder the metafile's paths are relative to (esbuild's
 * `absWorkingDir`) and `projectRoot` the folder the graph's paths are made relative to.
 */
export function importGraphFromMetafile(metafile: Metafile, projectRoot: string, base: string = projectRoot): ImportGraph {
  const named = (path: string): string => toPosix(relative(projectRoot, resolve(base, path)));
  const known = new Set<string>();
  const direct = new Map<string, Set<string>>();
  for (const [input, details] of Object.entries(metafile.inputs)) {
    const file = named(input);
    known.add(file);
    for (const edge of details.imports) {
      // `external` marks what esbuild left to Node; it is not a file of the bundle.
      if (edge.external === true) {
        continue;
      }
      const target = named(edge.path);
      let importers = direct.get(target);
      if (!importers) {
        importers = new Set();
        direct.set(target, importers);
      }
      importers.add(file);
    }
  }

  const importersOf = (file: string): readonly string[] => {
    const found = new Set<string>();
    const pending = [file];
    while (pending.length > 0) {
      for (const importer of direct.get(pending.pop() as string) ?? []) {
        if (!found.has(importer)) {
          found.add(importer);
          pending.push(importer);
        }
      }
    }
    found.delete(file);
    return Array.from(found).sort();
  };
  return { has: (file) => known.has(file), importersOf };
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
