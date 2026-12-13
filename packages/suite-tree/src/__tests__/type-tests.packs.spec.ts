import { describe, expect, it } from "vitest";

import { diagnosticsOf } from "./type-tests-harness";

describe("what the compiler says about step packs (slice 5)", () => {
  const header = [
    "import { defineStepPack, defineSuite, need, slot } from '@autometa/suite-tree';",
    "import { root, statusCode } from './suite';",
    "import { adminApi } from './groups/admin-api/node';",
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
        "adminApi.module('ok', { use: [status] });",
        "publicApi.module('ok', { use: [status] });",
      ].join("\n")
    );
    expect(messages).toEqual([]);
  });

  it("names what an anchored pack needs from the node it is attached to", () => {
    const messages = diagnosticsOf(
      [
        ...header,
        "const extras = defineStepPack(adminApi, 'admin-extras', ({ When }) => When('an admin step', () => {}));",
        "adminApi.module('below', { use: [extras] });",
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
