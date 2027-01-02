/**
 * Keeps the documentation of `defineConfig` complete (D-184).
 *
 * Every key a user can write in the object passed to `defineConfig` has to say, where an editor shows it, what it does,
 * what it defaults to, one short example, and where the reference page explains it. The keys are not listed here: they
 * are read from the exported type, `ConfigDefinitionInput`, by the TypeScript compiler, so a key added to the schema
 * is checked the day it is added. What an editor hovers is what is checked: the compiler resolves each key the way a
 * language server does, through `z.input`, optional wrappers, unions, arrays and records, so a comment written on the
 * zod shape that never reaches the exported type counts as missing.
 *
 * Per key the check wants:
 *
 * - a description, which says what the key defaults to (the words `default`, `unset` or `required`);
 * - an `@example`;
 * - an `@see` to the configuration reference page, at a heading that exists, whose section writes the key's path as
 *   inline code (`test.timeout`), so the page and the comment cannot drift apart unnoticed.
 *
 * And the other way round: a row of the reference page that names a key the type no longer has is stale.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import ts from "typescript";

/** Where the configuration reference page is served: what an `@see` points at. */
export const CONFIG_PAGE_ADDRESS = "https://bendat.github.io/autometa/docs/reference/technical/configuration";

/** The placeholder that stands for a free name in a path: a profile, a group, a spec, a requirement set. */
export const NAME_SEGMENT = "<name>";

/** One key of the config, as the exported type presents it. */
export interface ConfigKey {
  /** The key written the way the reference page writes it: `test.timeout`, `modules.groups.<name>.title`. */
  readonly path: string;
  /** Where it can be written: `default`, and `environments` for a key a profile may set too. */
  readonly branches: readonly Branch[];
  /** The comment of each branch (the two usually share one declaration). */
  readonly docs: readonly KeyDocs[];
  /** The string members of the key's type, when it is a union of names (`"skip" | "fail"`). */
  readonly members: readonly string[];
}

export type Branch = "default" | "environments";

export interface KeyDocs {
  readonly branch: Branch;
  readonly description: string;
  readonly tags: readonly { readonly name: string; readonly text: string }[];
}

export interface Problem {
  readonly path: string;
  readonly message: string;
}

export interface ConfigKeys {
  /** The keys that need documentation. */
  readonly keys: readonly ConfigKey[];
  /** Paths that exist but hang off a free name (`roots.<name>`), so a page may mention them without a comment. */
  readonly open: ReadonlySet<string>;
}

export interface ReadKeysOptions {
  /** The file that declares the type, or re-exports it. */
  readonly entryFile: string;
  /** The type that `defineConfig` takes. */
  readonly rootType: string;
  /** A tsconfig whose compiler options (strictness, module resolution) the program uses. */
  readonly tsconfig?: string;
}

/** Reads every key reachable from `rootType`, with the documentation the compiler reports for it. */
export function readConfigKeys(options: ReadKeysOptions): ConfigKeys {
  const compilerOptions = loadCompilerOptions(options.tsconfig);
  const program = ts.createProgram([options.entryFile], compilerOptions);
  const checker = program.getTypeChecker();
  const entry = program.getSourceFile(options.entryFile);
  if (!entry) throw new Error(`config-docs: cannot read ${options.entryFile}`);

  const exported = checker.getSymbolAtLocation(entry)?.exports?.get(options.rootType as ts.__String);
  const rootSymbol = exported
    ? exported.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(exported)
      : exported
    : undefined;
  if (!rootSymbol) throw new Error(`config-docs: ${options.entryFile} does not export ${options.rootType}`);
  const root = checker.getDeclaredTypeOfSymbol(rootSymbol);

  const found = new Map<string, { branches: Set<Branch>; docs: KeyDocs[]; members: Set<string> }>();
  const open = new Set<string>();

  const record = (symbol: ts.Symbol, path: string, branch: Branch): void => {
    const entryForPath = found.get(path) ?? { branches: new Set<Branch>(), docs: [], members: new Set<string>() };
    found.set(path, entryForPath);
    const type = checker.getTypeOfSymbolAtLocation(symbol, entry);
    const literals = (type.isUnion() ? type.types : [type]).filter((part) => part.isStringLiteral());
    if (literals.length > 1) {
      for (const part of literals) entryForPath.members.add((part as ts.StringLiteralType).value);
    }
    entryForPath.branches.add(branch);
    entryForPath.docs.push({
      branch,
      description: ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim(),
      tags: symbol.getJsDocTags(checker).map((tag) => ({
        name: tag.name,
        text: ts.displayPartsToString(tag.text).trim(),
      })),
    });
  };

  const walk = (type: ts.Type, path: string, branch: Branch, outer: readonly ts.Type[]): void => {
    // A type that holds itself (a requirement of requirements, a module of submodules) is walked once.
    if (outer.includes(type)) return;
    const stack = [...outer, type];
    for (const part of type.isUnion() ? type.types : [type]) {
      if (checker.isArrayType(part)) {
        const [element] = checker.getTypeArguments(part as ts.TypeReference);
        if (element) walk(element, `${path}[]`, branch, stack);
        continue;
      }
      if (checker.isTupleType(part)) continue;
      if (part.getCallSignatures().length > 0) continue;
      if (!(part.flags & ts.TypeFlags.Object) && !part.isIntersection()) continue;
      if (outer.includes(part)) continue;
      const below = [...stack, part];

      for (const property of checker.getPropertiesOfType(part)) {
        const child = path === "" ? property.name : `${path}.${property.name}`;
        record(property, child, branch);
        walk(checker.getTypeOfSymbolAtLocation(property, entry), child, branch, below);
      }
      for (const info of checker.getIndexInfosOfType(part)) {
        const child = `${path}.${NAME_SEGMENT}`;
        open.add(child);
        walk(info.type, child, branch, below);
      }
    }
  };

  for (const property of checker.getPropertiesOfType(root)) {
    const type = checker.getTypeOfSymbolAtLocation(property, entry);
    if (property.name === "default") {
      record(property, "default", "default");
      walk(type, "", "default", [root]);
    } else if (property.name === "environments") {
      record(property, "environments", "default");
      // A profile is a map of name to a partial of the default: its keys are the default's, written under a name.
      for (const info of checker.getIndexInfosOfType(nonNullable(type, checker))) {
        walk(info.type, "", "environments", [root]);
      }
    } else {
      record(property, property.name, "default");
      walk(type, property.name, "default", [root]);
    }
  }

  return {
    keys: [...found].map(([path, entryForPath]) => ({
      path,
      branches: [...entryForPath.branches],
      docs: entryForPath.docs,
      members: [...entryForPath.members],
    })),
    open,
  };
}

