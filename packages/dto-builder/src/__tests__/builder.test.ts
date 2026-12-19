/* eslint-disable @typescript-eslint/no-non-null-assertion */
import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it, vi } from "vitest";

import { Builder } from "../index";

/** What `action` throws, which must be a diagnostic with this code and a message that starts with it. */
function thrownWith(code: string, action: () => unknown): DiagnosticError {
  let error: unknown;
  try {
    action();
  } catch (caught) {
    error = caught;
  }
  expect(isDiagnosticError(error), `a diagnostic, got ${String(error)}`).toBe(true);
  const diagnostic = error as DiagnosticError;
  expect(diagnostic.code).toBe(code);
  expect(diagnostic.message.startsWith(`${code}: `)).toBe(true);
  expect(diagnostic.detail).toBe(diagnostic.message.slice(code.length + 2));
  return diagnostic;
}

interface Order {
  id: number;
  customer: string;
  status: "open" | "paid";
  source: { db: string; table: string; pos: number };
  lines: { sku: string; qty: number }[];
  tags: string[];
  placedAt: Date;
  note?: string;
}

let lastId = 0;
const nextOrderId = () => ++lastId;

class OrderBuilder extends Builder.of<Order>({
  id: () => nextOrderId(),
  customer: "Ada",
  status: "open",
  source: { db: "cafe", table: "orders", pos: 0 },
  lines: [{ sku: "tea", qty: 1 }],
  tags: [],
  placedAt: new Date("2026-01-01T00:00:00.000Z"),
}) {
  paid() {
    return this.with({ status: "paid" });
  }
  rush() {
    return this.edit((order) => {
      order.tags.push("rush");
    });
  }
  line(sku: string, qty = 1) {
    return this.edit((order) => {
      order.lines.push({ sku, qty });
    });
  }
}

