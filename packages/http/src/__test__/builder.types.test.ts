import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * What the compiler tells someone who writes the request builder wrongly: the words of the errors are part of the feature
 * (decision D-22), so they are checked, not only that an error exists. Each case compiles a small file against this
 * package's sources. The checks that something compiles or does not are in `*.test-d.ts`, run by `type-check`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

function options(): ts.CompilerOptions {
  const config = ts.readConfigFile(join(root, "tsconfig.dev.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  return { ...parsed.options, noEmit: true, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts"], types: ["node"] };
}

let previous: ts.Program | undefined;

/** The text of every diagnostic the compiler gives `source`, written as if it sat in `src/`. */
function diagnosticsOf(source: string): string[] {
  const compilerOptions = options();
  const probe = join(root, "src", "builder.probe.tmp.ts").replace(/\\/g, "/");
  const host = ts.createCompilerHost(compilerOptions);
  const read = host.readFile.bind(host);
  host.readFile = (file) => (file.replace(/\\/g, "/") === probe ? source : read(file));
  const exists = host.fileExists.bind(host);
  host.fileExists = (file) => file.replace(/\\/g, "/") === probe || exists(file);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (file, languageVersion, onError, shouldCreate) =>
    file.replace(/\\/g, "/") === probe
      ? ts.createSourceFile(file, source, languageVersion, true)
      : (previous?.getSourceFile(file) ?? getSourceFile(file, languageVersion, onError, shouldCreate));
  const program = ts.createProgram({ rootNames: [probe], options: compilerOptions, host, oldProgram: previous });
  previous = program;
  const file = program.getSourceFile(probe);
  if (!file) {
    throw new Error("the probe file was not part of the program");
  }
  return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)].map((diagnostic) =>
    ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")
  );
}

const header = ["import { HTTP } from './http';", "declare const http: HTTP;", "declare const jobId: string;"];

describe("the request builder, as the compiler reports mistakes", () => {
  it("compiles a route with placeholders once .path has filled them", () => {
    const messages = diagnosticsOf(
      [...header, "void http.route('v1/orgs/{orgId}/jobs/{jobId}').path({ orgId: 'o', jobId }).get();"].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("says what to do when the verb is called before .path", () => {
    const messages = diagnosticsOf([...header, "void http.route('v1/jobs/{jobId}').get();"].join("\n"));
    const text = messages.join("\n");
    expect(text).toContain("call .path({ ... }) first");
    expect(text).toContain('"jobId"');
  }, 180_000);

  it("names a misspelt placeholder, and the one that is missing", () => {
    const messages = diagnosticsOf([...header, "http.route('v1/jobs/{jobId}').path({ jobID: jobId });"].join("\n"));
    const text = messages.join("\n");
    expect(text).toContain("jobID");
    expect(text).toContain("jobId");
  }, 180_000);

  it("names a placeholder that was left out of a two-placeholder route", () => {
    const messages = diagnosticsOf([...header, "http.route('v1/orgs/{orgId}/jobs/{jobId}').path({ jobId });"].join("\n"));
    expect(messages.join("\n")).toContain("'orgId' is missing");
  }, 180_000);
});
