import { createHash, randomBytes } from "node:crypto";
import { realpathSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { builtinModules } from "node:module";
import { isAbsolute, join, resolve } from "node:path";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";

// CommonJS dependency: a named import fails to link under some ESM loaders, and a default import is
// undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as esbuildNs from "esbuild";

const { build } = "build" in esbuildNs ? esbuildNs : (esbuildNs as unknown as { default: typeof esbuildNs }).default;
import type { BuildOptions, Metafile } from "esbuild";

/** esbuild's `build`, loaded the way this file loads it, for the one other module that bundles (`import-graph.ts`). */
export const esbuildBuild: typeof build = build;

import { ensureProjectModulesReachable } from "./module-cache-link";
import type {
  BuildHook,
  BuildHookContext,
  BuilderConfig,
  ModuleFormat,
  SourceMapSetting,
} from "@autometa/config";

export interface CompileModulesOptions {
  readonly cwd: string;
  readonly cacheDir: string;
  readonly builder?: BuilderConfig;
  /**
   * Bundle the files so none of them runs until it is asked for. The bundle exports `loaders`: a
   * function per file, keyed by its absolute path with forward slashes, that imports it and returns
   * its exports. Every file still shares one copy of the modules it imports, so an environment built
   * in a shared file is the same object in each step file that uses it. Without it the bundle imports
   * every file at once and exports `modules`, in the order given.
   */
  readonly lazy?: boolean;
}

export interface CompileModulesResult {
  readonly bundlePath: string;
  /**
   * The folder this compile wrote to: `<modules folder>/<format>/<run folder>`, which belongs to this
   * run alone. The aggregate entry, the bundle, its source map and the `package.json` type marker are
   * all in it. Two runs that share a cache folder never write to, or remove, each other's.
   */
  readonly outDir: string;
  readonly format: ModuleFormat;
  /**
   * What esbuild says the bundle holds: its inputs (every file the step, support and event files import, with
   * what each imports in turn) and its output. Absent when no file was bundled (`bundlePath` is then the empty
   * aggregate entry). A caller that has to know which files a change reaches reads the import graph here.
   */
  readonly metafile?: Metafile;
  /**
   * Removes the run's folder. Best effort and safe to call twice. It is also done when the process
   * exits (unless the folder is under a configured `builder.outDir`, which is left for you to read).
   */
  readonly dispose: () => Promise<void>;
}

const DEFAULT_FORMAT: ModuleFormat = "cjs";
const DEFAULT_TARGET = "node20";
const DEFAULT_SOURCEMAP: SourceMapSetting = "inline";
const DEFAULT_EXTERNALS = [
  "p-limit",
  "@autometa/*",
  "@cucumber/*",
];

const BUILTIN_EXTERNALS = new Set<string>([
  ...builtinModules,
  ...builtinModules.map((moduleId) => `node:${moduleId}`),
]);

/** How long a run folder from another host is left before it counts as abandoned. */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const HOST_TAG = createHash("sha1").update(hostname()).digest("hex").slice(0, 6);

/** `<host tag>-<pid>-<random>`: the host tag lets a later run tell a pid that is gone here from one it cannot see. */
const RUN_FOLDER = /^([0-9a-f]{6})-(\d+)-[0-9a-f]{8}$/u;

const newRunFolderName = (): string => `${HOST_TAG}-${process.pid}-${randomBytes(4).toString("hex")}`;

/** Folders this process created under the cache folder and has not yet removed; one exit handler clears them. */
const ownFolders = new Set<string>();
let exitHandlerInstalled = false;

const removeOwnFoldersSync = (): void => {
  for (const folder of ownFolders) {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // Best effort: a later run's sweep removes what is left.
    }
  }
  ownFolders.clear();
};

const trackForCleanup = (folder: string): void => {
  ownFolders.add(folder);
  if (!exitHandlerInstalled) {
    exitHandlerInstalled = true;
    process.once("exit", removeOwnFoldersSync);
  }
};

const processIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists but is not ours to signal.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * Removes the run folders under `formatDir` whose run is over: the process is gone on this host, or the
 * run is from another host (or a name we cannot read the host of) and its folder is more than a day old.
 * A folder whose process is alive on this host is never removed, and nothing that is not a run folder is
 * touched, so a run in progress is safe.
 */
export async function sweepStaleRunFolders(formatDir: string): Promise<void> {
  let names: string[];
  try {
    names = await readdir(formatDir);
  } catch {
    return;
  }
  await Promise.all(
    names.map(async (name) => {
      const match = RUN_FOLDER.exec(name);
      if (!match) {
        return;
      }
      const folder = join(formatDir, name);
      try {
        const abandoned =
          match[1] === HOST_TAG
            ? !processIsAlive(Number(match[2]))
            : Date.now() - (await stat(folder)).mtimeMs > STALE_AFTER_MS;
        if (abandoned) {
          await rm(folder, { recursive: true, force: true });
        }
      } catch {
        // Another run swept it first, or it is held open: leave it for the next sweep.
      }
    })
  );
}

/** What a bundle of the project leaves to Node: the built-in modules, `@autometa/*` and `@cucumber/*`, and `builder.external`. */
export function compilerExternals(builder?: BuilderConfig): string[] {
  return Array.from(new Set<string>([...BUILTIN_EXTERNALS, ...DEFAULT_EXTERNALS, ...(builder?.external ?? [])]));
}

export async function compileModules(
  orderedEntries: readonly string[],
  options: CompileModulesOptions
): Promise<CompileModulesResult> {
  const format = options.builder?.format ?? DEFAULT_FORMAT;
  const target = options.builder?.target ?? DEFAULT_TARGET;
  const esbuildTarget: string | string[] = Array.isArray(target)
    ? [...target] as string[]
    : target;
  const sourcemap = options.builder?.sourcemap ?? DEFAULT_SOURCEMAP;
  const tsconfig = options.builder?.tsconfig
    ? resolve(options.cwd, options.builder.tsconfig)
    : undefined;
  const external = compilerExternals(options.builder);
  const baseOutDir = resolveOutputBase(options);
  const formatDir = join(baseOutDir, format);
  // Every file this run writes and then loads goes in a folder of its own, so a run that starts while
  // another is importing its bundle (two processes in one project, an IDE beside a terminal) never
  // removes or rewrites what the other is using.
  const runDir = join(formatDir, newRunFolderName());
  await sweepStaleRunFolders(formatDir);
  await ensureOutputDirectory(runDir, format);
  // A cache folder outside the project cannot see the project's packages from where the bundle sits; the
  // packages it leaves out (`@autometa/*` and the rest) are imported by name and Node looks them up from here.
  // `outDir` holds the bundle: the run's folder, or one inside it when the links need that.
  const outDir = await ensureProjectModulesReachable(runDir, options.cwd);
  if (!options.builder?.outDir) {
    trackForCleanup(runDir);
  }
  const dispose = async (): Promise<void> => {
    ownFolders.delete(runDir);
    await rm(runDir, { recursive: true, force: true }).catch(() => undefined);
  };
  const entryFile = await createAggregateEntryFile(orderedEntries, options, outDir);

  const resolvedEntries = orderedEntries.map((entry) =>
    isAbsolute(entry) ? entry : resolve(options.cwd, entry)
  );

  const hookContext: BuildHookContext = {
    cwd: options.cwd,
    cacheDir: options.cacheDir,
    outDir,
    entries: resolvedEntries,
    format,
    ...(target !== undefined ? { target } : {}),
    ...(sourcemap !== undefined ? { sourcemap } : {}),
    ...(tsconfig ? { tsconfig } : {}),
    ...(external.length > 0 ? { external } : {}),
  };

  await runHooks(options.builder?.hooks?.before, hookContext);

  if (resolvedEntries.length > 0) {
    const entryName = "__autometa_entry__";
    const bundleFileName = format === "esm" ? "__modules__.mjs" : "__modules__.cjs";
    const outfile = join(outDir, bundleFileName);
    const buildOptions: BuildOptions = {
      absWorkingDir: options.cwd,
      entryPoints: {
        [entryName]: entryFile,
      },
      // The source map's paths are written relative to this file, and read relative to where Node loads it from,
      // which is its real path (a linked `node_modules`, macOS's `$TMPDIR`): the two have to be the same.
      outfile: join(realpathSync(outDir), bundleFileName),
      bundle: true,
      format,
      platform: "node",
      target: esbuildTarget,
      sourcemap,
      splitting: false,
      write: true,
      external,
      logLevel: "silent",
      treeShaking: false,
      metafile: true,
      ...(tsconfig ? { tsconfig } : {}),
    };
    const built = await build(buildOptions);

    await runHooks(options.builder?.hooks?.after, hookContext);

    return {
      bundlePath: outfile,
      outDir,
      format,
      ...(built.metafile ? { metafile: built.metafile } : {}),
      dispose,
    };
  }

  await runHooks(options.builder?.hooks?.after, hookContext);

  return {
    bundlePath: entryFile,
    outDir,
    format,
    dispose,
  };
}

