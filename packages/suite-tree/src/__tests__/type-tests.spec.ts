import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterAll, describe, expect, it, vi } from "vitest";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

/**
 * The type claims of the suite tree (suite-tree.md): every file in `type-tests/` is compiled against the real
 * package types, and a `// @ts-expect-error` that stops being an error is itself an error (TS2578), so a
 * regression in either direction fails here.
 */
const typeTests = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "type-tests");

// Each case compiles synchronously. Vitest 4 counts that against the test's timeout, and on CI a compile passes 5 s.
vi.setConfig({ testTimeout: COMPILE_TIMEOUT_MS });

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
    expect(fileNames.filter((file) => /t0\d-/.test(file))).toHaveLength(9);
    expect(compile(fileNames, compilerOptions).diagnostics).toEqual([]);
  }, COMPILE_TIMEOUT_MS);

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
  }, COMPILE_TIMEOUT_MS);
});

/** Compiles `source` as a file beside the type tests and returns the text of every diagnostic. */
function diagnosticsOf(source: string): string[] {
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

describe("what the compiler says about state (slice 2)", () => {
  it("names the reserved word `has`, for a slot and for a response", () => {
    const messages = diagnosticsOf(
      [
        "import { response, slot } from '@autometa/suite-tree';",
        "import { root } from './suite';",
        "root.group('a', { state: { has: slot<boolean>() } });",
        "root.group('b', { state: { has: response<boolean>('Has') } });",
      ].join("\n")
    );
    expect(messages.filter((message) => message.includes('state slot name \\"has\\" is reserved: state.has(...) uses it'))).toHaveLength(2);
  });

  it("names a slot redeclared with another type, and says what to do", () => {
    const messages = diagnosticsOf(
      [
        "import { slot } from '@autometa/suite-tree';",
        "import { backOffice } from './groups/back-office/node';",
        "backOffice.module('conflict', { state: { targetEnvironment: slot<number>() } });",
      ].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(
      "state slot targetEnvironment is inherited with another type: use the same type, or pick another name"
    );
  });

  it("is silent about the same type again, and about siblings that use a name differently", () => {
    const messages = diagnosticsOf(
      [
        "import { slot } from '@autometa/suite-tree';",
        "import { root } from './suite';",
        "import { backOffice } from './groups/back-office/node';",
        "backOffice.module('same', { state: { targetEnvironment: slot<string>() } });",
        "root.group('one', { state: { shared: slot<string>() } });",
        "root.group('two', { state: { shared: slot<number>() } });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });
});

describe("what the compiler says about facets (slice 5)", () => {
  const header = [
    "import { defineFacet, defineSuite } from '@autometa/suite-tree';",
    "import type { FacetContext } from '@autometa/suite-tree';",
    "import { root } from './suite';",
    "const status = defineFacet(() => ({ hasStatus: (code: number) => code }));",
  ];

  it("names a facet's need that the node does not provide, where the facet is used", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const lifecycle = defineFacet(({ world }: FacetContext<{ app: { lifecycle: string[]; seen: number } }>) => ({ has: () => world.app.seen }));",
        "root.group('lacks', { assertions: { facets: { lifecycle } } }).When('uses it', ({ ensure }) => ensure.lifecycle.has());",
      ].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('facet lifecycle needs app.lifecycle, app.seen, which this node does not provide');
  });

  it("is silent about a need the node provides, with its own fixtures too", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const clock = defineFacet(({ world }: FacetContext<{ app: { clock: { now(): Date } } }>) => ({ now: () => world.app.clock.now() }));",
        "root.group('has', { assertions: { facets: { clock } } }).When('uses it', ({ ensure }) => ensure.clock.now());",
        "defineSuite({ assertions: { facets: { clock } }, fixtures({ fixture }) { return { clock: fixture(() => ({ now: () => new Date() })) }; } })",
        "  .When('uses it', ({ ensure }) => ensure.not.clock.now());",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });

  it("names the reserved word, and says what to do", () => {
    const messages = diagnosticsOf(
      [...header, ...["not", "soft", "all", "eventually", "always", "world", "http"].map((name) => `defineSuite({ assertions: { facets: { ${name}: status } } });`)].join("\n")
    );
    expect(messages).toHaveLength(7);
    for (const name of ["not", "soft", "all", "eventually", "always", "world", "http"]) {
      expect(messages.some((message) => message.includes(`facet ${name} is reserved by ensure: pick another name`))).toBe(true);
    }
  });

  it("refuses a plain object: a facet is made with defineFacet", () => {
    const messages = diagnosticsOf([...header, "defineSuite({ assertions: { facets: { plain: { hasStatus: (code: number) => code } } } });"].join("\n"));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("'hasStatus' does not exist in type 'FacetDef");
  });

  it("names an inherited facet", () => {
    const messages = diagnosticsOf([...header, "const top = defineSuite({ assertions: { facets: { status } } });", "top.group('again', { assertions: { facets: { status } } });"].join("\n"));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("facet status is inherited: pick another name");
  });
});

describe("what the compiler says about fixtures (slice 3)", () => {
  const header = [
    "import { root } from './suite';",
    "import { backOffice } from './groups/back-office/node';",
    "import { OrdersClient } from './support';",
  ];

  it("names the layer rule when a factory uses a fixture its layer cannot see", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "root.group('forward', {",
        "  fixtures({ layers }) {",
        "    return layers(",
        "      { early: ({ app }) => new OrdersClient(app.later) },",
        "      { later: ({ http }) => http },",
        "    );",
        "  },",
        "});",
      ].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(
      "this is layer 1 of the node, and it reads only the fixtures the node inherits: a fixture declared in this layer or a later one cannot be read here"
    );
  });

  it("says which layer a later factory is in, and what that layer reads", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "root.group('second', {",
        "  fixtures({ layers }) {",
        "    return layers({ one: () => 1 }, { two: ({ app }) => app.one + app.three }, { three: () => 3 });",
        "  },",
        "});",
      ].join("\n")
    );
    expect(messages.join("\n")).toContain("this is layer 2 of the node, and it reads only the fixtures the node inherits and those of layer 1");
  });

  it("catches a fixture handed on unchanged that its layer could not read", () => {
    const messages = diagnosticsOf(
      [...header, "root.group('forward', { fixtures({ layers }) { return layers({ early: ({ app }) => app.later }, { later: () => 1 }); } });"].join("\n")
    );
    expect(messages.join("\n")).toContain(
      "fixture early reads a fixture that its layer cannot see: a layer reads the fixtures the node inherits and those of the layers above it"
    );
  });

  it("names a name used in two layers", () => {
    const messages = diagnosticsOf([...header, "root.group('twice', { fixtures({ layers }) { return layers({ one: () => 1 }, { one: () => 2 }); } });"].join("\n"));
    expect(messages.join("\n")).toContain("fixture one is declared in two layers of this node: pick another name");
  });

  it("names an override that narrows a scope, and says what the scope is", () => {
    const messages = diagnosticsOf(
      [...header, "root.group('narrow', { fixtures({ override }) { return { db: override(() => 1, { scope: 'scenario' }) }; } });"].join("\n")
    );
    expect(messages.join("\n")).toContain("fixture db is worker-scoped: override(...) may widen the scope, never narrow it");
  });

  it("is silent about layers that read upwards, an override widened, and a plain object", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "backOffice.module('fine', {",
        "  fixtures({ layers, override }) {",
        "    return layers({ db: override(() => connect('x'), { scope: 'worker' }) }, { repo: ({ app }) => app.db });",
        "  },",
        "});",
        // An override widens to the run scope when what it holds is data (D-155).
        "const flags = root.group('flags', { fixtures({ fixture }) { return { flags: fixture(() => ({ on: true }), { scope: 'worker' }) }; } });",
        "flags.module('widened', {",
        "  fixtures({ layers, override }) {",
        "    return layers({ flags: override(() => ({ on: false }), { scope: 'run' }) }, { repo: ({ app }) => app.flags });",
        "  },",
        "});",
        "root.group('plain', { fixtures() { return { only: () => 1 }; } });",
        "import { connect } from './support';",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });
});