function nonNullable(type: ts.Type, checker: ts.TypeChecker): ts.Type {
  return checker.getNonNullableType(type);
}

function loadCompilerOptions(tsconfig: string | undefined): ts.CompilerOptions {
  const base: ts.CompilerOptions = { noEmit: true, skipLibCheck: true };
  if (!tsconfig) return { ...base, strict: true, target: ts.ScriptTarget.ES2022, moduleResolution: ts.ModuleResolutionKind.Node10 };
  const read = ts.readConfigFile(tsconfig, ts.sys.readFile);
  if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, "\n"));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(tsconfig));
  return { ...parsed.options, ...base };
}

/** The sections of a markdown page: each heading's anchor, and the text under it down to the next heading of its level or above. */
export interface PageSection {
  readonly anchor: string;
  readonly level: number;
  /** Every inline code span in the section (fenced blocks left out), plus the heading's own text. */
  readonly mentions: ReadonlySet<string>;
}

export function readSections(markdown: string): PageSection[] {
  const lines = markdown.split(/\r?\n/);
  const headings: { index: number; level: number; text: string; anchor: string }[] = [];
  const seen = new Map<string, number>();
  let inFence = false;
  const body: string[][] = [];
  lines.forEach((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      body.push([]);
      return;
    }
    body.push(inFence ? [] : [line]);
    const match = inFence ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (!match) return;
    const text = (match[2] ?? "").replace(/`/g, "");
    const slug = slugify(text);
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    headings.push({ index, level: (match[1] ?? "").length, text, anchor: count === 0 ? slug : `${slug}-${count}` });
  });

  return headings.map((heading, position) => {
    const next = headings.slice(position + 1).find((candidate) => candidate.level <= heading.level);
    const end = next ? next.index : lines.length;
    const text = body.slice(heading.index, end).flat().join("\n");
    const mentions = new Set<string>([heading.text.trim()]);
    // A free name may be spelt out (`<scenario>`, `<metric>`): it reads as the `<name>` a key's path has.
    for (const span of text.matchAll(/`([^`\n]+)`/g)) mentions.add(normalisePath((span[1] ?? "").trim()));
    return { anchor: heading.anchor, level: heading.level, mentions };
  });
}