describe("Builder.of", () => {
  describe("defaults", () => {
    it("builds the whole default value", () => {
      const order = new OrderBuilder().build();
      expect(order).toEqual({
        id: expect.any(Number),
        customer: "Ada",
        status: "open",
        source: { db: "cafe", table: "orders", pos: 0 },
        lines: [{ sku: "tea", qty: 1 }],
        tags: [],
        placedAt: new Date("2026-01-01T00:00:00.000Z"),
      });
    });

    it("gives every builder its own copy of a value default", () => {
      const first = new OrderBuilder().build();
      first.lines.push({ sku: "scone", qty: 2 });
      first.source.pos = 9;
      first.placedAt.setFullYear(2030);
      const second = new OrderBuilder().build();
      expect(second.lines).toEqual([{ sku: "tea", qty: 1 }]);
      expect(second.source.pos).toBe(0);
      expect(second.placedAt.getFullYear()).toBe(2026);
    });

    it("keeps the defaults it was given, even when the object is changed afterwards", () => {
      const defaults = { name: "Ada", tags: ["a"] };
      const Named = Builder.of<{ name: string; tags: string[] }>(defaults);
      defaults.name = "changed";
      defaults.tags.push("b");
      expect(new Named().build()).toEqual({ name: "Ada", tags: ["a"] });
    });

    it("leaves an optional field out when no default gives it", () => {
      expect("note" in new OrderBuilder().build()).toBe(false);
      const Noted = Builder.of<Order>({ ...defaultsOf(), note: "hello" });
      expect(new Noted().build().note).toBe("hello");
    });

    it("runs a supplier once per builder, not once per build", () => {
      const supplier = vi.fn(() => ({ n: 1 }));
      const Counted = Builder.of<{ value: { n: number } }>({ value: supplier });
      expect(supplier).not.toHaveBeenCalled();
      const builder = new Counted();
      expect(supplier).toHaveBeenCalledTimes(1);
      builder.build();
      builder.build();
      expect(supplier).toHaveBeenCalledTimes(1);
    });

    it("gives each builder a fresh supplier value, such as a new id", () => {
      const a = new OrderBuilder().build().id;
      const b = new OrderBuilder().build().id;
      expect(a).not.toBe(b);
      const builder = new OrderBuilder();
      expect(builder.build().id).toBe(builder.build().id);
    });

    it("keeps the supplied value through with and edit, without running the supplier again", () => {
      const supplier = vi.fn(() => 7);
      const Seven = Builder.of<{ id: number; label: string }>({ id: supplier, label: "a" });
      const builder = new Seven().with({ label: "b" }).edit((draft) => {
        draft.label = "c";
      });
      expect(supplier).toHaveBeenCalledTimes(1);
      expect(builder.build()).toEqual({ id: 7, label: "c" });
    });

    it("does not run the supplier of a field the seed gives", () => {
      const supplier = vi.fn(() => 7);
      const Seven = Builder.of<{ id: number; label: string }>({ id: supplier, label: "a" });
      expect(new Seven({ id: 1 }).build()).toEqual({ id: 1, label: "a" });
      expect(supplier).not.toHaveBeenCalled();
      new Seven({ label: "b" });
      expect(supplier).toHaveBeenCalledTimes(1);
    });

    it("copies what a supplier returns, so a shared object is not shared between builds", () => {
      const shared = { n: 1 };
      const Shared = Builder.of<{ value: { n: number } }>({ value: () => shared });
      const built = new Shared().build();
      built.value.n = 2;
      expect(shared.n).toBe(1);
      expect(new Shared().build().value.n).toBe(1);
    });
  });

  describe("a derived builder is rebuilt from its whole state", () => {
    interface Noted {
      id: number;
      note?: string;
      tags: string[];
    }

    it("keeps an optional defaulted field deleted in edit", () => {
      const Defaulted = Builder.of<Noted>({ id: 1, note: "default", tags: [] });
      const edited = new Defaulted().edit((draft) => {
        delete draft.note;
      });
      expect("note" in edited.build()).toBe(false);
      // still deleted through later with and edit calls
      expect("note" in edited.with({ id: 2 }).build()).toBe(false);
      expect("note" in edited.edit((draft) => draft.tags.push("x")).build()).toBe(false);
      expect(edited.with({ note: "back" }).build().note).toBe("back");
    });

    it("keeps an optional field set to undefined by with", () => {
      const Defaulted = Builder.of<Noted>({ id: 1, note: "default", tags: [] });
      const built = new Defaulted().with({ note: undefined } as never).build();
      expect(built.note).toBeUndefined();
      expect("note" in built).toBe(true);
    });

    it("runs a supplier once across with and edit chains", () => {
      const supplier = vi.fn(() => 5);
      const Counted = Builder.of<{ id: number; tags: string[] }>({ id: supplier, tags: [] });
      class CountedBuilder extends Counted {
        tagged(tag: string) {
          return this.edit((draft) => {
            draft.tags.push(tag);
          });
        }
      }
      const chain = new CountedBuilder()
        .with({ tags: ["a"] })
        .tagged("b")
        .with({})
        .tagged("c");
      chain.with({ tags: [] }).edit(() => undefined);
      expect(supplier).toHaveBeenCalledTimes(1);
      expect(chain.build()).toEqual({ id: 5, tags: ["a", "b", "c"] });
    });

    it("keeps the subclass, and its methods, on every derived builder", () => {
      class Plain extends Builder.of<{ n: number }>({ n: 1 }) {
        next() {
          return this.with({ n: 2 });
        }
      }
      const derived = new Plain()
        .with({ n: 5 })
        .edit(() => undefined)
        .next();
      expect(derived).toBeInstanceOf(Plain);
      expect(derived.constructor).toBe(Plain);
      expect(derived.build().n).toBe(2);
    });

    it("runs a subclass constructor for each derived builder, which must forward its argument", () => {
      let created = 0;
      class Counting extends Builder.of<{ n: number }>({ n: 1 }) {
        constructor(seed?: { n?: number }) {
          super(seed);
          created += 1;
        }
      }
      const built = new Counting().with({ n: 2 }).edit((draft) => {
        draft.n = 3;
      });
      expect(built.build().n).toBe(3);
      expect(created).toBe(3);
    });

    it("AM3206: refuses a subclass constructor that does not forward its argument", () => {
      class Dropping extends Builder.of<{ n: number }>({ n: 1 }) {
        constructor() {
          super();
        }
      }
      const builder = new Dropping();
      expect(builder.build().n).toBe(1);
      expect(thrownWith("AM3206", () => builder.with({ n: 2 })).detail).toMatch(
        /Dropping.*constructor.*super/s
      );
      thrownWith("AM3206", () => builder.edit(() => undefined));
    });

    it("works with a private method on the subclass, on derived builders", () => {
      class Private extends Builder.of<{ n: number }>({ n: 1 }) {
        #twice(n: number) {
          return n * 2;
        }
        doubled() {
          return this.edit((draft) => {
            draft.n = this.#twice(draft.n);
          });
        }
        label() {
          return `n=${this.#twice(this.build().n)}`;
        }
      }
      const derived = new Private()
        .with({ n: 5 })
        .doubled()
        .edit((draft) => {
          draft.n += 1;
        });
      expect(derived.build().n).toBe(11);
      expect(derived.label()).toBe("n=22");
      expect(derived.with({ n: 1 }).doubled().build().n).toBe(2);
    });

    it("hands the state to the right builder when a constructor builds another one first", () => {
      class Inner extends Builder.of<{ label: string }>({ label: "inner" }) {}
      let inner: Inner | undefined;
      class Outer extends Builder.of<{ n: number }>({ n: 1 }) {
        constructor(seed?: { n?: number }) {
          inner = new Inner();
          super(seed);
        }
      }
      const derived = new Outer().with({ n: 4 });
      expect(derived.build()).toEqual({ n: 4 });
      expect(inner!.build()).toEqual({ label: "inner" });
      expect(new Outer({ n: 7 }).with({ n: 8 }).build()).toEqual({ n: 8 });
      expect(inner!.build()).toEqual({ label: "inner" });
    });
  });

  describe("any field name", () => {
    interface Payload {
      n: number;
      value?: number;
    }
    const parsed = (): Payload => JSON.parse('{"__proto__":{"value":1},"n":2}') as Payload;
    const own = (value: object, key: string) =>
      Object.getOwnPropertyDescriptor(value, key)?.value as unknown;

    it("keeps an own __proto__ field in the defaults, the seed, with, edit and build", () => {
      const ProtoBuilder = Builder.of<Payload>(parsed() as never);
      const built = new ProtoBuilder().build();
      expect(own(built, "__proto__")).toEqual({ value: 1 });
      expect(Object.getPrototypeOf(built)).toBe(Object.prototype);
      expect(built.value).toBeUndefined();

      const Plain = Builder.of<Payload>({ n: 0 });
      const seeded = new Plain(parsed()).build();
      expect(own(seeded, "__proto__")).toEqual({ value: 1 });
      expect(seeded.n).toBe(2);
      expect(Object.getPrototypeOf(seeded)).toBe(Object.prototype);

      const overridden = new Plain().with(parsed()).build();
      expect(own(overridden, "__proto__")).toEqual({ value: 1 });
      const kept = new ProtoBuilder()
        .with({ n: 9 })
        .edit((draft) => {
          draft.n += 1;
        })
        .build();
      expect(own(kept, "__proto__")).toEqual({ value: 1 });
      expect(kept.n).toBe(10);
      expect(Object.getPrototypeOf(kept)).toBe(Object.prototype);
    });

    it("keeps an own __proto__ field a supplier makes", () => {
      const defaults = JSON.parse('{"n":1}') as Record<string, unknown>;
      Object.defineProperty(defaults, "__proto__", {
        value: () => ({ value: 3 }),
        enumerable: true,
        configurable: true,
        writable: true,
      });
      const Supplied = Builder.of<Payload>(defaults as never);
      const built = new Supplied().with({ n: 4 }).build();
      expect(own(built, "__proto__")).toEqual({ value: 3 });
      expect(Object.getPrototypeOf(built)).toBe(Object.prototype);
      expect(built.n).toBe(4);
    });
  });

  describe("references shared between fields", () => {
    it("keeps a reference to the root in the defaults, and in a seed", () => {
      interface Ring {
        name: string;
        self?: unknown;
        list?: unknown[];
      }
      const defaults: Ring = { name: "root" };
      defaults.self = defaults;
      defaults.list = [defaults];
      const FromDefaults = Builder.of<Ring>(defaults);
      for (const builder of [new FromDefaults(), new FromDefaults().with({ name: "x" })]) {
        const built = builder.build() as { self: unknown; list: unknown[] };
        expect(built.self).toBe(built);
        expect(built.list[0]).toBe(built);
      }

      const Plain = Builder.of<Ring>({ name: "plain" });
      const seed: Ring = { name: "seeded" };
      seed.self = seed;
      const seeded = new Plain(seed).build() as { name: string; self: unknown };
      expect(seeded.self).toBe(seeded);
      expect(seeded.name).toBe("seeded");
      expect(seeded).not.toBe(seed);

      const override: Ring = { name: "over" };
      override.self = override;
      const withBuilt = new Plain().with(override).build() as { self: unknown };
      expect(withBuilt.self).toBe(withBuilt);
    });

    it("keeps a reference from a field to the root through with()", () => {
      const Node = Builder.of<{ name: string; self?: unknown }>({ name: "root" });
      const linked = new Node().edit((d) => {
        d.self = d;
      });
      for (const next of [
        linked.with({}),
        linked.with({ name: "other" }),
        linked.edit(() => undefined),
      ]) {
        const built = next.build() as { name: string; self: unknown };
        expect(built.self).toBe(built);
      }
      expect(linked.with({ name: "other" }).build().name).toBe("other");
    });

    it("are kept between default fields: a Map keyed by an object in another field", () => {
      interface Keyed {
        key: { id: number };
        values: Map<{ id: number }, string>;
      }
      const key = { id: 1 };
      const KeyedBuilder = Builder.of<Keyed>({ key, values: new Map([[key, "v"]]) });
      const built = new KeyedBuilder().build();
      expect(built.values.get(built.key)).toBe("v");
      const derived = new KeyedBuilder().with({ key: built.key, values: built.values }).build();
      expect(derived.values.get(derived.key)).toBe("v");
      const edited = new KeyedBuilder()
        .edit((draft) => {
          draft.values.set(draft.key, "w");
        })
        .build();
      expect(edited.values.get(edited.key)).toBe("w");
      expect(edited.values.size).toBe(1);
    });

    it("are kept between a typed array view and its buffer", () => {
      interface Binary {
        buffer: ArrayBuffer;
        view: Uint8Array;
      }
      const buffer = new ArrayBuffer(4);
      const BinaryBuilder = Builder.of<Binary>({ buffer, view: new Uint8Array(buffer) });
      const check = (value: Binary) => {
        expect(value.view.buffer).toBe(value.buffer);
        value.view[0] = 9;
        expect(new Uint8Array(value.buffer)[0]).toBe(9);
      };
      check(new BinaryBuilder().build());
      check(new BinaryBuilder().with({}).build());
      check(
        new BinaryBuilder()
          .edit((draft) => {
            draft.view[1] = 2;
          })
          .build()
      );
    });

    it("are kept between a seed field and the default fields it does not replace", () => {
      interface Pair {
        a: { n: number };
        b: { n: number };
      }
      const shared = { n: 1 };
      const PairBuilder = Builder.of<Pair>({ a: shared, b: shared });
      const built = new PairBuilder().build();
      expect(built.a).toBe(built.b);
    });
  });

  describe("the seed", () => {
    it("is laid over the defaults", () => {
      const order = new OrderBuilder({ id: 41, customer: "Grace" }).build();
      expect(order.id).toBe(41);
      expect(order.customer).toBe("Grace");
      expect(order.status).toBe("open");
    });

    it("is copied: changing the seed afterwards does not change the builder", () => {
      const seed = { lines: [{ sku: "mocha", qty: 1 }] };
      const builder = new OrderBuilder(seed);
      seed.lines.push({ sku: "scone", qty: 1 });
      expect(builder.build().lines).toEqual([{ sku: "mocha", qty: 1 }]);
    });

    it("starts from an existing object", () => {
      const existing = new OrderBuilder().rush().build();
      expect(new OrderBuilder(existing).paid().build()).toEqual({ ...existing, status: "paid" });
    });
  });

  describe("with", () => {
    it("overrides fields shallowly", () => {
      const order = new OrderBuilder()
        .with({ customer: "Grace", source: { db: "x", table: "y", pos: 5 } })
        .build();
      expect(order.customer).toBe("Grace");
      expect(order.source).toEqual({ db: "x", table: "y", pos: 5 });
    });

    it("replaces a nested object or array whole", () => {
      const order = new OrderBuilder().with({ lines: [{ sku: "mocha", qty: 3 }] }).build();
      expect(order.lines).toEqual([{ sku: "mocha", qty: 3 }]);
      const partial = new OrderBuilder().with({ source: { pos: 2 } as Order["source"] }).build();
      expect(partial.source).toEqual({ pos: 2 });
    });

    it("returns a new builder and leaves the one it was called on unchanged", () => {
      const base = new OrderBuilder();
      const grace = base.with({ customer: "Grace" });
      expect(grace).not.toBe(base);
      expect(base.build().customer).toBe("Ada");
      expect(grace.build().customer).toBe("Grace");
    });

    it("copies what it is given", () => {
      const lines = [{ sku: "mocha", qty: 1 }];
      const builder = new OrderBuilder().with({ lines });
      lines.push({ sku: "scone", qty: 1 });
      expect(builder.build().lines).toEqual([{ sku: "mocha", qty: 1 }]);
    });

    it("takes a typed table row", () => {
      const rows: { customer: string; status: "open" | "paid" }[] = [
        { customer: "Lin", status: "paid" },
        { customer: "Max", status: "open" },
      ];
      const orders = rows.map((row) => new OrderBuilder().with(row).build());
      expect(orders.map((order) => [order.customer, order.status])).toEqual([
        ["Lin", "paid"],
        ["Max", "open"],
      ]);
    });
  });

  describe("edit", () => {
    it("changes nested fields and arrays on a copy", () => {
      const order = new OrderBuilder()
        .edit((draft) => {
          draft.source.pos = 99;
          draft.lines[0]!.qty = 3;
          draft.lines.push({ sku: "scone", qty: 2 });
          draft.placedAt.setFullYear(2030);
        })
        .build();
      expect(order.source.pos).toBe(99);
      expect(order.lines).toEqual([
        { sku: "tea", qty: 3 },
        { sku: "scone", qty: 2 },
      ]);
      expect(order.placedAt.getFullYear()).toBe(2030);
    });

    it("leaves the builder it was called on unchanged", () => {
      const base = new OrderBuilder();
      const edited = base.edit((draft) => {
        draft.tags.push("rush");
        draft.source.pos = 4;
      });
      expect(edited).not.toBe(base);
      expect(base.build().tags).toEqual([]);
      expect(base.build().source.pos).toBe(0);
      expect(edited.build().tags).toEqual(["rush"]);
    });

    it("hands the callback a draft, not the builder's own state", () => {
      const base = new OrderBuilder();
      let kept: Order | undefined;
      base.edit((draft) => {
        kept = draft as Order;
      });
      kept!.tags.push("late");
      expect(base.build().tags).toEqual([]);
    });

    it("ignores what the callback returns", () => {
      const order = new OrderBuilder()
        .edit((draft) => {
          draft.customer = "Grace";
          return { customer: "Someone else" } as never;
        })
        .build();
      expect(order.customer).toBe("Grace");
    });

    it("can delete an optional field", () => {
      const order = new OrderBuilder({ note: "n" })
        .edit((draft) => {
          delete draft.note;
        })
        .build();
      expect("note" in order).toBe(false);
    });

    it("leaves the builder usable when the callback throws", () => {
      const base = new OrderBuilder();
      expect(() =>
        base.edit((draft) => {
          draft.customer = "Grace";
          throw new Error("no");
        })
      ).toThrow("no");
      expect(base.build().customer).toBe("Ada");
    });
  });

  describe("build", () => {
    it("returns the value synchronously, not a promise", () => {
      const order = new OrderBuilder().build();
      expect(order).not.toBeInstanceOf(Promise);
      expect((order as unknown as { then?: unknown }).then).toBeUndefined();
    });

    it("returns a fresh copy each call", () => {
      const builder = new OrderBuilder();
      const first = builder.build();
      const second = builder.build();
      expect(first).toEqual(second);
      expect(first).not.toBe(second);
      expect(first.lines).not.toBe(second.lines);
      first.lines.push({ sku: "scone", qty: 1 });
      first.placedAt.setFullYear(2030);
      expect(builder.build().lines).toEqual([{ sku: "tea", qty: 1 }]);
      expect(builder.build().placedAt.getFullYear()).toBe(2026);
    });

    it("returns plain data, not a builder or a class instance", () => {
      const order = new OrderBuilder().build();
      expect(Object.getPrototypeOf(order)).toBe(Object.prototype);
    });

    it("keeps Dates, Maps and Sets", () => {
      const Rich = Builder.of<{ at: Date; byId: Map<string, { n: number }>; seen: Set<string> }>({
        at: new Date(5),
        byId: new Map([["a", { n: 1 }]]),
        seen: new Set(["x"]),
      });
      const built = new Rich()
        .edit((draft) => {
          draft.byId.get("a")!.n = 2;
          draft.seen.add("y");
        })
        .build();
      expect(built.at).toEqual(new Date(5));
      expect(built.byId.get("a")).toEqual({ n: 2 });
      expect([...built.seen]).toEqual(["x", "y"]);
      expect(new Rich().build().byId.get("a")).toEqual({ n: 1 });
    });
  });

  describe("values structuredClone keeps", () => {
    interface Rich {
      at: Date;
      byId: Map<string, { n: number }>;
      seen: Set<string>;
      pattern: RegExp;
      bytes: Uint8Array;
      buffer: ArrayBuffer;
      big: bigint;
      nothing: null;
      readonlyList: readonly { readonly n: number }[];
    }
    const RichBuilder = Builder.of<Rich>({
      at: new Date(5),
      byId: new Map([["a", { n: 1 }]]),
      seen: new Set(["x"]),
      pattern: /x/u,
      bytes: new Uint8Array([1, 2]),
      buffer: new ArrayBuffer(2),
      big: 10n,
      nothing: null,
      readonlyList: [{ n: 1 }],
    });

    it("survive build, with and edit as the same kinds of value", () => {
      const checks = (value: Rich) => {
        expect(value.at).toBeInstanceOf(Date);
        expect(value.byId).toBeInstanceOf(Map);
        expect(value.seen).toBeInstanceOf(Set);
        expect(value.pattern).toBeInstanceOf(RegExp);
        expect(value.bytes).toBeInstanceOf(Uint8Array);
        expect(value.buffer).toBeInstanceOf(ArrayBuffer);
        expect(value.big).toBe(10n);
        expect(value.nothing).toBeNull();
      };
      const built = new RichBuilder().build();
      checks(built);
      checks(new RichBuilder().with({ readonlyList: [{ n: 2 }] }).build());
      checks(new RichBuilder().edit(() => undefined).build());
      expect(built.at.getTime()).toBe(5);
      expect([...built.bytes]).toEqual([1, 2]);
    });

    it("can be replaced by with and changed by edit, on a copy", () => {
      const base = new RichBuilder();
      const next = base
        .with({ at: new Date(9) })
        .edit((draft) => {
          draft.byId.set("b", { n: 2 });
          draft.seen.delete("x");
          draft.bytes[0] = 7;
        })
        .build();
      expect(next.at.getTime()).toBe(9);
      expect([...next.byId.keys()]).toEqual(["a", "b"]);
      expect(next.seen.size).toBe(0);
      expect(next.bytes[0]).toBe(7);
      const untouched = base.build();
      expect(untouched.at.getTime()).toBe(5);
      expect([...untouched.byId.keys()]).toEqual(["a"]);
      expect(untouched.seen.has("x")).toBe(true);
      expect(untouched.bytes[0]).toBe(1);
    });
  });

  describe("a type the suite does not own", () => {
    interface LibraryCharge {
      readonly id: string;
      readonly amount: { readonly value: number; readonly currency: "EUR" | "GBP" };
      readonly refunds: readonly { readonly id: string; readonly value: number }[];
      readonly metadata?: Readonly<Record<string, string>>;
    }
    class ChargeBuilder extends Builder.of<LibraryCharge>({
      id: () => "ch_1",
      amount: { value: 450, currency: "EUR" },
      refunds: [],
    }) {
      refunded(value: number) {
        return this.edit((charge) => {
          charge.refunds.push({ id: "re_1", value });
        });
      }
    }

    it("is changed through the draft, whatever the library marks readonly", () => {
      const charge = new ChargeBuilder()
        .with({ metadata: { table: "4" } })
        .refunded(100)
        .edit((draft) => {
          draft.amount.value = 500;
          draft.metadata!["order"] = "7";
        })
        .build();
      expect(charge).toEqual({
        id: "ch_1",
        amount: { value: 500, currency: "EUR" },
        refunds: [{ id: "re_1", value: 100 }],
        metadata: { table: "4", order: "7" },
      });
    });
  });

  describe("a discriminated union", () => {
    interface Circle {
      kind: "circle";
      radius: number;
    }
    interface Rectangle {
      kind: "rectangle";
      width: number;
      height: number;
    }
    type Shape = Circle | Rectangle;
    class ShapeBuilder extends Builder.of<Shape>({ kind: "circle", radius: 1 }) {
      larger() {
        return this.edit((shape) => {
          if (shape.kind === "circle") shape.radius *= 2;
        });
      }
    }

    it("builds the branch the defaults pick, and a variant narrows on the discriminant", () => {
      expect(new ShapeBuilder().build()).toEqual({ kind: "circle", radius: 1 });
      expect(new ShapeBuilder().larger().build()).toEqual({ kind: "circle", radius: 2 });
    });

    it("keeps the default branch's fields when a seed or an override names the other branch", () => {
      // Documented awkwardness: the state is the defaults laid over by the seed, so a switch is not
      // clean. One builder per branch is.
      expect(new ShapeBuilder({ kind: "rectangle", width: 2, height: 3 }).build()).toEqual({
        kind: "rectangle",
        radius: 1,
        width: 2,
        height: 3,
      });
      expect(new ShapeBuilder().with({ kind: "rectangle" }).build()).toEqual({
        kind: "rectangle",
        radius: 1,
      });
    });

    it("is clean with one builder per branch", () => {
      const Rect = Builder.of<Rectangle>({ kind: "rectangle", width: 1, height: 1 });
      expect(new Rect().with({ width: 4 }).build()).toEqual({
        kind: "rectangle",
        width: 4,
        height: 1,
      });
    });
  });

  describe("subclasses", () => {
    it("keep their type and methods through with, edit and the variants", () => {
      const builder = new OrderBuilder().with({ customer: "Grace" }).paid().rush().line("scone", 2);
      expect(builder).toBeInstanceOf(OrderBuilder);
      expect(new OrderBuilder().edit(() => undefined)).toBeInstanceOf(OrderBuilder);
      expect(builder.build()).toMatchObject({
        customer: "Grace",
        status: "paid",
        tags: ["rush"],
        lines: [
          { sku: "tea", qty: 1 },
          { sku: "scone", qty: 2 },
        ],
      });
    });

    it("compose without touching the builder they start from", () => {
      const base = new OrderBuilder();
      base.paid().rush();
      expect(base.build().status).toBe("open");
      expect(base.build().tags).toEqual([]);
    });

    it("give a builder no members named after the contract's fields", () => {
      const builder = new OrderBuilder() as unknown as Record<string, unknown>;
      expect(builder.customer).toBeUndefined();
      expect(Object.keys(builder)).toEqual([]);
    });

    it("work with fields named defaults, set and build", () => {
      interface Clashing {
        defaults: string;
        set: number;
        build: boolean;
        edit: { with: string };
      }
      class ClashingBuilder extends Builder.of<Clashing>({
        defaults: "d",
        set: 1,
        build: true,
        edit: { with: "w" },
      }) {}
      const value = new ClashingBuilder()
        .with({ build: false, defaults: "x" })
        .edit((draft) => {
          draft.edit.with = "changed";
        })
        .build();
      expect(value).toEqual({ defaults: "x", set: 1, build: false, edit: { with: "changed" } });
    });

    it("may name a variant method after a contract field", () => {
      class FlagBuilder extends Builder.of<{ paid: boolean }>({ paid: false }) {
        paid() {
          return this.with({ paid: true });
        }
      }
      const value = new FlagBuilder().paid().build();
      expect(value.paid).toBe(true);
      expect(new FlagBuilder().build().paid).toBe(false);
    });

    it("may declare a constructor that passes the seed on", () => {
      class Forwarding extends Builder.of<{ n: number }>({ n: 1 }) {
        constructor(seed?: { n?: number }) {
          super(seed);
        }
        double() {
          return this.edit((draft) => {
            draft.n *= 2;
          });
        }
      }
      expect(new Forwarding({ n: 4 }).double().double().build().n).toBe(16);
    });

    it("refuse an instance field: with and edit say what to do instead", () => {
      class Fielded extends Builder.of<{ n: number }>({ n: 1 }) {
        readonly label = "x";
      }
      const builder = new Fielded();
      expect(thrownWith("AM3205", () => builder.with({ n: 2 })).detail).toMatch(
        /Fielded.*instance field.*label.*methods only/s
      );
      thrownWith("AM3205", () => builder.edit(() => undefined));
      expect(builder.build()).toEqual({ n: 1 });
    });

    it("builders of the same defaults are separate classes", () => {
      const a = Builder.of<{ n: number }>({ n: 1 });
      const b = Builder.of<{ n: number }>({ n: 2 });
      expect(new a().build().n).toBe(1);
      expect(new b().build().n).toBe(2);
    });
  });

  describe("shared memory", () => {
    interface Frame {
      label: string;
      data?: unknown;
      nested?: { samples: unknown };
    }

    it("AM3203: refuses a SharedArrayBuffer in the defaults, naming the path", () => {
      const error = thrownWith("AM3203", () =>
        Builder.of<Frame>({
          label: "f",
          nested: { samples: new Uint8Array(new SharedArrayBuffer(4)) },
        })
      );
      expect(error.detail).toMatch(/field "nested\.samples"/);
      expect(error.detail).toMatch(/shared memory/);
    });

    it("AM3204: refuses it in a seed, an override and an edit", () => {
      const Plain = Builder.of<Frame>({ label: "f" });
      const shared = new SharedArrayBuffer(4);
      expect(thrownWith("AM3204", () => new Plain({ data: shared })).detail).toMatch(
        /field "data".*shared memory/s
      );
      expect(thrownWith("AM3204", () => new Plain().with({ data: [shared] })).detail).toMatch(
        /field "data\[0\]"/
      );
      const error = thrownWith("AM3204", () =>
        new Plain().edit((draft) => {
          draft.data = new Map([["k", new Int16Array(shared)]]);
        })
      );
      expect(error.detail).toMatch(/field "data/);
    });

    it("builds a Map keyed by a null-prototype object", () => {
      const key = Object.create(null) as object;
      const Plain = Builder.of<Frame>({ label: "f", data: new Map([[key, 1]]) });
      const built = new Plain().with({ label: "g" }).build().data as Map<object, number>;
      expect([...built.values()]).toEqual([1]);
      const shared = new SharedArrayBuffer(4);
      expect(
        thrownWith("AM3204", () => new Plain().with({ data: new Map([[key, shared]]) })).detail
      ).toMatch(/field "data\.get\(<object key>\)"/);
    });

    it("still copies an ordinary ArrayBuffer and typed array", () => {
      const Plain = Builder.of<Frame>({ label: "f", data: new Uint8Array([1, 2]) });
      const built = new Plain().build().data as Uint8Array;
      expect([...built]).toEqual([1, 2]);
    });
  });

  describe("one plain-data rule, walked as structuredClone walks", () => {
    interface Slot {
      label: string;
      data?: unknown;
    }
    const Plain = Builder.of<Slot>({ label: "slot" });
    const sharedView = () => new Uint8Array(new SharedArrayBuffer(1));

    it("AM3203/AM3204: refuses shared memory hidden in an Error's cause, naming the path", () => {
      const failure = () => new Error("outer", { cause: sharedView() });
      const declared = thrownWith("AM3203", () => Builder.of<Slot>({ label: "x", data: failure() }));
      expect(declared.detail).toMatch(/field "data\.cause".*shared memory/s);
      expect(
        thrownWith("AM3204", () => new Plain({ data: failure() })).detail
      ).toMatch(/field "data\.cause"/);
      expect(
        thrownWith("AM3204", () => new Plain().with({ data: failure() })).detail
      ).toMatch(/field "data\.cause"/);
      expect(
        thrownWith("AM3204", () =>
          new Plain().edit((draft) => {
            draft.data = failure();
          })
        ).detail
      ).toMatch(/field "data\.cause"/);
    });

    it("follows nested causes", () => {
      const nested = new Error("a", {
        cause: new Error("b", { cause: new Error("c", { cause: new SharedArrayBuffer(1) }) }),
      });
      expect(thrownWith("AM3204", () => new Plain({ data: nested })).detail).toMatch(
        /field "data\.cause\.cause\.cause"/
      );
    });

    it("walks an Error held by a Map value, a Map key, a Set and an array", () => {
      const failure = () => new Error("x", { cause: sharedView() });
      expect(
        thrownWith("AM3204", () => new Plain({ data: new Map([["k", failure()]]) })).detail
      ).toMatch(/field "data\.get\(k\)\.cause"/);
      expect(
        thrownWith("AM3204", () => new Plain({ data: new Map([[failure(), 1]]) })).detail
      ).toMatch(/field "data\.key\.cause"/);
      expect(thrownWith("AM3204", () => new Plain({ data: new Set([failure()]) })).detail).toMatch(
        /field "data\.item\.cause"/
      );
      expect(thrownWith("AM3204", () => new Plain({ data: [1, failure()] })).detail).toMatch(
        /field "data\[1\]\.cause"/
      );
    });

    it("refuses a function or a symbol held as a cause", () => {
      const withFunction = new Error("x", { cause: () => undefined });
      expect(thrownWith("AM3204", () => new Plain({ data: withFunction })).detail).toMatch(
        /field "data\.cause".*function/s
      );
      const withSymbol = new Error("x", { cause: Symbol("why") });
      expect(thrownWith("AM3204", () => new Plain({ data: withSymbol })).detail).toMatch(
        /field "data\.cause".*symbol/s
      );
    });

    it("refuses a function or a symbol in any container, naming the path", () => {
      const callback = () => undefined;
      expect(
        thrownWith("AM3204", () => new Plain({ data: { rows: [{ callback }] } })).detail
      ).toMatch(/field "data\.rows\[0\]\.callback".*function/s);
      expect(
        thrownWith("AM3204", () => new Plain({ data: new Map([["k", Symbol("s")]]) })).detail
      ).toMatch(/field "data\.get\(k\)".*symbol/s);
      expect(
        thrownWith("AM3204", () => new Plain({ data: new Set([callback]) })).detail
      ).toMatch(/field "data\.item".*function/s);
    });

    it("refuses an object structuredClone cannot copy, such as a Promise or a WeakMap", () => {
      expect(
        thrownWith("AM3204", () => new Plain({ data: { later: Promise.resolve(1) } })).detail
      ).toMatch(/field "data\.later".*Promise/s);
      expect(
        thrownWith("AM3204", () => new Plain({ data: new Map([["k", new WeakMap()]]) })).detail
      ).toMatch(/field "data\.get\(k\)".*WeakMap/s);
    });

    it("refuses a DataView over shared memory and keeps one over an ordinary buffer", () => {
      const shared = new DataView(new SharedArrayBuffer(2));
      expect(thrownWith("AM3204", () => new Plain({ data: { view: shared } })).detail).toMatch(
        /field "data\.view".*shared memory/s
      );
      const view = new DataView(new ArrayBuffer(2));
      view.setUint8(0, 7);
      const built = new Plain({ data: view }).with({ label: "again" }).build().data as DataView;
      expect(built).toBeInstanceOf(DataView);
      expect(built.getUint8(0)).toBe(7);
      expect(built).not.toBe(view);
    });

    it("keeps an Error's message, name, stack and cause through build, with and edit", () => {
      const inner = new RangeError("inner");
      const failure = new TypeError("outer", { cause: inner });
      const stack = failure.stack;
      const check = (value: unknown) => {
        const error = value as Error;
        expect(error).toBeInstanceOf(TypeError);
        expect(error).not.toBe(failure);
        expect(error.message).toBe("outer");
        expect(error.name).toBe("TypeError");
        expect(error.stack).toBe(stack);
        expect(error.cause).toBeInstanceOf(RangeError);
        expect(error.cause).not.toBe(inner);
        expect((error.cause as Error).message).toBe("inner");
      };
      const builder = new Plain({ data: failure });
      check(builder.build().data);
      check(builder.with({ label: "again" }).build().data);
      check(builder.edit((draft) => void (draft.label = "edited")).build().data);
    });

    it("keeps a Map holding an Error, and a cause that is plain data", () => {
      const cause = { code: 7, at: new Date(3), tags: new Set(["a"]) };
      const built = new Plain({ data: new Map([["k", new Error("x", { cause })]]) }).build()
        .data as Map<string, Error>;
      expect(built.get("k")?.cause).toEqual(cause);
      expect(built.get("k")?.cause).not.toBe(cause);
    });

    it("does not walk what structuredClone does not copy: an Error's own fields and accessors", () => {
      const failure = new Error("x") as Error & { handler?: () => void };
      failure.handler = () => undefined;
      Object.defineProperty(failure, "cause", { get: () => sharedView() });
      const built = new Plain({ data: failure }).build().data as typeof failure;
      expect(built.message).toBe("x");
      expect(built.handler).toBeUndefined();
    });

    it("keeps a reference from an Error's cause to the root", () => {
      interface Looped {
        name: string;
        failure?: Error;
      }
      const seed: Looped = { name: "loop" };
      seed.failure = new Error("x", { cause: seed });
      const built = new (Builder.of<Looped>({ name: "d" }))(seed).build();
      expect(built.failure?.cause).toBe(built);
      const again = new (Builder.of<Looped>({ name: "d" }))(seed).with({ name: "w" }).build();
      expect(again.failure?.cause).toBe(again);
    });
  });

  describe("values that cannot be copied", () => {
    it("AM3203: is refused when the defaults are declared, naming the field", () => {
      const error = thrownWith("AM3203", () =>
        Builder.of<{ name: string; nested: { callback: () => void } }>({
          name: "n",
          nested: { callback: () => undefined },
        } as never)
      );
      expect(error.detail).toMatch(/plain data.*field "nested\.callback".*function/s);
    });

    it("AM3204: is refused when a supplier returns one, naming the field", () => {
      const Bad = Builder.of<{ ok: number; handler: () => void }>({
        ok: 1,
        handler: () => () => undefined,
      } as never);
      expect(thrownWith("AM3204", () => new Bad()).detail).toMatch(/plain data.*field "handler"/s);
    });

    it("AM3204: is refused in a seed and in an override", () => {
      const callback = () => undefined;
      expect(
        thrownWith("AM3204", () => new OrderBuilder({ note: callback } as never)).detail
      ).toMatch(/field "note"/);
      expect(
        thrownWith("AM3204", () => new OrderBuilder().with({ note: callback } as never)).detail
      ).toMatch(/field "note"/);
    });

    it("AM3204: is refused in an edit", () => {
      const error = thrownWith("AM3204", () =>
        new OrderBuilder().edit((draft) => {
          (draft as unknown as { note: unknown }).note = Symbol("x");
        })
      );
      expect(error.detail).toMatch(/field "note"/);
    });

    it("is a DiagnosticError that is not a TypeError", () => {
      const error = thrownWith("AM3204", () => new OrderBuilder({ note: () => 1 } as never));
      expect(error).toBeInstanceOf(DiagnosticError);
      expect(error).not.toBeInstanceOf(TypeError);
    });
  });

  describe("a generic shape is a factory function", () => {
    interface Change<Row> {
      op: "c" | "u" | "d";
      before: Row | null;
      after: Row | null;
      ts_ms: number;
    }

    function changeOf<Row extends object>(row: Row) {
      class ChangeEvent extends Builder.of<Change<Row>>({
        op: "c",
        before: null,
        after: row,
        ts_ms: () => Date.now(),
      }) {
        updatedFrom(before: Row) {
          return this.with({ op: "u", before });
        }
        /** A delete carries the record in `before`. */
        deleted() {
          return this.edit((change) => {
            change.op = "d";
            change.before = change.after;
            change.after = null;
          });
        }
      }
      return new ChangeEvent();
    }

    it("builds for any row type", () => {
      const created = changeOf({ sku: "tea", qty: 1 }).build();
      expect(created).toEqual({
        op: "c",
        before: null,
        after: { sku: "tea", qty: 1 },
        ts_ms: expect.any(Number),
      });
      const deleted = changeOf({ id: 1 }).deleted().build();
      expect(deleted).toMatchObject({ op: "d", before: { id: 1 }, after: null });
      const updated = changeOf({ n: 2 }).updatedFrom({ n: 1 }).build();
      expect(updated).toMatchObject({ op: "u", before: { n: 1 }, after: { n: 2 } });
    });

    it("AM3203: refuses a row with a function field, which the compiler cannot see in a generic", () => {
      const error = thrownWith("AM3203", () =>
        changeOf({ id: 1, onDone: () => undefined } as { id: number })
      );
      expect(error.detail).toMatch(/plain data.*field "after\.onDone".*function/s);
    });

    it("gives each call its own defaults and its own timestamp supplier", () => {
      const a = changeOf({ n: 1 });
      const b = changeOf({ n: 1 });
      expect(a.constructor).not.toBe(b.constructor);
      expect(a.with({ op: "d" }).build().op).toBe("d");
      expect(b.build().op).toBe("c");
    });
  });
});