describe("what the compiler says about a run fixture's value (D-155)", () => {
  const header = ["import { fixture } from '@autometa/suite-tree';", "import { root } from './suite';"];

  it("names a function member of the value, and a class with methods", () => {
    const fn = diagnosticsOf([...header, "root.group('a', { fixtures() { return { cafe: fixture(() => ({ url: 'x', stop: () => undefined }), { scope: 'run' }) }; } });"].join("\n"));
    expect(fn.join("\n")).toContain("a function cannot be run data");
    const client = diagnosticsOf(
      [...header, "class Client { get(): string { return 'x'; } }", "root.group('b', { fixtures() { return { cafe: fixture(() => new Client(), { scope: 'run' }) }; } });"].join("\n")
    );
    expect(client.join("\n")).toContain("a function cannot be run data");
  });

  it("names a Map, and is silent about data and about every other scope", () => {
    const map = diagnosticsOf([...header, "root.group('c', { fixtures() { return { cafe: fixture(() => ({ byId: new Map<string, number>() }), { scope: 'run' }) }; } });"].join("\n"));
    expect(map.join("\n")).toContain("not run data");
    const fine = diagnosticsOf(
      [
        ...header,
        "class Client { get(): string { return 'x'; } }",
        "root.group('d', { fixtures() { return {",
        "  data: fixture(() => ({ url: 'x', at: new Date(), ids: [1, 2] }), { scope: 'run' }),",
        "  live: fixture(() => new Client(), { scope: 'worker' }),",
        "}; } });",
      ].join("\n")
    );
    expect(fine).toEqual([]);
  });
});