/** The anchor Docusaurus gives a heading: lower case, punctuation dropped, spaces to hyphens. */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/** The first column of every table row on the page that starts with an inline code span: the paths the page names. */
export function readRowPaths(markdown: string): string[] {
  const paths: string[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^\|\s*`([^`]+)`\s*\|/.exec(line);
    if (match?.[1]) paths.push(match[1]);
  }
  return paths;
}

/** `roots.<anything>` and `openapi.specs.<spec>.source` are written as `roots.<name>` and `openapi.specs.<name>.source`. */
export function normalisePath(path: string): string {
  return path.replace(/<[^>]*>/g, NAME_SEGMENT);
}

function problemsOf(
  docs: KeyDocs,
  address: string,
  byAnchor: ReadonlyMap<string, PageSection>,
  path: string
): string[] {
  if (docs.description.length === 0) return ["has no TSDoc description"];
  const messages: string[] = [];
  if (!SAYS_DEFAULT.test(docs.description)) {
    messages.push('its description does not say what it defaults to (write "Default: ...", "Unset by default" or "Required")');
  }
  if (!docs.tags.some((tag) => tag.name === "example" && tag.text.length > 0)) {
    messages.push("has no @example");
  }
  for (const tag of docs.tags) {
    if (!KNOWN_TAGS.has(tag.name)) {
      messages.push(
        `has a stray @${tag.name} in its comment: TypeScript starts a tag at an @ after a space, so write each tag name as its own code span (\`@slow\` and not \`@wip\`), never a whole expression`
      );
    }
  }
  const see = docs.tags.filter((tag) => tag.name === "see").map((tag) => tag.text);
  const toPage = see.filter((text) => text.startsWith(address));
  if (see.length === 0) {
    messages.push("has no @see");
  } else if (toPage.length === 0) {
    messages.push(`has no @see to the configuration reference (${address}#...)`);
  }
  for (const target of toPage) {
    const anchor = target.slice(address.length).split(/\s/)[0]?.replace(/^#/, "") ?? "";
    const section = byAnchor.get(anchor);
    if (anchor === "" || !section) {
      messages.push(`its @see names "#${anchor}", which is not a heading of the reference page`);
    } else if (!section.mentions.has(path)) {
      messages.push(`its @see names "#${anchor}", but that section of the reference page never writes \`${path}\``);
    }
  }
  return messages;
}

/** The tags a key's comment may carry. Anything else is almost certainly an `@tag` of a tag expression in an example. */
const KNOWN_TAGS = new Set(["example", "see", "deprecated", "remarks"]);

const SAYS_DEFAULT = /\b(?:defaults?|unset|required)\b/i;

export interface CheckOptions {
  readonly keys: ConfigKeys;
  /** The markdown of the configuration reference page. */
  readonly page: string;
  /** Where the page is served, when it is not the site's own address (a test page). */
  readonly pageAddress?: string;
}

