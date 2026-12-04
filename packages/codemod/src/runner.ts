import path from "node:path";
import { Project, type SourceFile } from "ts-morph";
import { unifiedDiff } from "./diff";
import { rules as allRules } from "./rules";
import type {
  CodemodResult,
  FileResult,
  Leftover,
  Rule,
  RuleContext,
} from "./types";

export interface RunOptions {
  /** Globs of files to migrate, relative to `cwd`. Prefix with `!` to exclude. */
  globs: readonly string[];
  /** Working directory. Defaults to `process.cwd()`. */
  cwd?: string;
  /** Rules to run, in the registry order. Defaults to every rule. */
  rules?: readonly Rule[];
  /** Load compiler options from this tsconfig instead of using defaults. */
  tsConfigFilePath?: string | undefined;
  /** Compute the diff but leave files untouched. */
  dryRun?: boolean;
}

export class NoFilesError extends Error {
  constructor(globs: readonly string[]) {
    super(`No files matched: ${globs.join(", ")}`);
    this.name = "NoFilesError";
  }
}

function relative(cwd: string, file: string): string {
  return path.relative(cwd, file).split(path.sep).join("/");
}

function createProject(options: RunOptions, cwd: string): Project {
  if (options.tsConfigFilePath) {
    return new Project({
      tsConfigFilePath: path.resolve(cwd, options.tsConfigFilePath),
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
    });
  }
  return new Project({
    compilerOptions: { allowJs: true, noEmit: true },
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
}

function loadFiles(project: Project, globs: readonly string[], cwd: string) {
  const patterns = globs.map((glob) =>
    glob.startsWith("!") ? `!${path.resolve(cwd, glob.slice(1))}` : path.resolve(cwd, glob)
  );
  const hasPositive = patterns.some((pattern) => !pattern.startsWith("!"));
  if (!hasPositive) throw new NoFilesError(globs);
  project.addSourceFilesAtPaths([
    ...patterns,
    "!**/node_modules/**",
    "!**/*.d.ts",
  ]);
  const files = project.getSourceFiles();
  if (files.length === 0) throw new NoFilesError(globs);
  return files;
}

function applyRules(
  sourceFile: SourceFile,
  rules: readonly Rule[],
  filePath: string,
  leftovers: Leftover[]
): void {
  for (const rule of rules) {
    const context: RuleContext = {
      filePath,
      report(node, code, message) {
        const { line, column } = sourceFile.getLineAndColumnAtPos(node.getStart());
        leftovers.push({ code, message, rule: rule.name, file: filePath, line, column });
      },
    };
    rule.transform(sourceFile, context);
  }
}

/** Runs the selected rules over every matched file. */
export function runCodemod(options: RunOptions): CodemodResult {
  const cwd = options.cwd ?? process.cwd();
  const selected = options.rules ?? allRules;
  // Registry order wins over the order the caller listed rules in.
  const ordered = allRules.filter((rule) => selected.includes(rule));
  const extra = selected.filter((rule) => !allRules.includes(rule));
  const rules = [...ordered, ...extra];

  const project = createProject(options, cwd);
  const sourceFiles = loadFiles(project, options.globs, cwd);

  const files: FileResult[] = [];
  const leftovers: Leftover[] = [];
  const diffs: string[] = [];

  for (const sourceFile of sourceFiles) {
    const filePath = relative(cwd, sourceFile.getFilePath());
    const before = sourceFile.getFullText();
    applyRules(sourceFile, rules, filePath, leftovers);
    const after = sourceFile.getFullText();
    const changed = before !== after;
    files.push({ path: filePath, changed, before, after });
    if (changed) diffs.push(unifiedDiff(filePath, before, after));
  }

  const written = !options.dryRun && files.some((file) => file.changed);
  if (written) {
    for (const sourceFile of sourceFiles) {
      if (!sourceFile.isSaved()) sourceFile.saveSync();
    }
  }

  leftovers.sort(
    (a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.column - b.column
  );
  return { rules: rules.map((rule) => rule.name), files, leftovers, diff: diffs.join(""), written };
}

/**
 * Runs rules over in-memory text. Used by the fixture tests, and handy for
 * trying a rule without touching disk.
 */
export function transformText(
  text: string,
  rules: readonly Rule[],
  fileName = "input.ts"
): { output: string; leftovers: Leftover[] } {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { allowJs: true },
    skipAddingFilesFromTsConfig: true,
  });
  const sourceFile = project.createSourceFile(`/${fileName}`, text);
  const leftovers: Leftover[] = [];
  applyRules(sourceFile, rules, fileName, leftovers);
  return { output: sourceFile.getFullText(), leftovers };
}