describe("what the compiler says about a node's mistakes in its fixtures and env (v1 review 7.5, 7.6)", () => {
  const header = ["import { defineEnv, override } from '@autometa/suite-tree';", "import { e } from '@autometa/env';", "import { root } from './suite';"];
  const inherited = "fixture db is inherited: replace it with override(...), returning a value assignable to the inherited one";

  it("names an unmarked override of an inherited fixture as the type the fixtures slot is checked against", () => {
    const messages = diagnosticsOf([...header, "root.group('unmarked', { fixtures: ({ fixture }) => ({ db: fixture(() => ({ name: 'x' })) }) });"].join("\n"));
    expect(messages).toHaveLength(1);
    // Not a property the declaration "is missing": the advice is what the compiler says the slot must be.
    expect(messages[0]).toContain(`is not assignable to type '"${inherited}"'`);
    expect(messages[0]).not.toContain("is missing in type");
  });

  it("says the same for a fixtures method, and for a node that also declares an env of its own", () => {
    const method = diagnosticsOf([...header, "root.group('method', { fixtures({ fixture }) { return { db: fixture(() => 1) }; } });"].join("\n"));
    expect(method).toHaveLength(1);
    expect(method[0]).toContain(`is not assignable to type '"${inherited}"'`);
    const withEnv = diagnosticsOf(
      [
        ...header,
        "root.group('with-env', {",
        "  env: () => ({ EXTRA: e.string().optional() }),",
        "  fixtures({ fixture }) { return { db: fixture(() => 1) }; },",
        "});",
      ].join("\n")
    );
    expect(withEnv).toHaveLength(1);
    expect(withEnv[0]).toContain(`is not assignable to type '"${inherited}"'`);
  });

  it("names the other fixture mistakes the same way", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "root.group('nothing', { fixtures() { return { absent: override(() => 1) }; } });",
        "root.group('reserved', { fixtures() { return { state: () => 1 }; } });",
      ].join("\n")
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain(`is not assignable to type '"fixture absent marks override(...) but nothing is inherited under that name"'`);
    expect(messages[1]).toContain(`is not assignable to type '"fixture state is a built-in name of the world: pick another name"'`);
  });

  it("is silent about a marked override beside an added fixture", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "root.group('fine', { fixtures({ override, fixture }) { return { db: override(({ app }) => app.db), added: fixture(() => 1) }; } });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });

  it("carries AM2521's advice when a group is given a schema that was not extended from its parent's", () => {
    const messages = diagnosticsOf([...header, "root.group('bad-env', { env: defineEnv({ PROBE_EXTRA: e.string().optional() }) });"].join("\n"));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("AM2521: this env is not built from its parent: write env: (parent) => ({ ... })");
    expect(messages[0]).toContain("parentEnv.extend((parent) => ({ ... }))");
  });

  it("says the same for a module", () => {
    const messages = diagnosticsOf(
      [...header, "root.group('parent', {}).module('bad-env', { env: defineEnv({ PROBE_EXTRA: e.string().optional() }) });"].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("AM2521: this env is not built from its parent: write env: (parent) => ({ ... })");
  });

  it("is silent about an env written as a function, one extended from the parent's schema, and none", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "import { rootEnv } from './suite';",
        "root.group('inline', { env: (parent) => ({ MODE: parent.MODE.narrow((mode): mode is 'ci' => mode === 'ci') }) });",
        "root.group('schema', { env: rootEnv.extend((parent) => ({ API_VERSION: parent.API_VERSION.default('v2') })) });",
        "root.group('none');",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });
});