function resolveOutputBase(options: CompileModulesOptions): string {
  if (!options.builder?.outDir) {
    return join(options.cacheDir, "modules");
  }

  const configured = options.builder.outDir;
  return isAbsolute(configured) ? configured : resolve(options.cwd, configured);
}

/** Creates the run's own folder, which nothing else writes to, with the marker that tells Node how to read the bundle. */
async function ensureOutputDirectory(outDir: string, format: ModuleFormat): Promise<void> {
  await mkdir(outDir, { recursive: true });
  const packageJsonPath = join(outDir, "package.json");
  const typeField = format === "esm" ? "module" : "commonjs";
  await writeFile(packageJsonPath, JSON.stringify({ type: typeField }, null, 2), "utf8");
}

/**
 * `value` as a literal in generated JavaScript. JSON.stringify quotes it; `<` (so `</script>` cannot end a script
 * element) and the line separators U+2028 and U+2029 are escaped too. The literal reads as the same value.
 */
const toCodeLiteral = (value: string): string =>
  JSON.stringify(value).replace(/[<\u2028\u2029]/gu, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);

async function createAggregateEntryFile(
  entries: readonly string[],
  options: CompileModulesOptions,
  runDir: string
): Promise<string> {
  if (entries.length === 0) {
    const stubPath = join(runDir, "__noop__.ts");
    await writeFile(stubPath, "export {};", "utf8");
    return stubPath;
  }

  const aggregatePath = join(runDir, "__entry__.ts");
  const uniqueEntries = Array.from(new Set(entries.map((entry) =>
    isAbsolute(entry) ? entry : resolve(options.cwd, entry)
  )));

  if (options.lazy) {
    const loaders = uniqueEntries
      .map((entry) => `  ${toCodeLiteral(entry.replace(/\\/g, "/"))}: () => import(${toCodeLiteral(entry)}),`)
      .join("\n");
    await writeFile(aggregatePath, `export const loaders = {\n${loaders}\n};\nexport default loaders;\n`, "utf8");
    return aggregatePath;
  }

  const moduleIdentifiers = uniqueEntries.map((_, index) => `module_${index}`);
  const imports = uniqueEntries
    .map((entry, index) => `import * as ${moduleIdentifiers[index]} from ${toCodeLiteral(entry)};`)
    .join("\n");

  //  Search for a module that exports stepsEnvironment
  // Create a helper function that prevents esbuild from constant-folding property accesses
  const stepsChecks = moduleIdentifiers.map((id) => {
    return `  const val_${id} = ${id}['stepsEnvironment'];
  if (val_${id}) return val_${id};`;
  }).join('\n');

  const contents = `${imports}

function __findStepsEnvironment() {
${stepsChecks}
  return undefined;
}

export const stepsEnvironment = __findStepsEnvironment();
export const modules = [${moduleIdentifiers.join(', ')}];
export default modules;\n`;

  await writeFile(aggregatePath, contents, "utf8");

  return aggregatePath;
}

async function runHooks(
  hooks: readonly BuildHook[] | undefined,
  context: BuildHookContext
): Promise<void> {
  if (!hooks || hooks.length === 0) {
    return;
  }

  for (const hook of hooks) {
    await hook(context);
  }
}
