import { createHash, randomBytes } from "crypto";
import { promises as fs, realpathSync } from "fs";
import { builtinModules } from "module";
import { dirname, extname, isAbsolute, join, resolve } from "path";
import type { OutputFile } from "esbuild";
// CommonJS dependency: a named import fails to link under some ESM loaders, and a default import is
// undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as esbuildNs from "esbuild";

const { build } = "build" in esbuildNs ? esbuildNs : (esbuildNs as unknown as { default: typeof esbuildNs }).default;

import { resolveProjectCacheDir } from "@autometa/project";

import { ensureProjectModulesReachable, nodeModulesFrom } from "../compiler/module-cache-link";

import { importUrl } from "./import-url";

const TS_EXTENSIONS = new Set([".ts", ".tsx", ".cts", ".mts"]);
const BUILTIN_EXTERNALS = new Set<string>([
  ...builtinModules,
  ...builtinModules.map((moduleId: string) => `node:${moduleId}`),
]);
// Same defaults as the standalone module compiler. Leaving `@autometa/*` external keeps esbuild
// from following a tsconfig `paths` alias into package sources, which import ESM-only
// `@cucumber/*` packages that esbuild 0.18 cannot bundle (JSON import attributes).
const DEFAULT_EXTERNALS = new Set<string>(["p-limit", "@autometa/*", "@cucumber/*"]);

export interface ModuleLoadOptions {
  readonly cwd: string;
  readonly external?: readonly string[];
  readonly cacheDir?: string;
}

export async function loadModule(
  specifier: string,
  options: ModuleLoadOptions
): Promise<Record<string, unknown>> {
  if (isBareSpecifier(specifier)) {
    return import(specifier);
  }

  const resolvedPath = resolve(options.cwd, specifier);
  const filePath = await resolveFilePath(resolvedPath);
  const extension = extname(filePath).toLowerCase();

  if (TS_EXTENSIONS.has(extension)) {
    return loadTranspiledModule(filePath, options);
  }

  return import(importUrl(filePath));
}

function isBareSpecifier(specifier: string): boolean {
  if (!specifier) {
    return false;
  }
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    return false;
  }
  return !isAbsolute(specifier);
}

async function resolveFilePath(pathCandidate: string): Promise<string> {
  if (await pathExists(pathCandidate)) {
    return pathCandidate;
  }

  const directory = dirname(pathCandidate);
  const fileName = pathCandidate.slice(directory.length + 1);

  for (const extension of TS_EXTENSIONS) {
    const candidate = join(directory, `${fileName}${extension}`);
    if (await pathExists(candidate)) {
      return candidate;
    }
  }

  throw new Error(`Unable to resolve module at ${pathCandidate}`);
}

async function loadTranspiledModule(
  filePath: string,
  options: ModuleLoadOptions
): Promise<Record<string, unknown>> {
  const cacheDirectory = options.cacheDir ?? resolveProjectCacheDir(options.cwd);
  await fs.mkdir(cacheDirectory, { recursive: true });

  const stats = await fs.stat(filePath);
  // The compiled config is imported by name from its own folder, so that folder is where Node looks for
  // the packages the config imports. It is named by the config's path, its modification time and the
  // `node_modules` folders those names must reach, so each project gets its own, whatever cache folder it shares.
  // The folders the cache already sees are part of the name too: they decide which links the compiled config needs.
  const configs = join(cacheDirectory, "configs");
  await fs.mkdir(configs, { recursive: true });
  const cacheKey = createCacheKey(filePath, stats.mtimeMs, [
    ...nodeModulesFrom(options.cwd),
    "",
    ...nodeModulesFrom(realpathSync(configs)),
  ]);
  const keyFolder = join(configs, cacheKey);
  await fs.mkdir(keyFolder, { recursive: true });
  const outputFile = join(await ensureProjectModulesReachable(keyFolder, options.cwd), "config.cjs");

  if (!(await pathExists(outputFile))) {
    const external = new Set<string>([
      ...BUILTIN_EXTERNALS,
      ...DEFAULT_EXTERNALS,
      ...(options.external ?? []),
    ]);

    const result = await build({
      entryPoints: [filePath],
      absWorkingDir: options.cwd,
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node20",
      sourcemap: "inline",
      write: false,
      external: Array.from(external),
    });

    const output = result.outputFiles?.find((file: OutputFile) => !file.path.endsWith(".map"));
    if (!output) {
      throw new Error(`Failed to compile module at ${filePath}`);
    }

    await writeFileAtomically(outputFile, output.text);
  }

  const moduleUrl = `${importUrl(outputFile)}?v=${cacheKey}`;
  return import(moduleUrl);
}

/**
 * Writes to a file of our own and renames it over the target. The target's name is a hash of the source
 * file and its modification time, so any run that needs it wants these same bytes; what it must never
 * see is half of them, which is what a plain write gives a run that finds the file while another writes it.
 */
async function writeFileAtomically(target: string, text: string): Promise<void> {
  const temporary = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await fs.writeFile(temporary, text, "utf8");
    try {
      await fs.rename(temporary, target);
    } catch (error) {
      // Windows refuses to replace a file another run has open; it holds the same bytes, so keep it.
      if (!(await pathExists(target))) {
        throw error;
      }
    }
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

function createCacheKey(filePath: string, mtimeMs: number, nodeModules: readonly string[]): string {
  return createHash("sha1")
    .update(filePath)
    .update(String(mtimeMs))
    .update(nodeModules.join("\n"))
    .digest("hex");
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await fs.access(path);
    return true;
  } catch {
    return false;
  }
}