describe("what the compiler says about step packs (slice 5)", () => {
  const header = [
    "import { defineStepPack, defineSuite, need, slot } from '@autometa/suite-tree';",
    "import { root, statusCode } from './suite';",
    "import { backOffice } from './groups/back-office/node';",
    "import { publicApi } from './groups/public-api/node';",
    "import type { Clock, HttpClient } from './support';",
    "const status = defineStepPack('http-status', { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient }>() } }, () => {});",
  ];

  it("names everything a node lacks, in one readable line", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const big = defineStepPack('big', { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient; app: { clock: Clock } }>() } }, () => {});",
        "defineSuite({}).group('bare', { use: [status] });",
        "defineSuite({}).group('missing-all', { use: [big] });",
      ].join("\n")
    );
    expect(messages.join("\n")).toContain('"step pack http-status needs http, statusCode, which this node does not provide"');
    // The names of the missing pieces come in the compiler's order: all of them, in one message.
    expect(messages.join("\n")).toMatch(/step pack big needs (?=.*app\.clock)(?=.*http)(?=.*statusCode)[a-zA-Z., ]+, which this node does not provide/);
  });

  it("is silent where the node provides what the pack needs, at the root, a group and a module", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "root.group('ok', { use: [status] }).module('ok', { use: [status] });",
        "backOffice.module('ok', { use: [status] });",
        "publicApi.module('ok', { use: [status] });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });

  it("names what an anchored pack needs from the node it is attached to", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const extras = defineStepPack(backOffice, 'admin-extras', ({ When }) => When('an admin step', () => {}));",
        "backOffice.module('below', { use: [extras] });",
        "publicApi.module('beside', { use: [extras] });",
      ].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("step pack admin-extras needs");
    expect(messages[0]).toContain("which this node does not provide");
  });

  it("refuses a register function that is asynchronous, which would leave the pack half-written", () => {
    const messages = diagnosticsOf(
      [...header, "defineStepPack('late', {}, async ({ Given }) => { Given('one', () => {}); });"].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("Promise<void>");
  });

  it("keeps a pack's state off the world: the pack's handlers and the node's steps cannot read it", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const withState = defineStepPack('with-state', { state: { order: slot<number>() } }, ({ When, state }) => {",
        "  When('in the pack', ({ state: onWorld }) => { state.order.set(1); void onWorld; });",
        "});",
        "root.group('g', { use: [withState] }).When('in the node', ({ state }) => { void state.order; });",
      ].join("\n")
    );
    expect(messages.some((message) => message.includes("Property 'state' does not exist on type"))).toBe(true);
    expect(messages.some((message) => message.includes("Property 'order' does not exist on type"))).toBe(true);
  });

  it("types a slot of the pack's state by what it was declared with, and leaves writing to the pack's own steps", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const withState = defineStepPack('with-state', { state: { order: slot<number>() } }, ({ When, state }) => {",
        "  When('in the pack', () => { state.order.set(1); state.order.set('text'); });",
        "});",
        "const n: number = withState.state.order.get();",
        "withState.state.order.set(2);",
      ].join("\n")
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain("Argument of type 'string' is not assignable to parameter of type 'number'");
    expect(messages[1]).toContain("Property 'set' does not exist on type 'ReadHandle<number>'");
  });
});

