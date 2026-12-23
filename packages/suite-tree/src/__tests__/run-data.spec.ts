/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SuiteTreeError, defineSuite, getRegistry, readNode, resetRegistry } from "../index";
import type { NodeMeta, StepRegistration } from "../registry";
import { createTreeEnvironment } from "../executor";
import { firstNonData } from "../run-data";
import { endEpoch, epochOf } from "../fixture-runtime";

/**
 * A run fixture's value is data (D-155): built once, checked when the factory resolves, frozen, and the same value for
 * every reader. Anything that is not data is AM2535 at set-up, whoever reads the fixture.
 */

interface Built {
  readonly steps: readonly { readonly handler: (world: unknown, ...args: unknown[]) => unknown }[];
  readonly hooks: readonly { readonly handler: (context: { world: unknown }) => unknown }[];
}

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

const build = (node: unknown): Built => {
  const meta = readNode(node) as NodeMeta;
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: getRegistry().registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: getRegistry().registrations.filter((entry) => entry.kind === "hook") as never,
  }) as unknown as Built;
};

const failure = async (run: () => unknown): Promise<SuiteTreeError> => {
  try {
    await run();
  } catch (error) {
    return error as SuiteTreeError;
  }
  throw new Error("expected a failure");
};

/** A root with one run fixture `cafe` made by `factory`, and a step that hands what it reads to `seen`. */
const cafe = (factory: (world: any) => unknown, seen: unknown[] = []) => {
  const root = defineSuite({ fixtures: ({ fixture }: any) => ({ cafe: fixture(factory, { scope: "run" }) }) } as never);
  root.Given("a cafe", ({ app }: any) => { seen.push(app.cafe); });
  return { root, seen, read: () => build(root).steps[0]?.handler({}) };
};

class CafeClient {
  get(path: string): string { return `/cafe${path}`; }
}
class Address {
  constructor(readonly host: string, readonly port: number) {}
}

beforeEach(() => resetRegistry());
afterEach(async () => {
  await endEpoch(epochOf()).catch(() => undefined);
});

describe("a run fixture's value that is data", () => {
  it("is what the factory returned: strings, numbers, booleans, bigint, null, undefined, dates, bytes, arrays and plain objects", async () => {
    const at = new Date(0);
    const bytes = new Uint8Array([1, 2]);
    const { read, seen } = cafe(() => ({
      url: "http://127.0.0.1:4010", port: 4010, open: true, big: 10n, none: null, nothing: undefined,
      seeded: [{ id: 1, at }], bytes, bare: Object.assign(Object.create(null), { a: 1 }),
    }));
    await read();
    const value = seen[0] as any;
    expect(value).toMatchObject({ url: "http://127.0.0.1:4010", port: 4010, open: true, big: 10n, none: null });
    expect(value.seeded[0].at).toBe(at);
    expect(value.bytes).toBe(bytes);
    expect(Object.getPrototypeOf(value.bare)).toBeNull();
    expect(value.bare.a).toBe(1);
  });

  it("may be a bare primitive, or the value of an asynchronous factory", async () => {
    const one = cafe(() => "licence");
    await one.read();
    expect(one.seen).toEqual(["licence"]);
    resetRegistry();
    const two = cafe(async () => { await Promise.resolve(); return { port: 4010 }; });
    await two.read();
    expect(two.seen).toEqual([{ port: 4010 }]);
  });

  it("is built once and is the same object for every reader", async () => {
    let built = 0;
    const { root, seen } = cafe(() => ({ n: (built += 1) }));
    await build(root).steps[0]?.handler({});
    await build(root).steps[0]?.handler({});
    expect(built).toBe(1);
    expect(seen[0]).toBe(seen[1]);
  });

  it("may be an object with no prototype, as Object.create(null) and a regular expression's groups make one", async () => {
    const { read, seen } = cafe(() => /(?<port>\d+)/u.exec("4010")?.groups);
    await read();
    const value = seen[0] as Record<string, unknown>;
    expect(Object.getPrototypeOf(value)).toBeNull();
    expect(value["port"]).toBe("4010");
    expect(Object.isFrozen(value)).toBe(true);
  });

  it("may share one object twice, which is not a cycle", async () => {
    const shared = { id: 1 };
    const { read, seen } = cafe(() => ({ a: shared, b: shared }));
    await read();
    expect((seen[0] as any).a).toBe((seen[0] as any).b);
  });
});

