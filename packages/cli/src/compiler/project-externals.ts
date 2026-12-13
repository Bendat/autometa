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
 * What the output does with an import decides how the package is found and named, not the bundle's format.
 * A `require` (and a static import in a CommonJS bundle, which esbuild turns into one) gets what `require`
 * would give from the importing file, as a path: exactly what Node would have found had the bundle sat in
 * the project, ignoring the tsconfig `paths` that esbuild would follow into package sources, which is why
 * these packages are external at all. An `import()`, and a static import in an ES module bundle, is
 * resolved by esbuild with the `import` conditions and named by a `file:` URL, which `import()` accepts on
 * every platform (a Windows path it rejects); it is kept only when the file is inside a `node_modules`
 * folder, which is not a `paths` alias. Any other name stays as written, and so does one that cannot be
 * resolved, which Node reports.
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
        // What the output does with the import decides how it is named, not the bundle's format: a CommonJS
        // bundle still `import()`s a dynamic import, and esbuild turns its static imports into `require`.
        const imported = args.kind === "dynamic-import" || (args.kind === "import-statement" && format === "esm");
        const file = imported ? await resolveLikeImport(build, args) : resolveLikeRequire(args.path, args.resolveDir);
        return file === undefined ? { path: args.path, external: true } : { path: file, external: true };
      });
    },
  };
};