function defaultsOf() {
  return {
    id: 1,
    customer: "Ada",
    status: "open" as const,
    source: { db: "cafe", table: "orders", pos: 0 },
    lines: [{ sku: "tea", qty: 1 }],
    tags: [],
    placedAt: new Date(0),
  };
}

describe("Builder.of builds one object", () => {
  it("AM3207: refuses an array as the defaults, and suggests a list of builders", () => {
    const error = thrownWith("AM3207", () => Builder.of([1, 2] as never));
    expect(error.message).toMatch(/builds one object/);
    expect(error.message).toMatch(/array/);
    expect(error.message).toMatch(/factory|builders/);
  });

  it("AM3207: refuses defaults that are not a plain object", () => {
    thrownWith("AM3207", () => Builder.of(new Map([["a", 1]]) as never));
    thrownWith("AM3207", () => Builder.of(new Date() as never));
    thrownWith("AM3207", () => Builder.of((() => ({})) as never));
    thrownWith("AM3207", () => Builder.of("text" as never));
    thrownWith("AM3207", () => Builder.of(null as never));
    thrownWith("AM3207", () => Builder.of(undefined as never));
    class Holder {
      id = 1;
    }
    thrownWith("AM3207", () => Builder.of(new Holder() as never));
  });

  it("still takes a plain object, a null-prototype object and a parsed object", () => {
    const bare = Object.assign(Object.create(null) as object, { n: 1 }) as { n: number };
    expect(new (Builder.of<{ n: number }>(bare))().build()).toEqual({ n: 1 });
    expect(new (Builder.of<{ n: number }>(JSON.parse('{"n":2}')))().build()).toEqual({ n: 2 });
  });

  it("a list of data is a list of builders", () => {
    const Row = Builder.of<{ n: number }>({ n: 1 });
    const rows = [1, 2, 3].map((n) => new Row().with({ n }).build());
    expect(rows.map((r) => r.n)).toEqual([1, 2, 3]);
  });
});
