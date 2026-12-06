import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

/**
 * The type claims of the suite tree (suite-tree.md): every file in `type-tests/` is compiled against the real
 * package types, and a `// @ts-expect-error` that stops being an error is itself an error (TS2578), so a
 * regression in either direction fails here.
 */
const typeTests = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "type-tests");

function options(): { options: ts.CompilerOptions; fileNames: string[] } {
  const config = ts.readConfigFile(join(typeTests, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, typeTests);
  return { options: parsed.options, fileNames: parsed.fileNames };
}

function compile(rootNames: string[], compilerOptions: ts.CompilerOptions) {
  const program = ts.createProgram({ rootNames, options: compilerOptions });
  const diagnostics = ts.getPreEmitDiagnostics(program).map((diagnostic) => {
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
    if (diagnostic.file === undefined || diagnostic.start === undefined) {
      return text;
    }
    const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start);
    return `${diagnostic.file.fileName}:${line + 1} TS${diagnostic.code}: ${text}`;
  });
  const checker = program.getTypeChecker() as ts.TypeChecker & { getInstantiationCount?: () => number };
  return { diagnostics, instantiations: checker.getInstantiationCount?.() ?? 0 };
}

describe("the suite tree's type claims", () => {
  it("compile, and every @ts-expect-error is a real error", () => {
    const { options: compilerOptions, fileNames } = options();
    expect(fileNames.filter((file) => /t0\d-/.test(file))).toHaveLength(8);
    expect(compile(fileNames, compilerOptions).diagnostics).toEqual([]);
  }, 120_000);

  it("fail on a wrong type: the checks would notice a regression", () => {
    const { options: compilerOptions } = options();
    // The compiler host names files with forward slashes on every platform.
    const probe = join(typeTests, "probe.tmp.ts").replace(/\\/g, "/");
    const host = ts.createCompilerHost(compilerOptions);
    const read = host.readFile.bind(host);
    host.readFile = (file) =>
      file.replace(/\\/g, "/") === probe ? "import { root } from './suite';\nexport const wrong: 'group' = root.kind;\n" : read(file);
    const original = host.fileExists.bind(host);
    host.fileExists = (file) => file.replace(/\\/g, "/") === probe || original(file);
    const program = ts.createProgram({ rootNames: [probe], options: compilerOptions, host });
    const messages = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
    expect(messages.some((message) => message.includes("'\"root\"' is not assignable to type '\"group\"'"))).toBe(true);
  }, 120_000);
});

describe("the cost of type-checking a large suite", () => {
  const generated: string[] = [];
  afterAll(() => {
    for (const file of generated) {
      rmSync(file, { force: true });
    }
  });

  function measure(stepsPerModule: number): { diagnostics: string[]; instantiations: number } {
    const out = join(typeTests, "stress", `suite.gen.${stepsPerModule}.ts`);
    generated.push(out);
    execFileSync(process.execPath, [join(typeTests, "stress", "gen.mjs")], {
      env: { ...process.env, STEPS_PER_MODULE: String(stepsPerModule), OUT: out },
      stdio: "pipe",
    });
    expect(existsSync(out)).toBe(true);
    const { options: compilerOptions } = options();
    return compile([join(typeTests, "support.ts"), join(typeTests, "schema.ts"), out], compilerOptions);
  }

  it("is linear in the number of steps and stays under a budget at 300 steps", () => {
    const small = measure(5);
    const large = measure(10);
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    // 30 modules x 10 steps = 300 steps. The 150 steps between the two runs cost about 72,000 instantiations on
    // TypeScript 5.9.3 when this was written (143,899 for all 300 over the baseline; the design's prototype measured
    // 155,005). The budget leaves room for another compiler version. The fixed cost of loading the libraries is
    // left out: the type tests read the package's sources, which load the runner's types for the executor.
    expect(large.instantiations - small.instantiations).toBeLessThan(200_000);
    // Doubling the steps must roughly double the work (the fixed cost of loading the libraries is in both).
    expect(large.instantiations / small.instantiations).toBeLessThan(2.2);
  }, 240_000);
});
