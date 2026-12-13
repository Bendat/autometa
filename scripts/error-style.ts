/**
 * Keeps the one error style of D-115. Pure: it takes the source files and the list of files that are
 * not converted yet and returns the problems it finds, so each rule can be tested on fixtures
 * (`error-style.spec.ts`).
 *
 * The rules, over each package's `src` without its tests:
 *
 * - `code-without-diagnostic-error`: a class that extends an error and has a `code` member extends
 *   `DiagnosticError`, or a class that does.
 * - `coded-plain-error`: no `new Error(`, `new TypeError(` or `new AutomationError(` whose text starts with
 *   a code (`AM1019 ...`, `${AM1019} ...`, `${SOME_CODE} ...`): a coded error is a `DiagnosticError`.
 * - `assigned-code`: no `Object.assign(new SomeError(...), { code })`: the same, built the other way round.
 * - `constructor-name`: no `this.name = this.constructor.name`: a build can rename a class, so a name is a string.
 */

import ts from "typescript";

export type Rule = "code-without-diagnostic-error" | "coded-plain-error" | "assigned-code" | "constructor-name";

export interface Problem {
  readonly rule: Rule;
  /** Repo-relative path and line. */
  readonly where: string;
  readonly message: string;
}

export interface SourceFile {
  /** Repo-relative path, forward slashes. */
  readonly path: string;
  readonly text: string;
}

const PLAIN_ERRORS = new Set(["Error", "TypeError", "AutomationError"]);
const CODE_CONSTANT = /^(?:AM\d{4}|[A-Z0-9_]+_CODE)$/u;
const CODE_TEXT = /^\s*AM\d{4}\b/u;

const parse = (file: SourceFile): ts.SourceFile => ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const lineOf = (source: ts.SourceFile, node: ts.Node): string =>
  `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;

const baseName = (node: ts.ClassLikeDeclaration): string | undefined => {
  const extendsClause = node.heritageClauses?.find((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword);
  const expression = extendsClause?.types[0]?.expression;
  if (expression === undefined) return undefined;
  return ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.name.text : undefined;
};

const hasCodeMember = (node: ts.ClassLikeDeclaration): boolean =>
  node.members.some(
    (member) =>
      (ts.isPropertyDeclaration(member) || ts.isGetAccessorDeclaration(member)) &&
      ts.isIdentifier(member.name) &&
      member.name.text === "code" &&
      !(ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static)
  );

/** Whether an expression is text that starts with a code: a string, a template or a concatenation. */
const startsWithCode = (expression: ts.Expression): boolean => {
  if (ts.isStringLiteralLike(expression)) return CODE_TEXT.test(expression.text);
  if (ts.isTemplateExpression(expression)) {
    const head = expression.head.text;
    if (head.trim().length > 0) return CODE_TEXT.test(head);
    const first = expression.templateSpans[0]?.expression;
    return first !== undefined && ts.isIdentifier(first) && CODE_CONSTANT.test(first.text);
  }
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) return startsWithCode(expression.left);
  if (ts.isParenthesizedExpression(expression)) return startsWithCode(expression.expression);
  return false;
};

const errorClassOf = (expression: ts.Expression): string | undefined =>
  ts.isNewExpression(expression) && ts.isIdentifier(expression.expression) ? expression.expression.text : undefined;

export interface CheckOptions {
  /** Files that are not converted yet, by repo-relative path: they are not checked. */
  readonly unconverted: ReadonlySet<string>;
}

/** The problems in `files`, which are the non-test sources of every package. */
export function checkErrorStyle(files: readonly SourceFile[], options: CheckOptions): Problem[] {
  const parsed = files.map((file) => ({ file, source: parse(file) }));

  // Every class by name, with its base, across the packages: a base may be in another package.
  const bases = new Map<string, string | undefined>();
  const visitClasses = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node) && node.name !== undefined) {
      bases.set(node.name.text, baseName(node));
    }
    ts.forEachChild(node, visitClasses);
  };
  for (const { source } of parsed) visitClasses(source);

  const isDiagnostic = (name: string | undefined, seen = new Set<string>()): boolean => {
    if (name === undefined || seen.has(name)) return false;
    if (name === "DiagnosticError") return true;
    seen.add(name);
    return isDiagnostic(bases.get(name), seen);
  };
  const isErrorLike = (name: string | undefined, seen = new Set<string>()): boolean => {
    if (name === undefined || seen.has(name)) return false;
    if (PLAIN_ERRORS.has(name) || name.endsWith("Error")) return true;
    seen.add(name);
    return isErrorLike(bases.get(name), seen);
  };

  const problems: Problem[] = [];
  for (const { file, source } of parsed) {
    if (options.unconverted.has(file.path)) continue;
    const visit = (node: ts.Node): void => {
      if (ts.isClassDeclaration(node) && node.name !== undefined && node.name.text !== "DiagnosticError") {
        const base = baseName(node);
        if (hasCodeMember(node) && isErrorLike(base) && !isDiagnostic(base)) {
          problems.push({
            rule: "code-without-diagnostic-error",
            where: lineOf(source, node),
            message: `${node.name.text} has a code and extends ${base ?? "nothing"}: extend DiagnosticError.`,
          });
        }
      }
      if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && PLAIN_ERRORS.has(node.expression.text)) {
        const text = node.arguments?.[0];
        if (text !== undefined && startsWithCode(text)) {
          problems.push({
            rule: "coded-plain-error",
            where: lineOf(source, node),
            message: `new ${node.expression.text}(...) with text that starts with a code: throw a DiagnosticError.`,
          });
        }
      }
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "assign" &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "Object"
      ) {
        const target = node.arguments[0];
        const name = target !== undefined ? errorClassOf(target) : undefined;
        if (name !== undefined && name.endsWith("Error")) {
          problems.push({
            rule: "assigned-code",
            where: lineOf(source, node),
            message: `Object.assign(new ${name}(...), ...) gives a plain error its code: throw a DiagnosticError.`,
          });
        }
      }
      if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) &&
        node.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
        node.left.name.text === "name" &&
        ts.isPropertyAccessExpression(node.right) &&
        node.right.name.text === "name" &&
        ts.isPropertyAccessExpression(node.right.expression) &&
        node.right.expression.expression.kind === ts.SyntaxKind.ThisKeyword &&
        node.right.expression.name.text === "constructor"
      ) {
        problems.push({
          rule: "constructor-name",
          where: lineOf(source, node),
          message: "this.name = this.constructor.name: a build renames classes, so write the name as a string.",
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return problems;
}
