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
  "  env: defineEnv({ API_URL: e.url(), BACK_OFFICE_URL: e.url(), API_KEY: e.string().secret() }),",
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
        "const admin = root.group('back-office', {",
        "  fixtures({ override }) {",
        "    return { http: override(({ http, env }) => http.with({ baseUrl: env.BACK_OFFICE_URL })) };",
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
        "      { orders: ({ http, env }) => http.with({ baseUrl: env.BACK_OFFICE_URL }), tick: ({ app }) => app.clock },",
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

/** What the compiler says about the HTTP matchers `httpClient(...)` brings: where they are, what they narrow, what `ensure.http` is. */
const matcherHeader = [
  "import { defineSuite } from '@autometa/suite-tree';",
  "import { HTTPResponse } from './index';",
  "import { lastHttpResponse } from './ledger/ledger';",
  "import { httpClient, httpMatchers } from './runner/index';",
  "type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;",
  "type Assert<T extends true> = T;",
  "type Job = { jobId: string };",
  "type Problem = { code: string };",
  "type CreateJobRes = HTTPResponse<Job, 202> | HTTPResponse<Problem, 400 | 404>;",
  "declare const created: CreateJobRes;",
  "const root = defineSuite({ fixtures() { return { http: httpClient({ baseUrl: 'https://one.example' }) }; } });",
];

describe("the HTTP matchers httpClient(...) brings, as the compiler sees them", () => {
  it("has them on the node with the client and the nodes below, and narrows a response the step holds", () => {
    const messages = diagnosticsOf(
      [
        ...matcherHeader,
        "const group = root.group('jobs');",
        "root.Then('narrowing', ({ ensure, is }) => {",
        "  const accepted = ensure(created).toHaveStatus(202).value;",
        "  type A = Assert<Equal<typeof accepted, HTTPResponse<Job, 202>>>;",
        "  const failed = ensure(created).toHaveStatus('4xx').value;",
        "  type B = Assert<Equal<typeof failed, HTTPResponse<Problem, 400 | 404>>>;",
        "  const either = ensure(created).toHaveStatus([202, 404]).value;",
        "  type C = Assert<Equal<typeof either, HTTPResponse<Job, 202> | HTTPResponse<Problem, 404>>>;",
        "  const named = ensure(created).toHaveStatus('Accepted').value;",
        "  type D = Assert<Equal<typeof named, CreateJobRes>>;",
        "  const negated = ensure(created).not.toHaveStatus(202).value;",
        "  type E = Assert<Equal<typeof negated, CreateJobRes>>;",
        "  const id = ensure(created).toHaveStatus(202).toHaveHeader('location', /jobs/).value.data.jobId;",
        "  type F = Assert<Equal<typeof id, string>>;",
        "  ensure(created).toBeCacheable({ maxAge: { min: 30 } }).toHaveCorrelationId('x-request-id');",
        "  ensure({ res: created }).toMatchObject({ res: is.toHaveStatus(202) });",
        "});",
        "root.Then('a root step', ({ ensure }) => { ensure(created).toHaveStatus(202); });",
        "group.Then('a step below', ({ ensure }) => { ensure(created).toHaveStatus(202).value.data.jobId; });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("narrows nothing on a soft chain, and has no matchers on a number or on a tree without the client", () => {
    const messages = diagnosticsOf(
      [
        ...matcherHeader,
        "root.Then('soft', ({ ensure }) => {",
        "  const soft = ensure.soft(created).toHaveStatus(202);",
        "  // @ts-expect-error a soft chain has no .value",
        "  soft.value;",
        "  // @ts-expect-error not a response",
        "  ensure(42).toHaveStatus(200);",
        "});",
        "const plain = defineSuite({ fixtures() { return { clock: () => new Date() }; } });",
        "plain.Then('no client', ({ ensure }) => {",
        "  // @ts-expect-error no client, no HTTP matchers",
        "  ensure(created).toHaveStatus(202);",
        "  // @ts-expect-error and no ledger query",
        "  ensure.http;",
        "});",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("gives a tree with no client the matchers by ...httpMatchers, and no ensure.http", () => {
    const messages = diagnosticsOf(
      [
        ...matcherHeader,
        "const own = defineSuite({ fixtures() { return { clock: () => new Date() }; }, assertions: { matchers: { ...httpMatchers } } });",
        "own.Then('opted in', ({ ensure }) => {",
        "  const job = ensure(created).toHaveStatus(202).value.data;",
        "  type A = Assert<Equal<typeof job, Job>>;",
        "  // @ts-expect-error no client, no ledger query",
        "  ensure.http;",
        "});",
        "const both = defineSuite({ assertions: { matchers: { ...httpMatchers } }, fixtures() { return { http: httpClient() }; } });",
        "both.Then('both', ({ ensure }) => { ensure.http.last({ method: 'GET' }).toHaveStatus(200); });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("types ensure.http.last as a chain that proves nothing, under ensure.not too, and refuses ensure.http(res)", () => {
    const messages = diagnosticsOf(
      [
        ...matcherHeader,
        "root.Then('last', ({ ensure }) => {",
        "  const filter = { method: 'POST', path: '/v1/jobs' };",
        "  const reply = ensure.http.last(filter).toHaveStatus(200).value;",
        "  type A = Assert<Equal<typeof reply, HTTPResponse<unknown>>>;",
        "  const negated = ensure.not.http.last(filter).toHaveStatus(200).value;",
        "  type B = Assert<Equal<typeof negated, HTTPResponse<unknown>>>;",
        "  type C = Assert<Equal<typeof ensure.not.http, typeof ensure.http>>;",
        "  ensure.not.http.last(filter).not.toHaveStatus(404).toHaveHeader('etag');",
        "  ensure.http.last(filter, { label: 'the job' }).toBeCacheable().toHaveCorrelationId();",
        "  // the world's chain narrows, on a response the step looks up itself",
        "  const held = ensure(lastHttpResponse(filter)).toHaveStatus(200).value;",
        "  type D = Assert<Equal<typeof held, HTTPResponse<unknown, 200>>>;",
        "  // @ts-expect-error ensure.http is not callable: ensure(res).toHaveStatus(...) is the way",
        "  ensure.http(created);",
        "});",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);

  it("keeps a user facet from taking the name http, with or without the client", () => {
    const messages = diagnosticsOf(
      [
        ...matcherHeader,
        "import { defineFacet } from '@autometa/suite-tree';",
        "const mine = defineFacet(() => ({ last: () => 1 }));",
        "// @ts-expect-error http is the client's facet",
        "defineSuite({ assertions: { facets: { http: mine } } });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  }, 180_000);
});