describe("a pack's need met by the node's own fixtures (D-71, D-75)", () => {
  const header = [
    "import { defineStepPack, defineSuite, need } from '@autometa/suite-tree';",
    "import type { Clock, HttpClient } from './support';",
    "declare const client: HttpClient;",
    "declare const clock: Clock;",
    // `fixture` puts a fixture on `app`, `packageFixture` at the top of the world: a pack asks for either by where it is.
    "const status = defineStepPack('http-status', { requires: { world: need<{ app: { http: HttpClient } }>() } }, () => {});",
    "const top = defineStepPack('top-http', { requires: { world: need<{ http: HttpClient }>() } }, () => {});",
    "const both = defineStepPack('both', { requires: { world: need<{ app: { http: HttpClient; clock: Clock } }>() } }, () => {});",
  ];

  it("counts a need provided by the node's own method-form fixtures as met, at a group, a module and the root", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const root = defineSuite({});",
        "root.group('own', { fixtures({ fixture }) { return { http: fixture(() => client) }; }, use: [status] });",
        "root.group('first', { use: [status], fixtures({ fixture }) { return { http: fixture(() => client) }; } })",
        "  .module('module', { fixtures({ fixture }) { return { clock: fixture(() => clock) }; }, use: [both] });",
        "root.group('package', { fixtures({ packageFixture }) { return { http: packageFixture(() => client) }; }, use: [top] });",
        "root.group('layered', {",
        "  fixtures({ layers }) { return layers({ http: () => client }, { clock: () => clock }); },",
        "  use: [both],",
        "});",
        "defineSuite({ fixtures({ fixture }) { return { http: fixture(() => client) }; }, use: [status] });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });

  it("still counts fixtures returned as a plain object, and fixtures inherited from above", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const root = defineSuite({ fixtures() { return { http: () => client }; } });",
        "root.group('plain', { fixtures() { return { clock: () => clock }; }, use: [both] });",
        "root.group('inherited', { use: [status] }).module('deeper', { use: [status] });",
        "const sibling = defineSuite({ fixtures({ fixture }) { return { http: fixture(() => client), clock: fixture(() => clock) }; } });",
        "sibling.group('inherited', { use: [both] });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });

  it("still fails where nothing provides the need, with or without a fixtures method", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "defineSuite({}).group('none', { use: [status] });",
        "defineSuite({}).group('other', { fixtures({ fixture }) { return { clock: fixture(() => clock) }; }, use: [status] });",
        "defineSuite({}).group('wrong-space', { fixtures({ fixture }) { return { http: fixture(() => client) }; }, use: [top] });",
      ].join("\n")
    );
    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain('"step pack http-status needs app.http, which this node does not provide"');
    expect(messages[1]).toContain('"step pack http-status needs app.http, which this node does not provide"');
    expect(messages[2]).toContain('"step pack top-http needs http, which this node does not provide"');
  });

  it("names only the keys that are still missing when the node provides part of the need", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "defineSuite({}).group('partial', { fixtures({ fixture }) { return { http: fixture(() => client) }; }, use: [both] });",
        "defineSuite({}).group('nothing', { use: [both] });",
      ].join("\n")
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('"step pack both needs app.clock, which this node does not provide"');
    expect(messages[0]).not.toContain("app.http, ");
    expect(messages[1]).toMatch(/step pack both needs (?=.*app\.clock)(?=.*app\.http)[a-zA-Z., ]+, which this node does not provide/);
  });
});

