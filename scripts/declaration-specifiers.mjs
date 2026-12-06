/**
 * Helpers shared by `emit-cjs-declarations.mjs` and `verify-package-entrypoints.mjs`.
 *
 * A declaration file refers to its neighbours with module specifiers. `tsc` writes them without an
 * extension (`"./timeouts"`), which `moduleResolution: node` accepts and `node16`/`nodenext` reject
 * for ES modules. These helpers find the relative specifiers in a declaration file and resolve them
 * to the file they mean, so that they can be rewritten with an explicit extension (`.js` in a
 * `.d.ts`, `.cjs` in a `.d.cts`) or checked.
 */
import { existsSync, statSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import ts from "typescript";

const isRelative = (specifier) =>
  specifier === "." ||
  specifier === ".." ||
  specifier.startsWith("./") ||
  specifier.startsWith("../");

/**
 * Returns every relative module specifier in a declaration file as `{ specifier, start, end }`,
 * where `start`/`end` delimit the specifier text inside the quotes.
 */
export function relativeSpecifiers(fileName, text) {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = [];
  const record = (node) => {
    if (node && ts.isStringLiteral(node) && isRelative(node.text)) {
      found.push({ specifier: node.text, start: node.getStart(source) + 1, end: node.getEnd() - 1 });
    }
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      record(node.moduleSpecifier);
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (ts.isExternalModuleReference(node.moduleReference)) record(node.moduleReference.expression);
    } else if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) record(node.argument.literal);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** A path for messages shown to people: forward slashes on every platform. */
export const toPosix = (path) => path.split(sep).join("/");

const isFile = (path) => existsSync(path) && statSync(path).isFile();

/**
 * Resolves a relative specifier written in the declaration file `fromFile` to the module it names
 * and returns it without extension, as a path relative to the importing file's directory (always
 * `./x` or `../x`, posix separators). Understands the three spellings a declaration file can use:
 * `./x` (tsc output), `./x.js` and `./x.cjs` (already rewritten), and `./dir` (resolves to
 * `./dir/index`). Returns `undefined` when nothing matches.
 *
 * `declarationExtensions` are the declaration suffixes to look for, in order, for example
 * `[".d.ts"]` or `[".d.cts", ".d.ts"]`.
 */
export function resolveRelative(fromFile, specifier, declarationExtensions = [".d.ts"]) {
  const directory = dirname(fromFile);
  const trimmed = specifier.replace(/\.(?:c|m)?js$/, "");
  const candidates = [trimmed, `${trimmed}/index`];
  if (trimmed === "." || trimmed === "..") candidates.unshift(`${trimmed}/index`);
  for (const candidate of candidates) {
    for (const extension of declarationExtensions) {
      if (isFile(join(directory, `${candidate}${extension}`))) {
        return candidate.startsWith(".") ? candidate : `./${candidate}`;
      }
    }
  }
  return undefined;
}

/** Applies `rewrite(specifier)` to every relative specifier of `text`; `undefined` keeps it. */
export function rewriteSpecifiers(fileName, text, rewrite) {
  const found = relativeSpecifiers(fileName, text).sort((a, b) => b.start - a.start);
  let out = text;
  for (const { specifier, start, end } of found) {
    const replacement = rewrite(specifier);
    if (replacement !== undefined && replacement !== specifier) {
      out = `${out.slice(0, start)}${replacement}${out.slice(end)}`;
    }
  }
  return out;
}
