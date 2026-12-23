/**
 * The documentation bar of `config-surface.ts`, for packages a user imports from directly. Every export of an entry point,
 * and every public member of an exported class, interface or object, is read with the TypeScript compiler, so a new one is
 * checked the day it is added.
 *
 * - Every one needs a description.
 * - An exported function, and a method of a type in `calledTypes`, also needs an `@example`.
 * - An optional member of a `...Options` or `...Config` type says what it defaults to (or `@defaultValue`).
 * - Every `@example` has to compile. One that imports is compiled as written; any other is compiled after the imports of
 *   its package (`EntryPoint.prelude`).
 */
import { dirname, resolve, sep } from "node:path";

import ts from "typescript";

import type { Problem } from "./config-docs";
import { compileExamples, type Example, type SurfaceEntry } from "./config-surface";

export interface ApiEntry extends SurfaceEntry {
  /** The package the entry belongs to, as a key of `API_PACKAGES`. */
  readonly package: string;
  /** `file:line`, for the failure message. */
  readonly location: string;
  /** An optional member of an options type, which has to say its default. */
  readonly optionalSetting: boolean;
}

export interface EntryPoint {
  readonly file: string;
  /** Imports and declarations placed before an example that imports nothing. */
  readonly prelude: string;
}

export interface ApiPackage {
  readonly entries: readonly EntryPoint[];
  /** Types whose methods a user calls: each method needs an `@example`. */
  readonly calledTypes: ReadonlySet<string>;
}

const OPTION_TYPE = /(?:Options|Config)$/;

/** Reads what the entry points export. `sourceDir` is where the package's own declarations are. */
export function readApi(name: string, pack: ApiPackage, repoRoot: string): ApiEntry[] {
  const posix = (path: string): string => path.split(sep).join("/");
  const files = pack.entries.map((entry) => posix(resolve(repoRoot, entry.file)));
  const program = ts.createProgram(files, {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    experimentalDecorators: true,
    baseUrl: posix(resolve(repoRoot)),
    paths: PATHS,
  });
  const checker = program.getTypeChecker();
  // The first entry point is the package's root one, beside all of its sources.
  const sourceDir = posix(resolve(repoRoot, dirname(pack.entries[0]?.file ?? "")));
  const isOwn = (node: ts.Node): boolean => node.getSourceFile().fileName.startsWith(`${sourceDir}/`);
  const unalias = (symbol: ts.Symbol): ts.Symbol =>
    symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;

  const found = new Map<ts.Node, ApiEntry>();
  const add = (
    path: string,
    kind: ApiEntry["kind"],
    symbol: ts.Symbol,
    declaration: ts.Declaration,
    optionalSetting = false
  ): void => {
    if (found.has(declaration)) return;
    const source = declaration.getSourceFile();
    const { line } = source.getLineAndCharacterOfPosition(declaration.getStart());
    found.set(declaration, {
      package: name,
      name: path,
      kind,
      location: `${posix(source.fileName).slice(posix(resolve(repoRoot)).length + 1)}:${line + 1}`,
      optionalSetting,
      description: ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim(),
      tags: symbol
        .getJsDocTags(checker)
        .map((tag) => ({ name: tag.name, text: ts.displayPartsToString(tag.text).trim() })),
    });
  };

  const walked = new Set<ts.Symbol>();
  const members = (owner: string, type: ts.Type, at: ts.Node): void => {
    for (const property of checker.getPropertiesOfType(type)) {
      const declaration = property.declarations?.find(isOwn);
      if (!declaration || property.name.startsWith("__") || property.name.startsWith("#")) continue;
      const flags = ts.getCombinedModifierFlags(declaration);
      if (flags & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) continue;
      // Named by the type that declares it, so an inherited member is reported once, where its comment goes.
      const parent = declaration.parent;
      const declared =
        (ts.isInterfaceDeclaration(parent) || ts.isClassDeclaration(parent)) && parent.name ? parent.name.text : owner;
      const called = checker.getTypeOfSymbolAtLocation(property, at).getNonNullableType().getCallSignatures().length > 0;
      const optional = (property.flags & ts.SymbolFlags.Optional) !== 0;
      const kind = called && (pack.calledTypes.has(declared) || pack.calledTypes.has(owner)) ? "function" : "member";
      add(`${declared}.${property.name}`, kind, property, declaration, optional && OPTION_TYPE.test(declared));
    }
  };

  const visit = (exportedName: string, symbol: ts.Symbol): void => {
    const declaration = symbol.declarations?.find(isOwn);
    if (!declaration || walked.has(symbol)) return;
    walked.add(symbol);
    const isType = (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias)) !== 0;
    const isValue = (symbol.flags & ts.SymbolFlags.Value) !== 0;
    const valueType = isValue ? checker.getTypeOfSymbolAtLocation(symbol, declaration) : undefined;
    const callable =
      !!valueType && valueType.getCallSignatures().length > 0 && (symbol.flags & ts.SymbolFlags.Class) === 0;
    add(exportedName, callable ? "function" : "type", symbol, declaration);
    if (symbol.flags & (ts.SymbolFlags.Class | ts.SymbolFlags.Interface) || isType) {
      const declared = checker.getDeclaredTypeOfSymbol(symbol);
      if (!declared.isUnion()) members(exportedName, declared, declaration);
    }
    if (valueType) members(exportedName, valueType, declaration);
  };

  for (const file of files) {
    const source = program.getSourceFile(file);
    const moduleSymbol = source && checker.getSymbolAtLocation(source);
    if (!moduleSymbol) throw new Error(`api-surface: cannot read ${file}`);
    for (const exported of checker.getExportsOfModule(moduleSymbol)) visit(exported.name, unalias(exported));
  }
  return [...found.values()];
}