describe("a pack's need against fixtures returned as a dictionary type", () => {
  const header = [
    "import { defineStepPack, defineSuite, need } from '@autometa/suite-tree';",
    "import type { HttpClient } from './support';",
    "declare const client: HttpClient;",
    "const top = defineStepPack('top-http', { requires: { world: need<{ http: HttpClient }>() } }, () => {});",
    "const status = defineStepPack('http-status', { requires: { world: need<{ app: { http: HttpClient } }>() } }, () => {});",
  ];

  it("reports a need the dictionary does not provide, as it does for any other fixtures", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "defineSuite({}).group('dictionary', {",
        "  fixtures(): Record<string, () => number> { return {}; },",
        "  use: [top],",
        "});",
        "defineSuite({}).group('dictionary-app', {",
        "  fixtures(): Record<string, () => number> { return {}; },",
        "  use: [status],",
        "});",
      ].join("\n")
    );
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain('"step pack top-http needs http, which this node does not provide"');
    expect(messages[1]).toContain('"step pack http-status needs app.http, which this node does not provide"');
  });

  it("passes a dictionary that names the needed key beside the index signature, or one that inherits it, and still fails one that names another", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "type Provided = { [name: string]: () => HttpClient | number; http: () => HttpClient };",
        "defineSuite({}).group('named', {",
        "  fixtures(): Provided { return { http: () => client }; },",
        "  use: [status],",
        "});",
        "defineSuite({ fixtures({ fixture }) { return { http: fixture(() => client) }; } }).group('inherits', {",
        "  fixtures(): Record<string, () => number> { return {}; },",
        "  use: [status],",
        "});",
        "defineSuite({}).group('named-other', {",
        "  fixtures(): Provided & { clock: () => number } { return { http: () => client, clock: () => 1 }; },",
        "  use: [top],",
        "});",
      ].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('"step pack top-http needs http, which this node does not provide"');
  });
});

