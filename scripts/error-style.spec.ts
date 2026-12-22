import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { checkErrorStyle, type SourceFile } from "./error-style";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", ".turbo"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/;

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

const check = (text: string) => checkErrorStyle([{ path: "packages/x/src/a.ts", text }]);

describe("the error style (D-115)", () => {
  // Reads and parses every package's sources synchronously: more than 5 s on a Windows runner, which Vitest 4 counts.
  it("holds in every package", () => {
    const problems = checkErrorStyle(packageSources());
    expect(problems.map((problem) => `${problem.where} [${problem.rule}] ${problem.message}`)).toEqual([]);
  }, 30_000);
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
});