describe("a run fixture's value is frozen, deeply", () => {
  it("throws a TypeError at the line that writes to it, in an object, an array and a nested object", async () => {
    const { read, seen } = cafe(() => ({ url: "x", ids: [1, 2], nested: { deep: { token: "t" } } }));
    await read();
    const value = seen[0] as any;
    expect(Object.isFrozen(value)).toBe(true);
    expect(() => { value.url = "y"; }).toThrow(TypeError);
    expect(() => { value.ids.push(3); }).toThrow(TypeError);
    expect(() => { value.nested.deep.token = "u"; }).toThrow(TypeError);
    expect(() => { value.added = 1; }).toThrow(TypeError);
  });

  it("freezes every Date, however the factory left it, and leaves bytes alone, which cannot be frozen", async () => {
    const { read, seen } = cafe(() => ({
      dates: [new Date(0), Object.freeze(new Date(0)), Object.seal(new Date(0)), Object.preventExtensions(new Date(0))],
      bytes: new Uint8Array([1]),
    }));
    await read();
    const value = seen[0] as any;
    expect(value.dates.map((at: Date) => Object.isFrozen(at))).toEqual([true, true, true, true]);
    expect(() => { value.dates[0].note = "x"; }).toThrow(TypeError);
    expect(() => { value.bytes[0] = 2; }).not.toThrow();
  });

  it("is the value AfterRun and the fixture's cleanup see", async () => {
    const root = defineSuite({
      fixtures: ({ fixture }: any) => ({
        cafe: fixture(({ cleanup }: any) => { const value = { port: 4010 }; cleanup.add("cafe", () => { atCleanup.push(value); }); return value; }, { scope: "run" }),
      }),
    } as never);
    const atCleanup: unknown[] = [];
    const atAfterRun: unknown[] = [];
    root.Given("a cafe", ({ app }: any) => { atStep = app.cafe; });
    root.AfterRun(({ app }: any) => { atAfterRun.push(app.cafe); });
    let atStep: unknown;
    const feature = build(root);
    await feature.steps[0]?.handler({});
    await feature.hooks[0]?.handler({ world: {} });
    await endEpoch(epochOf());
    expect(atAfterRun[0]).toBe(atStep);
    expect(atCleanup[0]).toBe(atStep);
    expect(Object.isFrozen(atStep)).toBe(true);
  });
});

