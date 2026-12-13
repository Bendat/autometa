import { builtinModules, createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

import type { OnResolveArgs, Plugin, PluginBuild } from "esbuild";

const BUILTINS = new Set<string>([...builtinModules, ...builtinModules.map((id) => `node:${id}`)]);

const escapeRegExp = (text: string): string => text.replace(/[.+?^${}()|[\]\\]/gu, "\\$&");

/**
 * Whether an import is one of the external patterns, the way esbuild reads them: a name matches itself
 * and what is inside it (`p-limit` matches `p-limit/sub`), and `*` matches anything.
 */
const matcherFor = (patterns: readonly string[]): ((specifier: string) => boolean) => {
  const tests = patterns
    .filter((pattern) => !BUILTINS.has(pattern))
    .map((pattern) => {
      const source = pattern.split("*").map(escapeRegExp).join(".*");
      return new RegExp(`^${source}(?:/.*)?$`, "u");
    });
  return (specifier) => tests.some((test) => test.test(specifier));
};

/**
 * Keeps a package an external import, but names the file it resolves to from the importing file,
 * instead of leaving a bare name for Node to look up from wherever the bundle was written.
 *
 * The bundle lives in the cache folder. With the default folder (`node_modules/.cache/autometa`) a bare
 * name finds the project's packages by walking up; a folder anywhere else (`AUTOMETA_CACHE_DIR` in the
 * OS temp folder, a CI cache) finds none of them, and the run fails with AM1002. Resolving here, from
 * the project's own files, makes the bundle work wherever it is written.
 *
 * A CommonJS bundle gets what `require` would give from the importing file, a path, which is exactly what
 * Node would have found had the bundle sat in the project (it ignores the tsconfig `paths` that esbuild
 * would follow into package sources, which is why these packages are external at all). An ES module
 * bundle gets a `file:` URL from esbuild's own resolution, kept only when it is a file inside a
 * `node_modules` folder, which is not a `paths` alias; any other name stays as written. A name that cannot
 * be resolved stays as written too, and Node reports it.
 */
export const projectExternals = (
  patterns: readonly string[],
  format: "cjs" | "esm"
): { readonly external: string[]; readonly plugins: Plugin[] } => {
  // esbuild settles its own `external` list before any plugin is asked, so a package the plugin should
  // name is left out of it. What stays: Node's built-ins and patterns that are not package names.
  const bare = (pattern: string): boolean => !BUILTINS.has(pattern) && !/^[./]|^[a-zA-Z]:[\\/]/u.test(pattern);
  return {
    external: patterns.filter((pattern) => !bare(pattern)),
    plugins: [projectExternalsPlugin(patterns.filter(bare), format)],
  };
};

const MARK = "autometa-project-externals";

const resolveLikeRequire = (specifier: string, resolveDir: string): string | undefined => {
  try {
    return createRequire(join(resolveDir, "noop.js")).resolve(specifier);
  } catch {
    return undefined;
  }
};

const resolveLikeImport = async (
  build: PluginBuild,
  args: OnResolveArgs
): Promise<string | undefined> => {
  const resolved = await build.resolve(args.path, {
    kind: args.kind,
    resolveDir: args.resolveDir,
    importer: args.importer,
    pluginData: MARK,
  });
  if (resolved.errors.length > 0 || !resolved.path || resolved.external || !/[\\/]node_modules[\\/]/u.test(resolved.path)) {
    return undefined;
  }
  return pathToFileURL(resolved.path).href;
};

const projectExternalsPlugin = (patterns: readonly string[], format: "cjs" | "esm"): Plugin => {
  const isExternal = matcherFor(patterns);
  return {
    name: "autometa-project-externals",
    setup(build) {
      build.onResolve({ filter: /^[^./]/u }, async (args) => {
        if (args.pluginData === MARK || isAbsolute(args.path) || /^[a-zA-Z]:[\\/]/u.test(args.path)) {
          return undefined;
        }
        if (!isExternal(args.path)) {
          return undefined;
        }
        const file = format === "cjs" ? resolveLikeRequire(args.path, args.resolveDir) : await resolveLikeImport(build, args);
        return file === undefined ? { path: args.path, external: true } : { path: file, external: true };
      });
    },
  };
};
