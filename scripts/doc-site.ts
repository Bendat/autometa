/**
 * Checks over every page of the docs site, whatever its section:
 *
 * - no tracker ids (`D-12`, `Q-3`) or "Slice 1", and no closing code fence with text on it;
 * - every name a TypeScript or JavaScript block imports from an `@autometa/*` package is exported by the subpath named;
 * - every `autometa` and `autometa-report` command names a command and flags that exist;
 * - no block that declares a suite or a client reads `process.env` as it loads.
 *
 * Pure but for the reading of the packages: each check takes a page's text, so `doc-site.spec.ts` tests them on fixtures.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import ts from "typescript";

import { parseCommandLine } from "../packages/report/src/command-line";

export interface Found {
  readonly line: number;
  readonly message: string;
}

interface Line {
  readonly line: number;
  readonly text: string;
  /** `undefined` outside a fenced block. */
  readonly fence: { readonly language: string; readonly info: string; readonly start: number } | undefined;
}

const FENCE = /^\s*(`{3,}|~{3,})\s*(.*)$/u;

/** The lines of a page, each with the block it is in (fence lines left out), and the closing fences with text on them. */
function scan(page: string): { lines: Line[]; glued: Found[] } {
  const lines: Line[] = [];
  const glued: Found[] = [];
  let open: { marker: string; language: string; info: string; start: number } | undefined;
  page.split(/\r?\n/u).forEach((text, index) => {
    const line = index + 1;
    const fence = FENCE.exec(text);
    if (fence) {
      const [, marker = "", info = ""] = fence;
      if (!open) {
        open = { marker, info, language: (info.split(/\s+/u)[0] ?? "").toLowerCase(), start: line };
        return;
      }
      if (marker[0] === open.marker[0] && marker.length >= open.marker.length) {
        if (info.trim() !== "") glued.push({ line, message: `the closing fence has text on it: "${text.trim().slice(0, 40)}"` });
        open = undefined;
        return;
      }
    }
    lines.push({ line, text, fence: open });
  });
  if (open) glued.push({ line: open.start, message: "this code fence is never closed" });
  return { lines, glued };
}

/** Tracker ids, slice numbers and broken fences, anywhere on a page. */
export function processProblems(page: string): Found[] {
  const found: Found[] = [...scan(page).glued];
  page.split(/\r?\n/u).forEach((text, index) => {
    for (const match of text.matchAll(/\b[DQ]-\d+\b|\b[Ss]lices? \d+\b|\bof the slices\b|\(design \d+(?:\.\d+)*\)/gu)) {
      found.push({ line: index + 1, message: `internal wording: "${match[0]}"` });
    }
  });
  return found;
}

// Imports ---------------------------------------------------------------------------------------------------------------

/** Every subpath of every package, as a specifier, with the source file its declarations are built from. */
export function packageEntries(repoRoot: string): Map<string, string> {
  const entries = new Map<string, string>();
  const packages = join(repoRoot, "packages");
  for (const folder of readdirSync(packages)) {
    const manifest = join(packages, folder, "package.json");
    if (!existsSync(manifest)) continue;
    const json = JSON.parse(readFileSync(manifest, "utf8")) as {
      name: string;
      types?: string;
      exports?: Record<string, unknown>;
    };
    const exported = json.exports ?? { ".": json.types };
    const subpaths = Object.keys(exported).every((key) => key.startsWith(".")) ? exported : { ".": exported };
    for (const [subpath, target] of Object.entries(subpaths)) {
      const built = /"(?:\.\/)?dist\/([^"]+?)(?:\.d)?\.[cm]?[jt]s"/u.exec(JSON.stringify(target))?.[1];
      if (built === undefined) continue;
      const source = [`${built}.ts`, `${built}.tsx`, `${built}/index.ts`]
        .map((file) => join(packages, folder, "src", file))
        .find((file) => existsSync(file));
      if (source !== undefined) entries.set(json.name + subpath.slice(1), resolve(source).split(sep).join("/"));
    }
  }
  return entries;
}

/** The names each entry exports, types included, as the TypeScript compiler reads them. */
export function exportedNames(repoRoot: string): Map<string, ReadonlySet<string>> {
  const entries = packageEntries(repoRoot);
  const program = ts.createProgram([...entries.values()], {
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    experimentalDecorators: true,
    baseUrl: resolve(repoRoot),
    paths: Object.fromEntries([...entries].map(([specifier, file]) => [specifier, [file]])),
  });
  const checker = program.getTypeChecker();
  const names = new Map<string, ReadonlySet<string>>();
  for (const [specifier, file] of entries) {
    const source = program.getSourceFile(file);
    const symbol = source && checker.getSymbolAtLocation(source);
    names.set(specifier, new Set(symbol ? checker.getExportsOfModule(symbol).map((found) => found.name) : []));
  }
  return names;
}

const CODE = new Set(["", "ts", "tsx", "typescript", "js", "jsx", "javascript", "mjs", "cjs", "mts", "cts"]);

/** A block that shows the old line's code says so in its title. */
const isOldCode = (info: string): boolean => /title="v0\b/u.test(info);

/** The TypeScript and JavaScript blocks of a page, each with the page line it starts on. */
function codeBlocks(page: string): { source: ts.SourceFile; first: number }[] {
  const blocks = new Map<number, { code: string[]; first: number }>();
  for (const { line, text, fence } of scan(page).lines) {
    if (!fence || !CODE.has(fence.language) || isOldCode(fence.info)) continue;
    const block = blocks.get(fence.start) ?? { code: [], first: line };
    block.code.push(text);
    blocks.set(fence.start, block);
  }
  return [...blocks.values()].map(({ code, first }) => ({
    source: ts.createSourceFile("block.tsx", code.join("\n"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX),
    first,
  }));
}

/** Whether a node runs while its file loads: outside every function, or in the `fixtures` that `defineSuite` calls. */
const runsOnLoad = (node: ts.Node): boolean => {
  for (let at = node.parent; at !== undefined; at = at.parent) {
    if (!ts.isFunctionLike(at)) continue;
    const name = ts.isMethodDeclaration(at) ? at.name : ts.isPropertyAssignment(at.parent) ? at.parent.name : undefined;
    if (name?.getText() !== "fixtures") return false;
  }
  return true;
};

/**
 * `process.env` read as the file loads, in a block that declares a suite or a client: AM1102, a warning on a run and a
 * failure under `verify --strict`.
 */
export function envProblems(page: string): Found[] {
  const found: Found[] = [];
  for (const { source, first } of codeBlocks(page)) {
    if (!/\b(?:defineSuite|httpClient|HTTP\.create)\b/u.test(source.text)) continue;
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAccessExpression(node) && node.getText() === "process.env" && runsOnLoad(node)) {
        const line = first + source.getLineAndCharacterOfPosition(node.getStart()).line;
        found.push({ line, message: "process.env is read as the file loads (AM1102): declare it with defineEnv" });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** The imports of a page's code blocks that the named package or subpath does not export. */
export function importProblems(page: string, exported: ReadonlyMap<string, ReadonlySet<string>>): Found[] {
  const found: Found[] = [];
  for (const { source, first } of codeBlocks(page)) {
    const visit = (node: ts.Node): void => {
      let specifier: ts.Expression | undefined;
      let named: readonly (ts.ImportSpecifier | ts.ExportSpecifier)[] = [];
      let defaulted = false;
      if (ts.isImportDeclaration(node)) {
        specifier = node.moduleSpecifier;
        defaulted = node.importClause?.name !== undefined;
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) named = bindings.elements;
      } else if (ts.isExportDeclaration(node)) {
        specifier = node.moduleSpecifier;
        if (node.exportClause && ts.isNamedExports(node.exportClause)) named = node.exportClause.elements;
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        specifier = node.arguments[0];
      }
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith("@autometa/")) {
        const line = first + source.getLineAndCharacterOfPosition(node.getStart()).line;
        const names = exported.get(specifier.text);
        if (!names) {
          found.push({ line, message: `"${specifier.text}" is not a package subpath` });
        } else {
          if (defaulted && !names.has("default")) found.push({ line, message: `"${specifier.text}" has no default export` });
          for (const element of named) {
            const name = (element.propertyName ?? element.name).text;
            if (!names.has(name)) found.push({ line, message: `"${specifier.text}" does not export ${name}` });
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

// Commands --------------------------------------------------------------------------------------------------------------

const SHELL = new Set(["", "bash", "sh", "shell", "zsh", "console", "powershell", "ps1", "cmd"]);
const YAML = new Set(["yaml", "yml"]);

/** Words of a command line; a quoted string is one word. */
const words = (command: string): string[] => command.match(/(?:"[^"]*"|'[^']*'|\$\{\{[^}]*\}\}|[^\s"']+)+/gu) ?? [];

/** The `autometa` and `autometa-report` calls on a shell line, as their name and the words after it. */
export function commandsOn(line: string): { name: string; args: string[] }[] {
  const calls: { name: string; args: string[] }[] = [];
  for (const part of line.replace(/(^|\s)#.*$/u, "").split(/&&|\|\||;|\s\|\s|\$\(|`/u)) {
    const match =
      /^\s*(?:\$\s+|>\s+)?(?:-\s+)?(?:run:\s*)?(?:[A-Z_][A-Z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s"']\S*)?\s+)*(?:(?:corepack\s+)?(?:pnpm|yarn)(?:\s+--filter\s+\S+)?(?:\s+exec)?\s+)?(autometa|autometa-report)(?=\s|$)(.*)$/u.exec(
        part
      );
    if (!match?.[1]) continue;
    const args = words((match[2] ?? "").replace(/\s\d?>.*$/u, "").replace(/\)\s*$/u, ""))
      // A synopsis writes what is optional in brackets.
      .map((word) => word.replace(/^\[(?=-)/u, "").replace(/(?<=^-[^[]*)\]$/u, ""));
    calls.push({ name: match[1], args });
  }
  return calls;
}

