import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { checkErrorStyle, type SourceFile } from "./error-style";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", ".turbo"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/;

/**
 * The files that are not converted yet (D-115). Each is on the list for a slice that converts it, and the
 * slice removes it; the last one deletes the list. A file that is not here and breaks a rule fails.
 */
const UNCONVERTED: ReadonlyMap<string, string> = new Map([
  // E2: the suite tree's and env's errors.
  ["packages/suite-tree/src/errors.ts", "E2"],
  ["packages/env/src/errors.ts", "E2"],
  // E3: HTTP, assertions, gherkin, openapi, test-builder.
  ["packages/http/src/builder-errors.ts", "E3"],
  ["packages/http/src/steps/errors.ts", "E3"],
  ["packages/http/src/introspection.ts", "E3"],
  ["packages/assertions/src/matcher-error.ts", "E3"],
  ["packages/assertions/src/async/tracking.ts", "E3"],
  ["packages/gherkin/src/step-data/errors.ts", "E3"],
  ["packages/openapi/src/errors.ts", "E3"],
  ["packages/test-builder/src/recorded-bindings.ts", "E3"],
  // E4: the descriptive codes become AM codes.
  ["packages/executor/src/timeouts.ts", "E4"],
  ["packages/dto-builder/src/decorators/defaults.ts", "E4"],
  // In no slice of D-115 (reported with E1): an error given its code by Object.assign (AM4416, AM4417) in the config and
  // the project loader, which print and are asserted as `AM4416 text`; HTTPStatusError, a failure that carries AM4103 and
  // extends HTTPError, and HTTPError's `this.constructor.name`.
  ["packages/config/src/config.ts", "none"],
  ["packages/project/src/diagnostics.ts", "none"],
  ["packages/project/src/load.ts", "none"],
  ["packages/http/src/errors.ts", "none"],
]);

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (SOURCE_FILE.test(name) && !TEST_FILE.test(name)) yield full;
  }
}

function packageSources(): SourceFile[] {
  const files: SourceFile[] = [];
  const packagesDir = join(repoRoot, "packages");
  for (const pkg of readdirSync(packagesDir)) {
    const srcDir = join(packagesDir, pkg, "src");
    try {
      if (!statSync(srcDir).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const file of walk(srcDir)) {
      files.push({ path: relative(repoRoot, file).split(sep).join("/"), text: readFileSync(file, "utf8") });
    }
  }
  return files;
}

const check = (text: string, unconverted: readonly string[] = []) =>
  checkErrorStyle([{ path: "packages/x/src/a.ts", text }], { unconverted: new Set(unconverted) });

describe("the error style (D-115)", () => {
  it("holds in every package, except the files not converted yet", () => {
    const problems = checkErrorStyle(packageSources(), { unconverted: new Set(UNCONVERTED.keys()) });
    expect(problems.map((problem) => `${problem.where} [${problem.rule}] ${problem.message}`)).toEqual([]);
  });

  it("lists only files that exist, and that still break a rule", () => {
    const files = packageSources();
    const paths = new Set(files.map((file) => file.path));
    expect([...UNCONVERTED.keys()].filter((path) => !paths.has(path))).toEqual([]);
    const stillBroken = new Set(
      checkErrorStyle(files, { unconverted: new Set() }).map((problem) => problem.where.slice(0, problem.where.lastIndexOf(":")))
    );
    expect([...UNCONVERTED.keys()].filter((path) => !stillBroken.has(path))).toEqual([]);
  });
});

describe("checkErrorStyle", () => {
  it("accepts a class with a code that extends DiagnosticError, or a class that does", () => {
    expect(
      check(`
        class A extends DiagnosticError { declare readonly code: "AM1"; }
        class B extends A { readonly code = "AM1234"; }
        class C extends Error {}
        class Plain { readonly code = "x"; }
      `)
    ).toEqual([]);
  });

  it("refuses a class with a code that extends an error that is not a DiagnosticError", () => {
    const problems = check(`
      class A extends Error { readonly code = "AM1234"; }
      class B extends AutomationError { code: string = "AM1234"; }
      class C extends A {}
      class D extends C { get code() { return "AM1234"; } }
    `);
    expect(problems.map((problem) => problem.rule)).toEqual(Array(3).fill("code-without-diagnostic-error"));
  });

  it("refuses an error built plainly with text that starts with a code", () => {
    const problems = check(`
      const a = new Error("AM1234 error: text");
      const b = new TypeError(\`AM1234: \${x}\`);
      const c = new AutomationError(\`\${AM1234} text\`);
      const d = new Error(\`\${UNKNOWN_CODE} text\`);
      const e = new Error("AM1234 " + x);
    `);
    expect(problems.map((problem) => problem.rule)).toEqual(Array(5).fill("coded-plain-error"));
  });

  it("accepts a plain error whose text does not start with a code", () => {
    expect(check(`const a = new Error("The AM1234 code is here"); const b = new Error(\`\${x} AM1234\`); const c = new Error(message);`)).toEqual([]);
  });

  it("refuses a code assigned onto a plain error, and a name read from the constructor", () => {
    const problems = check(`
      const a = Object.assign(new Error("text"), { code: "AM1234" });
      class A extends Foo { constructor() { super(); this.name = this.constructor.name; } }
    `);
    expect(problems.map((problem) => problem.rule)).toEqual(["assigned-code", "constructor-name"]);
  });

  it("skips the files not converted yet", () => {
    expect(check(`const a = new Error("AM1234 text");`, ["packages/x/src/a.ts"])).toEqual([]);
  });
});
