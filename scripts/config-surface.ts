/**
 * The rest of what a user touches through `defineConfig`, beyond the keys `config-docs.ts` reads: the function, the types
 * its signature names, what it returns and what is handed to the functions a config writes. Each is found by walking the
 * signature with the TypeScript compiler, so a new export or member is checked the day it is added.
 *
 * - Every one needs a description.
 * - A function or method, and a member of an `OPTION_TYPES` type, also needs an `@example` and an `@see`; an option
 *   says what it defaults to.
 * - Every `@example`, of these and of the config keys, has to compile.
 */
import { dirname, join, resolve, sep } from "node:path";

import ts from "typescript";

import type { ConfigKeys, Problem } from "./config-docs";

export interface SurfaceEntry {
  /** `defineConfig`, `Config`, `Config.resolve`, `BuildHookContext.outDir`. */
  readonly name: string;
  readonly kind: "function" | "option" | "type" | "member";
  readonly description: string;
  readonly tags: readonly { readonly name: string; readonly text: string }[];
}

export interface SurfaceOptions {
  /** The file that exports the root function. */
  readonly entryFile: string;
  readonly root: string;
  /** Types whose members a user writes: each needs a default, an example and a link. */
  readonly optionTypes?: ReadonlySet<string>;
  /** Members declared in these files are inferred from a schema, so the walk stops at the type that names them. */
  readonly inferredFrom?: (file: string) => boolean;
  readonly compilerOptions?: ts.CompilerOptions;
}

/** Walks what `root` takes and returns. Only declarations beside the entry file are the package's to document. */
export function readSurface(options: SurfaceOptions): SurfaceEntry[] {
  const program = ts.createProgram([options.entryFile], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    ...options.compilerOptions,
  });
  const checker = program.getTypeChecker();
  const entry = program.getSourceFile(options.entryFile);
  const moduleSymbol = entry && checker.getSymbolAtLocation(entry);
  if (!entry || !moduleSymbol) throw new Error(`config-surface: cannot read ${options.entryFile}`);
  const sourceDir = dirname(entry.fileName) + "/";

  const unalias = (symbol: ts.Symbol): ts.Symbol =>
    symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  const exported = checker.getExportsOfModule(moduleSymbol).find((symbol) => symbol.name === options.root);
  if (!exported) throw new Error(`config-surface: ${options.entryFile} does not export ${options.root}`);

  const isOwn = (node: ts.Node): boolean => {
    const file = node.getSourceFile().fileName;
    return file.startsWith(sourceDir) && !options.inferredFrom?.(file);
  };

  const entries = new Map<string, SurfaceEntry>();
  const add = (name: string, kind: SurfaceEntry["kind"], symbol: ts.Symbol): void => {
    entries.set(name, {
      name,
      kind,
      description: ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim(),
      tags: symbol.getJsDocTags(checker).map((tag) => ({ name: tag.name, text: ts.displayPartsToString(tag.text).trim() })),
    });
  };

  const seenTypes = new Set<ts.Type>();
  const seenNames = new Set<ts.Symbol>();

  /** Follows a type as it is written, so an alias of a primitive union (`TimeUnit`) is still found by its name. */
  const visitNode = (node: ts.Node): void => {
    if (ts.isTypeReferenceNode(node) || ts.isExpressionWithTypeArguments(node)) {
      const target = ts.isTypeReferenceNode(node) ? node.typeName : node.expression;
      const symbol = checker.getSymbolAtLocation(target);
      if (symbol) visitNamed(unalias(symbol));
    }
    ts.forEachChild(node, visitNode);
  };

  const visitNamed = (symbol: ts.Symbol): void => {
    if (seenNames.has(symbol) || symbol.flags & ts.SymbolFlags.TypeParameter) return;
    const declarations = (symbol.declarations ?? []).filter(isOwn);
    if (declarations.length === 0) return;
    seenNames.add(symbol);
    add(symbol.name, "type", symbol);
    for (const declaration of declarations) {
      if (ts.isTypeAliasDeclaration(declaration)) visitNode(declaration.type);
      if (ts.isInterfaceDeclaration(declaration)) declaration.heritageClauses?.forEach(visitNode);
    }
    if (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class)) {
      visitMembers(symbol, checker.getDeclaredTypeOfSymbol(symbol));
    } else {
      visitType(checker.getDeclaredTypeOfSymbol(symbol));
    }
  };

  const visitMembers = (owner: ts.Symbol, type: ts.Type): void => {
    for (const property of checker.getPropertiesOfType(type)) {
      const declaration = property.declarations?.find(isOwn);
      if (!declaration) continue;
      // A `private` or `#` member is not part of the surface.
      if (ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Private) continue;
      // A member an interface inherits is named, and documented, on the interface that declares it.
      const parent = declaration.parent;
      if (ts.isInterfaceDeclaration(parent) && parent.name.text !== owner.name) continue;
      const method = ts.isMethodDeclaration(declaration) || ts.isMethodSignature(declaration);
      const option = options.optionTypes?.has(owner.name) ?? false;
      add(`${owner.name}.${property.name}`, method ? "function" : option ? "option" : "member", property);
      if (method) {
        visitSignatures(checker.getTypeOfSymbolAtLocation(property, entry));
      } else if ("type" in declaration && declaration.type) {
        visitNode(declaration.type as ts.Node);
        visitType(checker.getTypeOfSymbolAtLocation(property, entry));
      }
    }
  };

  const visitSignatures = (type: ts.Type): void => {
    for (const signature of type.getCallSignatures()) {
      const declaration = signature.declaration;
      if (declaration && ts.isFunctionLike(declaration)) {
        for (const parameter of declaration.parameters) if (parameter.type) visitNode(parameter.type);
        if (declaration.type) visitNode(declaration.type);
      }
      for (const parameter of signature.parameters) visitType(checker.getTypeOfSymbolAtLocation(parameter, entry));
      visitType(signature.getReturnType());
    }
  };

  const visitType = (type: ts.Type): void => {
    if (seenTypes.has(type)) return;
    seenTypes.add(type);
    const named = type.aliasSymbol ?? type.getSymbol();
    if (named && named.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.Class | ts.SymbolFlags.TypeAlias)) {
      visitNamed(named);
    }
    if (type.isUnion() || type.isIntersection()) type.types.forEach(visitType);
    checker.getTypeArguments(type as ts.TypeReference).forEach(visitType);
    visitSignatures(type);
  };

  const rootSymbol = unalias(exported);
  add(rootSymbol.name, "function", rootSymbol);
  visitSignatures(checker.getTypeOfSymbolAtLocation(rootSymbol, entry));

  return [...entries.values()];
}