/** Everything that keeps the key's comment, and the page, from agreeing. Empty when they do. */
export function checkConfigDocs(options: CheckOptions): Problem[] {
  const address = options.pageAddress ?? CONFIG_PAGE_ADDRESS;
  const sections = readSections(options.page);
  const byAnchor = new Map(sections.map((section) => [section.anchor, section]));
  const problems: Problem[] = [];
  const add = (path: string, message: string): void => void problems.push({ path, message });

  for (const key of options.keys.keys) {
    const byBranch = new Map<Branch, string[]>();
    for (const docs of key.docs) {
      const found = byBranch.get(docs.branch) ?? [];
      byBranch.set(docs.branch, found);
      for (const message of problemsOf(docs, address, byAnchor, key.path)) {
        if (!found.includes(message)) found.push(message);
      }
    }
    const described = key.docs.map((docs) => docs.description).join("\n");
    for (const member of key.members) {
      if (described !== "" && !described.includes(`"${member}"`) && !described.includes(`\`${member}\``)) {
        add(key.path, `its description never names the member "${member}"`);
      }
    }
    const inDefault = byBranch.get("default") ?? [];
    for (const message of inDefault) add(key.path, message);
    for (const message of byBranch.get("environments") ?? []) {
      // The two branches mostly share one declaration, so a gap is reported once; only a gap of the profile's own is marked.
      if (!inDefault.includes(message)) add(key.path, `${message} (where a profile writes it)`);
    }
  }

  const topLevel = new Set<string>([...TOP_LEVEL, ...options.keys.keys.map((key) => key.path.split(/[.[]/)[0] ?? "")]);
  const known = new Set<string>([...options.keys.keys.map((key) => key.path), ...options.keys.open]);
  for (const row of readRowPaths(options.page)) {
    const path = normalisePath(row);
    const first = path.split(/[.[]/)[0] ?? "";
    if (!topLevel.has(first)) continue;
    if (!known.has(path)) add(path, "is a row of the reference page, but the config has no such key");
  }
  return problems;
}

/** The first segments of the keys of `default`: a table row that starts with one of them is a config key. */
const TOP_LEVEL = new Set(["runner", "test", "roots", "modules", "events", "builder", "logging", "reporting", "openapi", "env"]);

/** What of a zod schema the walk below reads: every schema carries a `_def` with its kind in `typeName`. */
interface SchemaNode {
  readonly _def: { readonly typeName?: string; readonly [field: string]: unknown };
}

const asNode = (value: unknown): SchemaNode => value as SchemaNode;

/**
 * Every key path of a zod schema, written the way `readConfigKeys` writes the paths of the types: `test.timeout`,
 * `modules.groups.<name>.modules[].name`. It looks through optional, default, nullable, effects, pipelines, lazies,
 * unions, intersections, arrays and records, and reads a `catchall` as `<name>`. A schema that holds itself (a lazy) is
 * walked once. Tuples are not entered, as in the type walk.
 */
export function readSchemaKeyPaths(schema: unknown): Set<string> {
  const found = new Set<string>();

  const walk = (value: unknown, path: string, outer: readonly unknown[]): void => {
    if (outer.includes(value)) return;
    const stack = [...outer, value];
    const node = asNode(value);
    const def = node._def;
    const inner = (field: string): unknown => def[field];
    switch (def.typeName) {
      case "ZodObject": {
        const shape = (def.shape as () => Record<string, unknown>)();
        for (const [name, child] of Object.entries(shape)) {
          const childPath = path === "" ? name : `${path}.${name}`;
          found.add(childPath);
          walk(child, childPath, stack);
        }
        const catchall = inner("catchall");
        if (catchall !== undefined && asNode(catchall)._def.typeName !== "ZodNever") {
          walk(catchall, `${path}.${NAME_SEGMENT}`, stack);
        }
        return;
      }
      case "ZodOptional":
      case "ZodNullable":
      case "ZodDefault":
      case "ZodCatch":
      case "ZodReadonly":
        return walk(inner("innerType"), path, stack);
      case "ZodBranded":
        return walk(inner("type"), path, stack);
      case "ZodEffects":
        return walk(inner("schema"), path, stack);
      case "ZodPipeline":
        return walk(inner("in"), path, stack);
      case "ZodLazy":
        return walk((def.getter as () => unknown)(), path, stack);
      case "ZodUnion":
      case "ZodDiscriminatedUnion": {
        const options = inner("options");
        const list = options instanceof Map ? [...options.values()] : (options as unknown[]);
        for (const option of list) walk(option, path, stack);
        return;
      }
      case "ZodIntersection":
        walk(inner("left"), path, stack);
        return walk(inner("right"), path, stack);
      case "ZodArray":
        return walk(inner("type"), `${path}[]`, stack);
      case "ZodRecord":
        return walk(inner("valueType"), `${path}.${NAME_SEGMENT}`, stack);
      default:
        return;
    }
  };

  walk(schema, "", []);
  return found;
}

/** The paths that are the definition's own, not keys of a config block: `defineConfig` takes them beside `default`. */
const DEFINITION_KEYS = new Set(["default", "environments", "environment"]);

export interface SchemaKeysOptions {
  readonly keys: ConfigKeys;
  /** The schema of the `default` block (`ExecutorConfigSchema`). */
  readonly executor: unknown;
  /** The schema of an environment's block (`PartialExecutorConfigSchema`). */
  readonly partial: unknown;
}

/**
 * The keys of the schemas against the keys of the written-out input types, both ways, at every depth. A value-type
 * match (`z.input` against the interface) cannot see an optional key that only one side has, because each side accepts
 * the other's values. A key only the schema has is one a user can write with no comment; a key only the types have is a
 * comment for a key that does nothing.
 */
export function checkSchemaKeys(options: SchemaKeysOptions): Problem[] {
  const problems: Problem[] = [];
  const branches: readonly { branch: Branch; schema: unknown; suffix: string }[] = [
    { branch: "default", schema: options.executor, suffix: "" },
    { branch: "environments", schema: options.partial, suffix: " (where a profile writes it)" },
  ];
  for (const { branch, schema, suffix } of branches) {
    const inSchema = readSchemaKeyPaths(schema);
    const inTypes = new Set(
      options.keys.keys
        .filter((key) => key.branches.includes(branch) && !DEFINITION_KEYS.has(key.path))
        .map((key) => key.path)
    );
    for (const path of inSchema) {
      if (!inTypes.has(path)) {
        problems.push({ path, message: `is a key of the schema, but the documented input types have no such key${suffix}` });
      }
    }
    for (const path of inTypes) {
      if (!inSchema.has(path)) {
        problems.push({ path, message: `is a key of the documented input types, but the schema has no such key${suffix}` });
      }
    }
  }
  return problems;
}

/** The reference page and the types, as they sit in this repository. */
export function repoConfigDocs(repoRoot: string): { keys: ConfigKeys; page: string } {
  const config = resolve(repoRoot, "packages/config");
  return {
    keys: readConfigKeys({
      entryFile: resolve(config, "src/types.ts"),
      rootType: "ConfigDefinitionInput",
      tsconfig: resolve(config, "tsconfig.dev.json"),
    }),
    page: readFileSync(resolve(repoRoot, "documentation/website/docs/reference/technical/configuration.md"), "utf8"),
  };
}