describe("a run fixture's value that is not data (AM2535)", () => {
  const refused = async (value: unknown): Promise<SuiteTreeError> => failure(() => cafe(() => value).read());

  it("names the path of a class instance, and says to build the live object in a worker fixture", async () => {
    const error = await refused({ client: new CafeClient() });
    expect(error.code).toBe("AM2535");
    expect(error.message).toContain('The run fixture "cafe" of "root" returned something that is not data');
    expect(error.message).toContain("cafe.client is a CafeClient (a class instance)");
    expect(error.message).toContain('{ scope: "worker" }');
    expect(error.message).toContain("cleanup");
    expect(error.message).toContain("/reference/error-codes#am2535");
  });

  it("says 'an' before a vowel, and names a class instance even when it has only fields (types cannot see it)", async () => {
    const error = await refused({ listen: new Address("127.0.0.1", 4010) });
    expect(error.message).toContain("cafe.listen is an Address (a class instance)");
  });

  it("names a function, in an object and as the whole value", async () => {
    expect((await refused({ url: "x", stop: () => undefined })).message).toContain("cafe.stop is a function");
    expect((await refused(() => 1)).message).toContain("cafe is a function");
  });

  it("names a path through arrays and objects", async () => {
    const error = await refused({ pages: [{ id: 1 }, { id: 2, open() { return 1; } }] });
    expect(error.message).toContain("cafe.pages[1].open is a function");
  });

  it("refuses a Map, a Set, a promise and an Error as class instances", async () => {
    expect((await refused({ byId: new Map() })).message).toContain("cafe.byId is a Map (a class instance)");
    expect((await refused({ ids: new Set() })).message).toContain("cafe.ids is a Set (a class instance)");
    const pending = Promise.resolve(1);
    expect((await refused({ later: pending })).message).toContain("cafe.later is a Promise (a class instance)");
    expect((await refused({ error: new Error("x") })).message).toContain("cafe.error is an Error (a class instance)");
  });

  it("refuses a symbol, a symbol key, a getter and a setter", async () => {
    expect((await refused({ tag: Symbol("x") })).message).toContain("cafe.tag is a symbol");
    expect((await refused({ [Symbol("k")]: 1 })).message).toContain("cafe has a symbol key");
    expect((await refused({ get url() { return "x"; } })).message).toContain("cafe.url is a getter or setter");
    expect((await refused({ set url(_: string) { /* nothing */ } })).message).toContain("cafe.url is a getter or setter");
  });

  it("checks an array's own properties without calling its getters: an accessor element, an extra property, a subclass", async () => {
    let counter = 0;
    const accessor: unknown[] = [];
    Object.defineProperty(accessor, 0, { get: () => ({ id: ++counter }), enumerable: true, configurable: true });
    expect((await refused({ pages: accessor })).message).toContain("cafe.pages[0] is a getter or setter");
    expect(counter).toBe(0);
    expect((await refused({ pages: Object.assign([1], { close() { return 1; } }) })).message).toContain(
      "cafe.pages.close is a property of an array that is not an element",
    );
    expect((await refused({ pages: Object.assign([1], { note: "x" }) })).message).toContain(
      "cafe.pages.note is a property of an array that is not an element",
    );
    const tagged: unknown[] = [1];
    (tagged as unknown as Record<symbol, unknown>)[Symbol("k")] = 1;
    expect((await refused({ pages: tagged })).message).toContain("cafe.pages has a symbol key");
    class Pages extends Array<number> {}
    expect((await refused({ pages: Pages.from([1]) })).message).toContain("cafe.pages is a Pages (a class instance)");
  });

  it("refuses a Date or bytes that carry properties of their own, or are subclasses", async () => {
    const decorated = Object.assign(new Uint8Array([1]), { client: { close: () => 1 } });
    expect((await refused({ bytes: decorated })).message).toContain("cafe.bytes.client is a property of a Uint8Array that is not an element");
    expect((await refused({ at: Object.assign(new Date(0), { note: "x" }) })).message).toContain("cafe.at.note is a property of a Date");
    class Stamp extends Date {}
    expect((await refused({ at: new Stamp(0) })).message).toContain("cafe.at is a Stamp (a class instance)");
    class Bytes extends Uint8Array {}
    expect((await refused({ bytes: new Bytes(1) })).message).toContain("cafe.bytes is a Bytes (a class instance)");
  });

  // A value must be the same with one worker and with several, so what a copy to a worker would drop or change is refused
  // in one process too.
  it("refuses a non-enumerable property of an object or an array, which a copy drops", async () => {
    const hidden = Object.defineProperty({}, "token", { value: "abc" });
    expect((await refused(hidden)).message).toContain("cafe.token is a non-enumerable property");
    expect((await refused({ login: hidden })).message).toContain("cafe.login.token is a non-enumerable property");
    const pages = Object.defineProperty([1, 2], 1, { enumerable: false });
    expect((await refused({ pages })).message).toContain("cafe.pages[1] is a non-enumerable property");
  });

  it("refuses bytes that are a view of part of a buffer, or of memory a copy would not keep", async () => {
    const whole = new Uint8Array([1, 2, 3, 4]);
    expect((await refused({ bytes: whole.subarray(1, 3) })).message).toContain("cafe.bytes is a view of part of a larger buffer");
    expect((await refused({ bytes: new Uint8Array(new ArrayBuffer(8), 0, 4) })).message).toContain(
      "cafe.bytes is a view of part of a larger buffer",
    );
    expect((await refused({ bytes: new Uint8Array(new SharedArrayBuffer(2)) })).message).toContain(
      "cafe.bytes is a view of shared memory",
    );
    const resizable = new (ArrayBuffer as unknown as new (length: number, options: object) => ArrayBuffer)(2, { maxByteLength: 8 });
    expect((await refused({ bytes: new Uint8Array(resizable) })).message).toContain("cafe.bytes is a view of a resizable buffer");
  });

  it("refuses bytes that were sealed or made non-extensible, which a copy undoes", async () => {
    expect((await refused({ bytes: Object.preventExtensions(new Uint8Array([1])) })).message).toContain(
      "cafe.bytes is a Uint8Array that is not extensible",
    );
    expect((await refused({ bytes: Object.seal(new Uint8Array(0)) })).message).toContain("cafe.bytes is a Uint8Array that is not extensible");
  });

  it("refuses a Proxy before any of its traps run, since a Proxy cannot be copied", async () => {
    let trapped = 0;
    const proxy = new Proxy({ a: 1 }, { getPrototypeOf: (target) => { trapped += 1; return Reflect.getPrototypeOf(target); } });
    expect(firstNonData({ config: proxy }, "cafe")).toBe("cafe.config is a Proxy");
    expect(trapped).toBe(0);
    expect((await refused({ pages: new Proxy([1], {}) })).message).toContain("cafe.pages is a Proxy");
  });

  it("takes bytes that are a whole buffer of their own, however they were made", () => {
    for (const bytes of [new TextEncoder().encode("abc"), new Uint8Array(0), new Uint8Array(new ArrayBuffer(3))]) {
      expect(firstNonData({ bytes }, "cafe")).toBeUndefined();
    }
  });

  it("checks an object shared many times once, so a value built from shared parts is checked quickly", () => {
    let value: unknown = { id: 1 };
    for (let level = 0; level < 24; level += 1) {
      value = { left: value, right: value };
    }
    const started = performance.now();
    expect(firstNonData(value, "cafe")).toBeUndefined();
    expect(performance.now() - started).toBeLessThan(200);
  });

  it("refuses an object that contains itself", async () => {
    const loop: Record<string, unknown> = { name: "loop" };
    loop["self"] = loop;
    expect((await refused(loop)).message).toContain("cafe.self refers back to an object above it");
  });

  it("refuses a value an asynchronous factory resolves to", async () => {
    const error = await failure(() => cafe(async () => ({ client: new CafeClient() })).read());
    expect(error.code).toBe("AM2535");
  });

  it("is the fixture's failure: every reader gets the same one, and the factory ran once", async () => {
    let built = 0;
    const { root } = cafe(() => { built += 1; return { client: new CafeClient() }; });
    const first = await failure(() => build(root).steps[0]?.handler({}));
    const second = await failure(() => build(root).steps[0]?.handler({}));
    expect(first.code).toBe("AM2535");
    expect(second).toBe(first);
    expect(built).toBe(1);
  });

  it("still ends what the factory opened with cleanup.add", async () => {
    const log: string[] = [];
    const run = cafe(({ cleanup }: any) => { cleanup.add("server", () => { log.push("server down"); }); return { server: new CafeClient() }; });
    await failure(() => run.read());
    await endEpoch(epochOf());
    expect(log).toEqual(["server down"]);
  });

  it("applies to an override and a package fixture of the run scope", async () => {
    const root = defineSuite({
      fixtures: ({ fixture }: any) => ({ cafe: fixture(() => ({ port: 1 }), { scope: "run" }) }),
    } as never);
    const child = root.group("shop", {
      fixtures: ({ override }: any) => ({ cafe: override(() => ({ client: new CafeClient() }), { scope: "run" }) }),
    } as never);
    child.Given("a cafe", ({ app }: any) => void app.cafe);
    expect((await failure(() => build(child).steps[0]?.handler({}))).code).toBe("AM2535");

    resetRegistry();
    const pkg = defineSuite({ fixtures: ({ packageFixture }: any) => ({ cafe: packageFixture(() => new CafeClient(), { scope: "run" }) }) } as never);
    pkg.Given("a cafe", ({ cafe: value }: any) => void value);
    expect((await failure(() => build(pkg).steps[0]?.handler({}))).code).toBe("AM2535");
  });

  it("applies to an override that names no scope, when the fixture it replaces is a run fixture", async () => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ cafe: fixture(() => ({ port: 1 }), { scope: "run" }) }) } as never);
    const child = root.group("shop", { fixtures: ({ override }: any) => ({ cafe: override(() => new CafeClient()) }) } as never);
    child.Given("a cafe", ({ app }: any) => void app.cafe);
    expect((await failure(() => build(child).steps[0]?.handler({}))).code).toBe("AM2535");
  });
});

describe("a fixture of a narrower scope may still hold live objects", () => {
  it.each(["worker", "feature", "scenario"] as const)("%s", async (scope) => {
    const root = defineSuite({ fixtures: ({ fixture }: any) => ({ client: fixture(() => new CafeClient(), { scope }) }) } as never);
    let read: unknown;
    root.Given("a client", ({ app }: any) => { read = app.client; });
    await build(root).steps[0]?.handler({});
    expect(read).toBeInstanceOf(CafeClient);
    expect(Object.isFrozen(read)).toBe(false);
  });
});