const SAYS_DEFAULT = /\b(?:defaults?|unset|required)\b/i;

export function checkSurface(entries: readonly SurfaceEntry[]): Problem[] {
  const problems: Problem[] = [];
  for (const entry of entries) {
    const add = (message: string): void => void problems.push({ path: entry.name, message });
    if (entry.description === "") {
      add("has no TSDoc description");
      continue;
    }
    if (entry.kind !== "function" && entry.kind !== "option") continue;
    const has = (tag: string): boolean => entry.tags.some((found) => found.name === tag && found.text !== "");
    if (entry.kind === "option" && !SAYS_DEFAULT.test(entry.description)) add("its description does not say what it defaults to");
    if (!has("example")) add("has no @example");
    if (!has("see")) add("has no @see");
  }
  return problems;
}

export interface Example {
  /** What the example documents. */
  readonly name: string;
  readonly code: string;
}

/** Every `@example` of the surface and of the config keys, each text once. */
export function collectExamples(surface: readonly SurfaceEntry[], keys?: ConfigKeys): Example[] {
  const found = new Map<string, string>();
  const from = [
    ...surface.map((entry) => ({ name: entry.name, tags: entry.tags })),
    ...(keys?.keys ?? []).flatMap((key) => key.docs.map((docs) => ({ name: key.path, tags: docs.tags }))),
  ];
  for (const { name, tags } of from) {
    for (const tag of tags) {
      if (tag.name === "example" && tag.text !== "" && !found.has(tag.text)) found.set(tag.text, name);
    }
  }
  return [...found].map(([code, name]) => ({ name, code }));
}

/** Keys an example may start with that are written beside `default`, not inside it. */
const DEFINITION_KEYS = new Set(["default", "environments", "environment"]);
const SUITE_KEYS = new Set(["runner", "test", "roots", "modules", "events", "builder", "logging", "reporting", "tracing", "openapi", "env"]);

const PRELUDE = `import { defineConfig } from "@autometa/autometa/config";\n`;
const ROOTS = `roots: { features: ["features"], steps: ["src/suite.ts"] }`;

