import { extname } from "node:path";

// CommonJS dependency: see module-loader.ts for why the names are read off the namespace.
import * as esbuildNs from "esbuild";

const { buildSync } = "buildSync" in esbuildNs ? esbuildNs : (esbuildNs as unknown as { default: typeof esbuildNs }).default;

const TYPESCRIPT = new Set([".ts", ".tsx", ".mts", ".cts"]);

/** A decorator: an `@` that starts a name or an expression, and that does not follow a name, a quote or a path. */
const DECORATOR = /(?:^|[^\w$'"`/.@-])@[A-Za-z_$(]/u;

/** An `accessor` field: the keyword, then the field's name. */
const ACCESSOR = /\baccessor[ \t]+[#A-Za-z_$[]/u;

/** A line that is only a comment, where `@param` and `@ts-expect-error` are not decorators. */
const COMMENT_LINE = /^[ \t]*(?:\*|\/\/|\/\*)/u;

/**
 * Whether a file may use decorators or `accessor` fields, wherever they stand: at the start of a line, after `export`, or
 * inside a class written on one line. It looks at each line that is not only a comment, and errs towards yes: a decorator
 * in a string or after code on the same line as a comment reads as one, and the file then goes through esbuild, which
 * compiles it as the run does. A miss is the only cost that matters, and a name in an import (`"@scope/name"`), an
 * address (`a@b.com`) and a doc comment are never taken for one.
 */
const mayHaveDecorators = (source: string): boolean =>
  source.split("\n").some((line) => !COMMENT_LINE.test(line) && (DECORATOR.test(line) || ACCESSOR.test(line)));

/**
 * The project loader's `transformSource` for the preflight and the commands that read step files (`steps`, `verify`,
 * `env`): a TypeScript file with decorators or `accessor` fields is compiled by esbuild, the compiler the run bundles
 * its files with, so the file means the same thing in both. jiti's own compiler reads standard decorators as legacy
 * ones and cannot read `accessor` at all.
 *
 * esbuild lowers decorators to plain JavaScript whatever the target, reads the file's `tsconfig.json` (a project that
 * sets `experimentalDecorators: true` gets legacy decorators, as in the run), and leaves the imports and exports as
 * they are for jiti to turn into modules. A file without them is left to jiti, as it always was.
 *
 * The code carries an inline source map, which the project loader keeps for the call-site capture: a step registered below a
 * decorated class is reported on the line the author wrote it on.
 */
export const lowerDecoratedSource = (file: string, source: string): string | undefined => {
  if (!TYPESCRIPT.has(extname(file).toLowerCase()) || !mayHaveDecorators(source)) {
    return undefined;
  }
  const { outputFiles } = buildSync({
    entryPoints: [file],
    bundle: false,
    write: false,
    format: "esm",
    platform: "node",
    target: "es2022",
    // The map goes with the code, so a position in what runs is read back as a line of the file as written.
    sourcemap: "inline",
    sourcesContent: true,
    logLevel: "silent",
  });
  return outputFiles[0]?.text;
};
