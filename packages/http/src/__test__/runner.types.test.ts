import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * What the compiler says about `httpClient(...)` in a suite tree: `world.http` is the client, `override` keeps its type,
 * and a mistake names itself. Each case compiles a small file against the sources of this package and of the suite tree.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

function options(): ts.CompilerOptions {
  const config = ts.readConfigFile(join(root, "tsconfig.dev.json"), ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
  // The suite tree is written for a bundler's resolution and a modern target; the package's own config is older.
  return { ...parsed.options, noEmit: true, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, lib: ["lib.es2022.d.ts"], types: ["node"] };
}

let previous: ts.Program | undefined;

/**
 * The text of every diagnostic the compiler gives `source`, written as if it sat in `src/`. Only the probe is checked
 * (not the sources it imports, which have their own type-check), and each program reuses the source files of the last.
 */
function diagnosticsOf(source: string): string[] {
  const compilerOptions = options();
  const probe = join(root, "src", "probe.types.tmp.ts").replace(/\\/g, "/");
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

const header = [
  "import { defineEnv, defineSuite, e } from '@autometa/suite-tree';",
  "import type { HTTP } from './index';",
  "import { httpClient, type HttpClient } from './runner/index';",
  "const root = defineSuite({",
  "  env: defineEnv({ API_URL: e.url(), ADMIN_API_URL: e.url(), API_KEY: e.string().secret() }),",
  "  fixtures() {",
  "    return { http: httpClient(({ env }) => ({ baseUrl: env.API_URL, headers: { 'api-key': env.API_KEY } })) };",
  "  },",
  "});",
];

describe("httpClient(...) in a suite tree, as the compiler sees it", () => {
  it("types world.http as the client, at the root and in a group that overrides it, and reads typed env", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const admin = root.group('admin-api', {",
        "  fixtures({ override }) {",
        "    return { http: override(({ http, env }) => http.with({ baseUrl: env.ADMIN_API_URL })) };",
        "  },",
        "});",
        "root.When('a root step', async ({ http }) => {",
        "  const client: HTTP = http;",
        "  const same: HttpClient = client;",
        "  const reply = await http.route('v1', 'menu').returns<{ price: number }>().get();",
        "  const price: number = reply.data.price;",
        "  void same; void price;",
        "});",
        "admin.When('a group step', ({ http }) => {",
        "  const client: HTTP = http;",
        "  void client.with({ baseUrl: 'https://other.example' }).withoutHeader('api-key');",
        "});",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("takes an options object and a scope too, and a second service as a named fixture derived from http", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const second = root.group('second', {",
        "  fixtures({ layers }) {",
        "    return layers(",
        "      { clock: () => new Date() },",
        "      { orders: ({ http, env }) => http.with({ baseUrl: env.ADMIN_API_URL }), tick: ({ app }) => app.clock },",
        "    );",
        "  },",
        "});",
        "second.When('a step', ({ app }) => { const client: HTTP = app.orders; void client; });",
        "const plain = defineSuite({ fixtures() { return { http: httpClient({ baseUrl: 'https://one.example' }) }; } });",
        "const shared = defineSuite({ fixtures() { return { http: httpClient({ timeout: 5000 }, { scope: 'worker' }) }; } });",
        "plain.When('plain', ({ http }) => { void http.get(); });",
        "shared.When('shared', ({ http }) => { void http.get(); });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("names a key the env does not have, a misspelt option, and an override that is not a client (the suite tree says the fixture is inherited)", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "defineSuite({ env: defineEnv({ API_URL: e.url() }), fixtures() { return { http: httpClient(({ env }) => ({ baseUrl: env.API_UEL })) }; } });",
        "defineSuite({ fixtures() { return { http: httpClient({ baseURL: 'https://one.example' }) }; } });",
        "root.group('bad', { fixtures({ override }) { return { http: override(() => 'not a client') }; } });",
      ].join("\n")
    );
    expect(messages.some((message) => message.includes("Property 'API_UEL' does not exist"))).toBe(true);
    expect(messages.some((message) => message.includes("'baseURL' does not exist in type"))).toBe(true);
    expect(messages.some((message) => message.includes("fixture http is inherited: replace it with override(...), returning a value assignable to the inherited one"))).toBe(true);
  }, 180_000);

  it("keeps http at the top of the world: it is not under app", () => {
    const messages = diagnosticsOf([...header, "root.When('a step', ({ app }) => void app.http);"].join("\n"));
    expect(messages.join("\n")).toContain("Property 'http' does not exist on type");
  }, 180_000);
});