const SAYS_DEFAULT = /\b(?:defaults?|unset|required|omitted|without|otherwise|if (?:not|absent)|when (?:not|absent))\b/i;
const KNOWN_TAGS = new Set([
  "example",
  "see",
  "deprecated",
  "remarks",
  "defaultValue",
  "default",
  "param",
  "returns",
  "throws",
  "typeParam",
  "template",
  "internal",
]);

export function checkApi(entries: readonly ApiEntry[]): Problem[] {
  const problems: Problem[] = [];
  for (const entry of entries) {
    const add = (message: string): void => void problems.push({ path: `${entry.name} (${entry.location})`, message });
    if (entry.description === "") add("has no TSDoc description");
    for (const tag of entry.tags) {
      if (!KNOWN_TAGS.has(tag.name)) add(`has a stray @${tag.name}: put an @ that is not a tag in a code span`);
    }
    const has = (tag: string): boolean => entry.tags.some((found) => found.name === tag && found.text !== "");
    if (entry.kind === "function" && !has("example")) add("has no @example");
    if (entry.optionalSetting && !has("defaultValue") && !has("default") && !SAYS_DEFAULT.test(entry.description)) {
      add("does not say what it defaults to");
    }
  }
  return problems;
}

/** An example may be written inside a markdown fence, which keeps an editor from reading a decorator as a tag. */
const unfenced = (code: string): string => code.replace(/^\s*```\w*\s*$/gm, "").trim();

export function compileApiExamples(entries: readonly ApiEntry[], packs: Record<string, ApiPackage>, repoRoot: string): Problem[] {
  const preludes = new Map<string, string>();
  const examples: Example[] = [];
  for (const entry of entries) {
    // The deepest entry point that holds the declaration: `src/steps/` before `src/`.
    const point = [...(packs[entry.package]?.entries ?? [])]
      .sort((a, b) => b.file.length - a.file.length)
      .find((candidate) => entry.location.startsWith(candidate.file.replace(/index\.ts$/, "")));
    for (const tag of entry.tags) {
      if (tag.name !== "example" || tag.text === "") continue;
      const code = unfenced(tag.text);
      preludes.set(`${entry.name}\n${code}`, point?.prelude ?? "");
      examples.push({ name: `${entry.name} (${entry.location})`, code });
    }
  }
  return compileExamples(
    examples,
    repoRoot,
    PATHS,
    (example) => {
      if (/^import\s/m.test(example.code)) return [example.code];
      const name = example.name.slice(0, example.name.lastIndexOf(" ("));
      return [`${preludes.get(`${name}\n${example.code}`) ?? ""}\n${example.code}`];
    },
    // `createDecorators` of `@autometa/injection` returns legacy decorators.
    { experimentalDecorators: true }
  );
}

const PATHS: Record<string, string[]> = {
  "@autometa/*": ["packages/*/src/index.ts"],
  "@autometa/http/steps": ["packages/http/src/steps/index.ts"],
  "@autometa/http/runner": ["packages/http/src/runner/index.ts"],
  "@autometa/http/envelopes": ["packages/http/src/envelopes/index.ts"],
};

export const API_PACKAGES: Record<string, ApiPackage> = {
  assertions: {
    entries: [{ file: "packages/assertions/src/index.ts", prelude: `import { ensure, is } from "@autometa/assertions";` }],
    calledTypes: new Set([
      "ChainMethods",
      "EnsureChainInternal",
      "GenericAsyncMatchers",
      "EnsureRejectsInternal",
      "ResolvesChain",
      "EventuallyChain",
      "EnsureStatics",
      "SoftStatics",
      "is",
    ]),
  },
  http: {
    entries: [
      { file: "packages/http/src/index.ts", prelude: `import { HTTP } from "@autometa/http";\ndeclare const http: HTTP;` },
      { file: "packages/http/src/steps/index.ts", prelude: "" },
      { file: "packages/http/src/runner/index.ts", prelude: "" },
      { file: "packages/http/src/envelopes/index.ts", prelude: "" },
    ],
    calledTypes: new Set(["HTTP", "httpChecks", "httpMatchers"]),
  },
  events: {
    entries: [{ file: "packages/events/src/index.ts", prelude: "" }],
    calledTypes: new Set(["EventEmitter", "EventDispatcher", "EventBus"]),
  },
  injection: {
    entries: [{ file: "packages/injection/src/index.ts", prelude: "" }],
    calledTypes: new Set(["Container"]),
  },
};
