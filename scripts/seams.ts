/**
 * Keeps the one way of sharing state between copies of a package (D-114). Pure: it takes the source files and
 * returns the problems it finds, so each rule can be tested on fixtures (`seams.spec.ts`).
 *
 * The rules, over each package's `src` without its tests:
 *
 * - `symbol-key`: every `Symbol.for("...")` key is `@autometa/<package>/<kebab-name>`, with an optional
 *   `@<n>` for a brand's version, where `<package>` is the package the file is in (or one of the packages a
 *   brand lists as a reader). `@autometa/seams` is the one key of `@autometa/errors`' table. The keys of other
 *   people's symbols are a short list. The key is a string, so this check can read it.
 * - `string-key`: no `"__AUTOMETA_..."` string key. State has no string key on `globalThis`.
 * - `global-this`: `globalThis` is read only in `shared-state.ts` and, outside it, only for a property of the
 *   platform (`fetch`, `process`, `performance`, `crypto`, `structuredClone`).
 * - `shared-state-call`: every `sharedState(name, version, owner[, options])` call names a state of the table, with its
 *   version and the package that is calling. Every state of the table is used by a call that owns it.
 */

import ts from "typescript";

export type Rule = "symbol-key" | "string-key" | "global-this" | "shared-state-call";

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

/** One state that is shared between copies of a package. */
export interface SharedStateEntry {
  readonly version: number;
  /** The package that keeps it: the one in the state's name. */
  readonly owner: string;
  /** `"process"` for a state that outlives a sandbox (held on the process-wide anchor); every call says so. Absent: on `globalThis`. */
  readonly lifetime?: "process";
}

export interface SeamOptions {
  /** Every `sharedState` name, with its version. The name is `<owner package>/<kebab-name>`. */
  readonly states: ReadonlyMap<string, SharedStateEntry>;
  /** `Symbol.for` keys that are not ours. */
  readonly foreignKeys: ReadonlySet<string>;
  /** Brands a package other than the one in its name reads: key to the packages that do. */
  readonly readers: ReadonlyMap<string, readonly string[]>;
  /** The platform's own properties of `globalThis` that a package may read. */
  readonly platform: ReadonlySet<string>;
}

const KEY_SHAPE = /^@autometa\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?:@\d+)?$/u;
const SEAMS_KEY = "@autometa/seams";

const parse = (file: SourceFile): ts.SourceFile => ts.createSourceFile(file.path, file.text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

const lineOf = (source: ts.SourceFile, node: ts.Node): string =>
  `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;

/** `packages/<name>/src/...` to `@autometa/<name>`, or `undefined` for a file that is not in a package's `src`. */
export const packageOf = (path: string): string | undefined => {
  const match = /^packages\/([^/]+)\/src\//u.exec(path);
  return match === null ? undefined : `@autometa/${match[1]}`;
};

const isInType = (node: ts.Node): boolean => {
  for (let current: ts.Node | undefined = node.parent; current !== undefined; current = current.parent) {
    if (ts.isTypeNode(current) && !ts.isExpressionWithTypeArguments(current)) return true;
    if (ts.isStatement(current)) return false;
  }
  return false;
};

/** The value `globalThis` is the base of, climbing out of `(globalThis as T)` and `globalThis!`. */
const outermost = (node: ts.Node): ts.Node => {
  let current = node;
  while (
    current.parent !== undefined &&
    (ts.isParenthesizedExpression(current.parent) || ts.isAsExpression(current.parent) || ts.isNonNullExpression(current.parent) || ts.isTypeAssertionExpression(current.parent))
  ) {
    current = current.parent;
  }
  return current;
};

/**
 * What is wrong with the fourth argument of a `sharedState` call, given the lifetime the table gives the state: a process-
 * lifetime state is called with `{ lifetime: "process" }` written in place, and no other state is called with options.
 */
function lifetimeOf(argument: ts.Expression | undefined, expected: "process" | undefined): string | undefined {
  if (argument === undefined) {
    return expected === undefined ? undefined : `the table gives it lifetime "${expected}", so the call says { lifetime: "${expected}" }.`;
  }
  const written =
    ts.isObjectLiteralExpression(argument) && argument.properties.length === 1
      ? argument.properties[0]
      : undefined;
  const value =
    written !== undefined && ts.isPropertyAssignment(written) && ts.isIdentifier(written.name) && written.name.text === "lifetime" && ts.isStringLiteralLike(written.initializer)
      ? written.initializer.text
      : undefined;
  if (value === undefined) {
    return `the options are { lifetime: "process" }, written in place.`;
  }
  if (value !== expected) {
    return expected === undefined
      ? `the table gives it no lifetime, so the call has no options (lifetime "${value}" is not the table's).`
      : `the table gives it lifetime "${expected}", and the call says "${value}".`;
  }
  return undefined;
}