/** What the check reads of a Commander command; the root of the repository does not depend on Commander itself. */
export interface Command {
  name(): string;
  aliases(): string[];
  readonly commands: readonly Command[];
  readonly registeredArguments: readonly unknown[];
  readonly options: readonly {
    readonly long?: string;
    readonly short?: string;
    readonly required: boolean;
    readonly optional: boolean;
    readonly variadic: boolean;
  }[];
}

const optionOf = (command: Command, flag: string): Command["options"][number] | undefined =>
  command.options.find((option) => option.long === flag || option.short === flag);

const isPlaceholder = (word: string): boolean => /^(?:[<[]|\$|…|\.\.\.)/u.test(word);

function autometaProblem(program: Command, args: readonly string[]): string | undefined {
  let command = program;
  const path = ["autometa"];
  for (let at = 0; at < args.length; at += 1) {
    const word = args[at] ?? "";
    if (word === "--") return undefined;
    if (word.startsWith("-")) {
      const [flag = "", value] = word.split("=", 2);
      if (flag === "--help" || flag === "-h" || (command === program && (flag === "--version" || flag === "-V"))) continue;
      // `autometa --version --verbose` is read before the parser (`runCli`), so the program declares no `--verbose`.
      if (command === program && flag === "--verbose" && args.some((arg) => arg === "--version" || arg === "-V")) continue;
      const option = optionOf(command, flag);
      if (!option) return `${path.join(" ")} has no option ${flag}`;
      if (value === undefined && option.required) at += 1;
      else if (value === undefined && option.optional && args[at + 1]?.startsWith("-") === false) at += 1;
      if (option.variadic) while (args[at + 1] !== undefined && !args[at + 1]?.startsWith("-")) at += 1;
      continue;
    }
    if (command.commands.length > 0) {
      if (isPlaceholder(word)) return undefined;
      const next = command.commands.find((child) => child.name() === word || child.aliases().includes(word));
      if (!next) return `${path.join(" ")} has no command "${word}"`;
      command = next;
      path.push(word);
      continue;
    }
    if (command.registeredArguments.length === 0 && !isPlaceholder(word)) return `${path.join(" ")} takes no argument "${word}"`;
  }
  return undefined;
}

function reportProblem(args: readonly string[]): string | undefined {
  try {
    // A placeholder stands for a value, such as the file in `--history <file>`.
    const line = parseCommandLine(args.map((word) => (isPlaceholder(word) ? "run.ndjson" : word)));
    const stray = line.messages.find((word) => !/\.ndjson["']?$|[*$<]/u.test(word));
    return stray === undefined ? undefined : `autometa-report reads "${stray}" as a run file; it has no subcommands`;
  } catch (error) {
    return `autometa-report: ${error instanceof Error ? error.message.split(". ")[0] : String(error)}`;
  }
}

/** The commands of a page's shell and YAML blocks, and of its inline code, that do not exist. */
export function commandProblems(page: string, program: Command): Found[] {
  const found: Found[] = [];
  const check = (line: number, text: string): void => {
    for (const { name, args } of commandsOn(text)) {
      const problem = name === "autometa" ? autometaProblem(program, args) : reportProblem(args);
      if (problem !== undefined) found.push({ line, message: problem });
    }
  };
  let joined = "";
  let from = 0;
  for (const { line, text, fence } of scan(page).lines) {
    if (!fence) {
      for (const span of text.matchAll(/`([^`]+)`/gu)) check(line, span[1] ?? "");
      continue;
    }
    if (isOldCode(fence.info) || !(SHELL.has(fence.language) || YAML.has(fence.language))) continue;
    if (joined === "") from = line;
    if (/\\\s*$/u.test(text)) {
      joined += `${text.replace(/\\\s*$/u, "")} `;
      continue;
    }
    check(from, joined + text);
    joined = "";
  }
  return found;
}
