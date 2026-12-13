import { describe, expect, it } from "vitest";

import { diagnosticsOf } from "./type-tests-harness";

describe("what the compiler says about fixtures (slice 3)", () => {
  const header = [
    "import { root } from './suite';",
    "import { adminApi } from './groups/admin-api/node';",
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
        "adminApi.module('fine', {",
        "  fixtures({ layers, override }) {",
        "    return layers({ db: override(() => connect('x'), { scope: 'run' }) }, { repo: ({ app }) => app.db });",
        "  },",
        "});",
        "root.group('plain', { fixtures() { return { only: () => 1 }; } });",
        "import { connect } from './support';",
      ].join("\n")
    );
    expect(messages).toEqual([]);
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
