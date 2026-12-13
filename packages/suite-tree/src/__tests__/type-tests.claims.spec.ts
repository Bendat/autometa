import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { compile, diagnosticsOf, options, typeTests } from "./type-tests-harness";

describe("the suite tree's type claims", () => {
  it("compile, and every @ts-expect-error is a real error", () => {
    const { options: compilerOptions, fileNames } = options();
    expect(fileNames.filter((file) => /t0\d-/.test(file))).toHaveLength(9);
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
        "import { adminApi } from './groups/admin-api/node';",
        "adminApi.module('conflict', { state: { targetEnvironment: slot<number>() } });",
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
        "import { adminApi } from './groups/admin-api/node';",
        "adminApi.module('same', { state: { targetEnvironment: slot<string>() } });",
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