/** The problems in `files`, which are the non-test sources of every package. */
export function checkSeams(files: readonly SourceFile[], options: SeamOptions): Problem[] {
  const problems: Problem[] = [];
  const called = new Set<string>();

  for (const file of files) {
    const source = parse(file);
    const inPackage = packageOf(file.path);
    const isHelper = /^packages\/errors\/src\/shared-state\.ts$/u.test(file.path);

    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "Symbol" &&
        node.expression.name.text === "for"
      ) {
        const key = node.arguments[0];
        if (key === undefined || !ts.isStringLiteralLike(key)) {
          problems.push({ rule: "symbol-key", where: lineOf(source, node), message: "Symbol.for(...) takes a string written in place, so the key can be checked." });
        } else {
          const text = key.text;
          const owner = KEY_SHAPE.exec(text);
          const readers = options.readers.get(text) ?? [];
          if (options.foreignKeys.has(text) || (text === SEAMS_KEY && inPackage === "@autometa/errors")) {
            // Allowed as it is.
          } else if (owner === null) {
            problems.push({
              rule: "symbol-key",
              where: lineOf(source, node),
              message: `Symbol.for("${text}"): a key is "@autometa/<package>/<kebab-name>", the package that owns it and a name.`,
            });
          } else if (inPackage !== `@autometa/${owner[1]}` && !(inPackage !== undefined && readers.includes(inPackage))) {
            problems.push({
              rule: "symbol-key",
              where: lineOf(source, node),
              message: `Symbol.for("${text}") is in ${inPackage ?? file.path}, and its key names @autometa/${owner[1]}: a key names the package that owns it.`,
            });
          }
        }
      }

      if (ts.isStringLiteralLike(node) && node.text.startsWith("__AUTOMETA_")) {
        problems.push({
          rule: "string-key",
          where: lineOf(source, node),
          message: `"${node.text}": state shared between copies of a package goes through sharedState, never a string key.`,
        });
      }

      if (ts.isIdentifier(node) && node.text === "globalThis" && !isHelper && !isInType(node)) {
        const base = outermost(node);
        const parent = base.parent;
        const platformRead =
          parent !== undefined && ts.isPropertyAccessExpression(parent) && parent.expression === base && options.platform.has(parent.name.text);
        if (!platformRead) {
          problems.push({
            rule: "global-this",
            where: lineOf(source, node),
            message: "globalThis is read only for the platform's own properties; state that copies of a package share goes through sharedState.",
          });
        }
      }

      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "sharedState") {
        const [name, version, owner, options_] = node.arguments;
        const where = lineOf(source, node);
        if (name === undefined || !ts.isStringLiteralLike(name) || version === undefined || !ts.isNumericLiteral(version) || owner === undefined || !ts.isStringLiteralLike(owner)) {
          problems.push({ rule: "shared-state-call", where, message: "sharedState takes a name, a version and an owner, each written in place." });
        } else {
          const entry = options.states.get(name.text);
          if (entry === undefined) {
            problems.push({ rule: "shared-state-call", where, message: `sharedState("${name.text}"): not in the table of shared states. Add it there, on purpose.` });
          } else {
            called.add(name.text);
            if (Number(version.text) !== entry.version) {
              problems.push({
                rule: "shared-state-call",
                where,
                message: `sharedState("${name.text}", ${version.text}): the table has version ${entry.version}. A shape change raises the version in the table and in every call.`,
              });
            }
            const lifetimeProblem = lifetimeOf(options_, entry.lifetime);
            if (lifetimeProblem !== undefined) {
              problems.push({ rule: "shared-state-call", where, message: `sharedState("${name.text}"): ${lifetimeProblem}` });
            }
            if (owner.text !== inPackage) {
              problems.push({ rule: "shared-state-call", where, message: `sharedState("${name.text}", ..., "${owner.text}"): the owner is the package that calls, ${inPackage ?? file.path}.` });
            }
            if (inPackage === entry.owner) called.add(`${name.text}#owner`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  for (const [name, entry] of options.states) {
    if (!called.has(`${name}#owner`)) {
      problems.push({ rule: "shared-state-call", where: entry.owner, message: `"${name}" is in the table, and ${entry.owner} has no sharedState call for it.` });
    }
  }
  return problems;
}