/**
 * The files an example stands for. A line holding only `// some/file.ts` starts a file of that name. A file is compiled as
 * written when it imports something; as part of a `defineConfig` call when it starts with a config key (`test: ...`, or
 * `modules: [...]` for the list of a group); and otherwise as statements with `config`, what `defineConfig` returns.
 */
export function exampleFiles(code: string): string[] {
  const files: string[][] = [[]];
  for (const line of code.split("\n")) {
    if (/^\/\/ \S+\.ts$/.test(line)) files.push([]);
    else files[files.length - 1]?.push(line);
  }
  return files
    .map((lines) => lines.join("\n").trim())
    .filter((text) => text !== "")
    .map((text) => {
      if (/^import\s/m.test(text)) return text;
      const key = /^([A-Za-z]+)\s*:/.exec(text)?.[1];
      const fragment = text.replace(/[,;]\s*$/, "");
      if (key !== undefined && DEFINITION_KEYS.has(key)) {
        const base = key === "default" ? "" : `default: { ${ROOTS} }, `;
        return `${PRELUDE}defineConfig({ ${base}${fragment} });`;
      }
      if (key === "modules" && /^modules\s*:\s*\[/.test(text)) {
        return `${PRELUDE}defineConfig({ default: { ${ROOTS}, modules: { groups: { orders: { root: "src/groups/orders", ${fragment} } } } } });`;
      }
      if (key !== undefined && SUITE_KEYS.has(key)) {
        const base = key === "roots" ? "" : `${ROOTS}, `;
        return `${PRELUDE}defineConfig({ default: { ${base}${fragment} } });`;
      }
      return `${PRELUDE}declare const config: ReturnType<typeof defineConfig>;\n${text}`;
    });
}

/** Type-checks every example in one program. `paths` says where the packages an example imports are. */
export function compileExamples(
  examples: readonly Example[],
  repoRoot: string,
  paths: Record<string, string[]>,
  filesOf: (example: Example) => string[] = (example) => exampleFiles(example.code),
  overrides: ts.CompilerOptions = {}
): Problem[] {
  const root = resolve(repoRoot).split(sep).join("/");
  const sources = new Map<string, { name: string; code: string }>();
  examples.forEach((example, index) => {
    filesOf(example).forEach((code, part) => {
      // Virtual, and beside the config package's sources so bare imports resolve as they do there.
      sources.set(join(root, `packages/config/__examples__/${index}-${part}.ts`).split(sep).join("/"), {
        name: example.name,
        code: `${code}\nexport {};\n`,
      });
    });
  });
  const compilerOptions: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    baseUrl: root,
    types: ["node"],
    typeRoots: [join(root, "node_modules/@types")],
    paths,
    ...overrides,
  };
  const host = ts.createCompilerHost(compilerOptions);
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (file) => sources.has(file) || fileExists(file);
  host.readFile = (file) => sources.get(file)?.code ?? readFile(file);
  host.getSourceFile = (file, version, ...rest) => {
    const source = sources.get(file);
    return source ? ts.createSourceFile(file, source.code, version, true) : getSourceFile(file, version, ...rest);
  };
  const program = ts.createProgram([...sources.keys()], compilerOptions, host);
  const problems: Problem[] = program.getOptionsDiagnostics().map((diagnostic) => ({
    path: "(compiler options)",
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
  }));
  for (const [file, source] of sources) {
    const sourceFile = program.getSourceFile(file);
    if (!sourceFile) throw new Error(`config-surface: ${file} was not compiled`);
    for (const diagnostic of [...program.getSyntacticDiagnostics(sourceFile), ...program.getSemanticDiagnostics(sourceFile)]) {
      problems.push({
        path: source.name,
        message: `its @example does not compile: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, " ")}`,
      });
    }
  }
  return problems;
}

/** `defineConfig` and what it reaches, and every example, as they sit in this repository. */
export function repoConfigSurface(repoRoot: string): { surface: SurfaceEntry[]; paths: Record<string, string[]> } {
  return {
    surface: readSurface({
      entryFile: resolve(repoRoot, "packages/config/src/index.ts").split(sep).join("/"),
      root: "defineConfig",
      optionTypes: new Set(["ResolveOptions"]),
      inferredFrom: (file) => file.endsWith("/schema.ts"),
    }),
    paths: {
      "@autometa/autometa/config": ["packages/autometa/src/config.ts"],
      "@autometa/config": ["packages/config/src/index.ts"],
      "@autometa/report": ["packages/report/src/index.ts"],
    },
  };
}
