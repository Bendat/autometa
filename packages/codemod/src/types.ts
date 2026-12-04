import type { Node, SourceFile } from "ts-morph";

/**
 * A site a rule could not transform safely. The runner collects these and
 * prints them as the leftovers report.
 */
export interface Leftover {
  /** Registry code, `AM9xxx` (D-33: `AM9` is migration and codemod). */
  code: string;
  message: string;
  /** Rule that reported the site. */
  rule: string;
  /** Path relative to the working directory, with forward slashes. */
  file: string;
  line: number;
  column: number;
}

/** What a rule receives next to the source file. */
export interface RuleContext {
  /** Path of the file being transformed, relative to the working directory. */
  readonly filePath: string;
  /**
   * Records a site the rule left alone. The location is taken from `node`,
   * so report before or after editing, but keep the node attached to the tree.
   */
  report(node: Node, code: string, message: string): void;
}

/**
 * One named migration step. Rules are independent: each must produce a valid
 * result when it is the only rule selected with `--only`, and running it
 * twice must change nothing.
 */
export interface Rule {
  /** Kebab-case, unique, used by `--only`. */
  readonly name: string;
  readonly description: string;
  /** The notebook decision this rule implements, for example `D-27`. */
  readonly since: string;
  transform(sourceFile: SourceFile, context: RuleContext): void;
}

export type ReportFormat = "text" | "json";

export interface FileResult {
  /** Path relative to the working directory, with forward slashes. */
  path: string;
  changed: boolean;
  before: string;
  after: string;
}

export interface CodemodResult {
  rules: string[];
  files: FileResult[];
  leftovers: Leftover[];
  /** Unified diff of every changed file, empty when nothing changed. */
  diff: string;
  /** True when the changed files were written to disk. */
  written: boolean;
}
