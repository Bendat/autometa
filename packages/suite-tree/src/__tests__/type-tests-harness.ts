import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * The type claims of the suite tree (suite-tree.md): every file in `type-tests/` is compiled against the real
 * package types, and a `// @ts-expect-error` that stops being an error is itself an error (TS2578), so a
 * regression in either direction fails here.
 *
 * The claims are split into `type-tests*.spec.ts` files so that Vitest compiles them side by side; each test builds
 * its own program, so none waits on another. This module is what they share.
 */
export const typeTests = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "type-tests");

export function options(): { options: ts.CompilerOptions; fileNames: string[] } {
  const config = ts.readConfigFile(join(typeTests, "tsconfig.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, typeTests);
  return { options: parsed.options, fileNames: parsed.fileNames };
}

export function compile(rootNames: string[], compilerOptions: ts.CompilerOptions) {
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

/** Compiles `source` as a file beside the type tests and returns the text of every diagnostic. */
export function diagnosticsOf(source: string): string[] {
  const { options: compilerOptions } = options();
  const probe = join(typeTests, "probe.state.tmp.ts").replace(/\\/g, "/");
  const host = ts.createCompilerHost(compilerOptions);
  const read = host.readFile.bind(host);
  host.readFile = (file) => (file.replace(/\\/g, "/") === probe ? source : read(file));
  const exists = host.fileExists.bind(host);
  host.fileExists = (file) => file.replace(/\\/g, "/") === probe || exists(file);
  const program = ts.createProgram({ rootNames: [probe], options: compilerOptions, host });
  return ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
}