describe("what the compiler says about narrowing matchers (D-102)", () => {
  it("refuses an asynchronous check on a matcher that names a Narrowing, and says the verdict is required", () => {
    const messages = diagnosticsOf(
      [
        "import { defineMatcher } from '@autometa/suite-tree';",
        "import type { Narrowing } from '@autometa/suite-tree';",
        "interface Same extends Narrowing { readonly to: this['subject'] }",
        "defineMatcher<{ readonly status: number }, [], Same>({ check: async (actual) => ({ pass: actual.status === 200 }) });",
      ].join("\n")
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("Promise<");
    expect(messages[0]).toContain("required in type 'MatcherVerdict'");
  });
});

describe("the cost of type-checking a large suite", () => {
  const generated: string[] = [];
  afterAll(() => {
    for (const file of generated) {
      rmSync(file, { force: true });
    }
  });

  function measure(stepsPerModule: number, siblings = "0", packs = "0", brings = "0"): { diagnostics: string[]; instantiations: number } {
    const out = join(typeTests, "stress", `suite.gen.${stepsPerModule}.${siblings}.${packs}.${brings}.ts`);
    generated.push(out);
    execFileSync(process.execPath, [join(typeTests, "stress", "gen.mjs")], {
      env: { ...process.env, STEPS_PER_MODULE: String(stepsPerModule), SIBLINGS: siblings, PACKS: packs, BRINGS: brings, OUT: out },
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

  it("stays linear and under a budget when every group and module reads its siblings through layers (D-81)", () => {
    const small = measure(5, "1");
    const large = measure(10, "1");
    const control = measure(10, "control");
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    expect(control.diagnostics).toEqual([]);
    // Measured on TypeScript 5.9.3 when this was written: 581,906 instantiations for the layered suite against 507,034
    // for the same fixtures with no layering (1.15 times). The design's prototype measured 1.5 times on its stand-in
    // core. Another compiler version counts differently, so this leaves room.
    expect(large.instantiations - small.instantiations).toBeLessThan(200_000);
    expect(large.instantiations / control.instantiations).toBeLessThan(2.5);
  }, 240_000);

  it("stays linear and under a budget when a pack is attached to every group and another to every module (slice 5)", () => {
    const small = measure(5, "0", "1");
    const large = measure(10, "0", "1");
    const control = measure(10);
    expect(small.diagnostics).toEqual([]);
    expect(large.diagnostics).toEqual([]);
    // Measured on TypeScript 5.9.3 when this was written: small about 594,500 and large 626,146 instantiations with the packs
    // against 508,265 without (40 attachments: 10 groups with a pack that states its needs, 30 modules with a pack
    // anchored on the root, which is the dearer check because it compares the root's whole world). So the steps cost
    // about 31,600 for 150 more steps, the attachments about 117,900, and the whole is 1.23 times the suite without.
    // TypeScript 5.4.5 is not asserted here (this repo type-checks the tests with one compiler): by hand it counts
    // 2,402,830 against 1,305,102, 1.84 times, about 26,000 per anchored attachment. The bounds are about 1.5 to 2 times
    // the measured numbers, so an attachment check that grew by half would fail. Measured again when a pack's need could
    // be met by the node's own `fixtures` (the check became two branches): 177,740 instantiations over the control before,
    // 181,683 after (2% more), so that bound is 200,000. Measured once more when the default of `F` became a brand (so that a dictionary
    // a `fixtures` method returns is checked): 192,462 (6% more than 181,683), still under 200,000. Measured again when an
    // anchored pack's need left out `ensure` and `is` (`AnchorNeed`, D-75): 129,939 over the control (small 687,777 and large
    // 722,057 against 592,118 without), where the same suite measured 190,192 before that change. The steps and layers
    // measurements do not move. The bound stays at 200,000, and the ratio bound at 1.4. Measured again when a matcher could
    // narrow its subject (`Narrowing`, D-101): the packs figure stays at 129,939 over the control, the steps figure went from
    // 31,545 to 31,785 and the layers figure from 36,431 to 36,671 (one more conditional in `NodeMatchers`, under 1%).
    // Measured again when a facet's chain became one of either polarity (`FacetChain`, D-103): steps 31,785 to 31,848, layers
    // 36,671 to 36,734, packs 129,940 over the control. No bound changed. Measured again when a package fixture could bring
    // matchers and facets (D-101): none of the three figures moved, so a node without such a fixture pays nothing for it.
    // Measured again when a hook's options became checked key by key (`CheckHookOptions`, D-104): the stress suite registers no
    // hook with options and its figures move by 4 to 20 (packs 129,956 over the control); a hook that passes options costs about 95.
    // Measured again when the world gained `ready` (D-106): steps and layers do not move (31,848 and 36,734), packs 131,264 over
    // the control with `ready` left out of `AnchorNeed` (142,964 with it in). No bound changed.
    expect(large.instantiations - small.instantiations).toBeLessThan(60_000);
    expect(large.instantiations - control.instantiations).toBeLessThan(200_000);
    // Doubling the steps of a suite that carries packs must not double its cost: the packs' share is fixed.
    expect(large.instantiations / small.instantiations).toBeLessThan(1.15);
    expect(large.instantiations / control.instantiations).toBeLessThan(1.4);
  }, 240_000);

  it("costs little where the root's client brings matchers and a facet, and steps use them (D-101)", () => {
    const small = measure(5, "0", "0", "1");
    const large = measure(10, "0", "0", "1");
    const control = measure(10);
    const packs = measure(10, "0", "1", "1");
    for (const result of [small, large, control, packs]) {
      expect(result.diagnostics).toEqual([]);
    }
    // Measured on TypeScript 5.9.3 when this was written: the same suite with a root client that brings four matchers (one narrows
    // the reply by its status) and a facet, and one step in ten reading them (30 steps), against the suite with a plain client:
    // large 615,876 and control 598,508, 17,368 more for the whole 300-step suite, and the 150 steps between small and large
    // 46,518 against 31,785 (the 30 steps that use what is brought are dearer than the 270 that do not). With the packs of the
    // previous test on top: 746,050 against 615,876 without them, 130,174 over (the plain suite measures 129,939, so the fixture
    // adds 235 to the anchored-pack check) and 1.211 times. If one of these fails, diff the types against the design's prototype:
    // the cost can only come from `NodeMatchers`, the two `ExtendSpec` slots or the `own` keys, and the plain-suite figures of the
    // other tests must not move. Measured again when a brought facet kept its definition, so that the node checks its need as it
    // does a declared one's (`FacetMethods`): on a machine whose compiler counted the plain suite 1,790 lower than above, the
    // figures were 17,490 over the control before and 17,412 after, the packs 130,175 over before and 130,168 after (1.212 times
    // both). The check costs nothing the stress suite can see: the one brought facet needs nothing, and a need is a comparison of
    // two small objects.
    expect(large.instantiations - control.instantiations).toBeLessThan(30_000);
    expect(large.instantiations - small.instantiations).toBeLessThan(80_000);
    expect(packs.instantiations - large.instantiations).toBeLessThan(200_000);
    expect(packs.instantiations / large.instantiations).toBeLessThan(1.4);
  }, 240_000);
});
