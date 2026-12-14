import { extname } from "node:path";

// CommonJS dependency: see module-loader.ts for why the names are read off the namespace.
import * as esbuildNs from "esbuild";

const { buildSync } = "buildSync" in esbuildNs ? esbuildNs : (esbuildNs as unknown as { default: typeof esbuildNs }).default;

const TYPESCRIPT = new Set([".ts", ".tsx", ".mts", ".cts"]);

/**
 * What a file with decorators or `accessor` fields has at the start of a line: a decorator (`@name`, `@(expression)`), or
 * a member that begins with the `accessor` keyword after its modifiers. A doc comment's `@param` starts after a `*`, so it
 * is not taken for one.
 */
const NEEDS_LOWERING = /^[ \t]*(?:@[A-Za-z_$(]|(?:[a-z]+[ \t]+)*accessor[ \t]+[#A-Za-z_$[])/mu;

/**
 * The project loader's `transformSource` for the preflight and the commands that read step files (`steps`, `verify`,
 * `env`): a TypeScript file with decorators or `accessor` fields is compiled by esbuild, the compiler the run bundles
 * its files with, so the file means the same thing in both. jiti's own compiler reads standard decorators as legacy
 * ones and cannot read `accessor` at all.
 *
 * esbuild lowers decorators to plain JavaScript whatever the target, reads the file's `tsconfig.json` (a project that
 * sets `experimentalDecorators: true` gets legacy decorators, as in the run), and leaves the imports and exports as
 * they are for jiti to turn into modules. A file without them is left to jiti, as it always was.
 */
export const lowerDecoratedSource = (file: string, source: string): string | undefined => {
  if (!TYPESCRIPT.has(extname(file).toLowerCase()) || !NEEDS_LOWERING.test(source)) {
    return undefined;
  }
  const { outputFiles } = buildSync({
    entryPoints: [file],
    bundle: false,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
    logLevel: "silent",
  });
  return outputFiles[0]?.text;
};
