import { inspect } from "node:util";

import { describe, expect, it } from "vitest";

import { EnsureError, ensure, is } from "../index";

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(EnsureError);
    return (error as EnsureError).message;
  }
  throw new Error("expected the assertion to fail");
}

class Barista {
  public constructor(public readonly name: string) {}
}

describe("is.any", () => {
  it.each([
    ["String", String, "text", 5],
    ["Number", Number, 5, "5"],
    ["Boolean", Boolean, false, 0],
    ["BigInt", BigInt, 10n, 10],
    ["Symbol", Symbol, Symbol("s"), "s"],
    ["Function", Function, () => 1, {}],
    ["Object", Object, { a: 1 }, "a"],
    ["Array", Array, [1], { length: 1 }],
    ["Date", Date, new Date(0), "1970-01-01"],
    ["a class", Barista, new Barista("Sam"), { name: "Sam" }],
  ] as const)("%s: matches its own kind and rejects others", (_name, ctor, good, bad) => {
    ensure({ value: good }).toEqual({ value: is.any(ctor as never) });
    expect(() => ensure({ value: bad }).toEqual({ value: is.any(ctor as never) })).toThrow(
      EnsureError
    );
    ensure({ value: bad }).not.toEqual({ value: is.any(ctor as never) });
  });

  it("matches boxed primitives like Jest", () => {
    ensure({ value: new String("boxed") }).toEqual({ value: is.any(String) });
    ensure({ value: new Number(3) }).toEqual({ value: is.any(Number) });
  });

  it("matches inside arrays and nested objects", () => {
    ensure({ rows: [{ id: 1 }, { id: 2 }] }).toEqual({
      rows: [{ id: is.any(Number) }, { id: is.any(Number) }],
    });
    expect(() =>
      ensure({ rows: [{ id: 1 }, { id: "2" }] }).toEqual({
        rows: [{ id: is.any(Number) }, { id: is.any(Number) }],
      })
    ).toThrow(EnsureError);
  });

  it("rejects an undefined constructor with a clear message", () => {
    expect(() => is.any(undefined as never)).toThrow(/is\.any\(\) expects a constructor/);
  });

  it("prints as Any<Name>, and the diff keeps only the fields that really differ", () => {
    const message = messageOf(() =>
      ensure({ id: 7, name: "Sam" }).toEqual({ id: is.any(Number), name: "Alex" })
    );
    expect(message).toContain('Expected: {"id": Any<Number>, "name": "Alex"}');
    expect(message).toContain('    "id": Any<Number>,');
    expect(message).toMatch(/^- +"name": "Alex",$/m);
    expect(message).toMatch(/^\+ +"name": "Sam",$/m);
    // the matched field is mirrored into the received side, so it is not a +/- line
    expect(message).not.toMatch(/^[-+]\s+"id"/m);
  });

  it("names a class", () => {
    const message = messageOf(() => ensure({ who: 1 }).toEqual({ who: is.any(Barista) }));
    expect(message).toContain("Any<Barista>");
  });
});

describe("is.anything", () => {
  it.each([[0], [""], [false], [{}], [[]], [NaN]])("matches %j", (value) => {
    ensure({ value }).toEqual({ value: is.anything() });
  });

  it.each([[null], [undefined]])("rejects %s", (value) => {
    expect(() => ensure({ value }).toEqual({ value: is.anything() })).toThrow(EnsureError);
  });

  it("prints as Anything", () => {
    expect(messageOf(() => ensure({ value: null }).toEqual({ value: is.anything() }))).toContain(
      '"value": Anything'
    );
  });

  it("works inside arrays", () => {
    ensure([1, "a", {}]).toEqual([is.anything(), is.anything(), is.anything()]);
    expect(() => ensure([1, null]).toEqual([is.anything(), is.anything()])).toThrow(EnsureError);
  });
});

describe("is.objectContaining", () => {
  it("matches an object that has at least these properties", () => {
    ensure({ a: 1, b: 2, c: 3 }).toEqual(is.objectContaining({ a: 1, c: 3 }));
    ensure({ a: 1 }).toEqual(is.objectContaining({}));
  });

  it("rejects a missing property, a different value and a non-object", () => {
    expect(() => ensure({ a: 1 }).toEqual(is.objectContaining({ b: 1 }))).toThrow(EnsureError);
    expect(() => ensure({ a: 1 }).toEqual(is.objectContaining({ a: 2 }))).toThrow(EnsureError);
    expect(() => ensure(5).toEqual(is.objectContaining({ a: 1 }))).toThrow(EnsureError);
    expect(() => ensure(null).toEqual(is.objectContaining({ a: 1 }))).toThrow(EnsureError);
  });

  it("sees an own property whose value is undefined, and inherited properties", () => {
    ensure({ a: undefined }).toEqual(is.objectContaining({ a: undefined }));
    class Base {
      public inherited = 1;
    }
    ensure(new Base()).toEqual(is.objectContaining({ inherited: 1 }));
  });

  it("compares the sample's values by equality, and honours nested matcher values", () => {
    const actual = { user: { id: 3, name: "Sam", tags: ["a", "b"] }, ok: true };
    ensure(actual).toEqual({
      user: is.objectContaining({ id: is.any(Number), tags: is.arrayContaining(["b"]) }),
      ok: true,
    });
    // equality is deep: a partial nested object is not a match without its own is.objectContaining
    expect(() => ensure(actual).toEqual(is.objectContaining({ user: { id: 3 } }))).toThrow(
      EnsureError
    );
    ensure(actual).toEqual(is.objectContaining({ user: is.objectContaining({ id: 3 }) }));
  });

  it("works inside arrays (each item on its own)", () => {
    ensure([{ id: 1, x: 1 }, { id: 2, x: 2 }]).toEqual([
      is.objectContaining({ id: 1 }),
      is.objectContaining({ id: 2 }),
    ]);
    expect(() =>
      ensure([{ id: 1 }, { id: 3 }]).toEqual([
        is.objectContaining({ id: 1 }),
        is.objectContaining({ id: 2 }),
      ])
    ).toThrow(EnsureError);
  });

  it("rejects a non-object sample", () => {
    expect(() => is.objectContaining(5 as never)).toThrow(/provide an object/);
    expect(() => is.objectContaining(null as never)).toThrow(/provide an object/);
  });

  it("prints as ObjectContaining and diffs the differing keys", () => {
    const message = messageOf(() =>
      ensure({ totals: { cities: 3, regions: 1 } }).toEqual({
        totals: is.objectContaining({ cities: 1 }),
      })
    );
    expect(message).toContain('Expected: {"totals": ObjectContaining {"cities": 1}}');
    expect(message).toContain("-   \"totals\": ObjectContaining {");
  });
});

describe("is.arrayContaining", () => {
  it("matches an array with every sample item, in any order, with extras", () => {
    ensure([1, 2, 3]).toEqual(is.arrayContaining([3, 1]));
    ensure([1]).toEqual(is.arrayContaining([]));
    ensure([]).toEqual(is.arrayContaining([]));
  });

  it("rejects a missing item and a non-array", () => {
    expect(() => ensure([1, 2]).toEqual(is.arrayContaining([3]))).toThrow(EnsureError);
    expect(() => ensure("abc").toEqual(is.arrayContaining(["a"]))).toThrow(EnsureError);
    expect(() => ensure({ 0: "a" }).toEqual(is.arrayContaining(["a"]))).toThrow(EnsureError);
  });

  it("compares items by equality, so partial items need is.objectContaining", () => {
    const rows = [{ drink: "Flat White", shots: 2 }, { drink: "Mocha", shots: 1 }];
    expect(() => ensure(rows).toEqual(is.arrayContaining([{ drink: "Mocha" }]))).toThrow(
      EnsureError
    );
    ensure(rows).toEqual(is.arrayContaining([is.objectContaining({ drink: "Mocha" })]));
    ensure({ rows }).toMatchObject({
      rows: is.arrayContaining([is.objectContaining({ drink: "Flat White", shots: is.any(Number) })]),
    });
  });

  it("nests", () => {
    ensure([[1, 2], [3]]).toEqual(is.arrayContaining([is.arrayContaining([3])]));
    expect(() => ensure([[1, 2]]).toEqual(is.arrayContaining([is.arrayContaining([3])]))).toThrow(
      EnsureError
    );
  });

  it("rejects a non-array sample", () => {
    expect(() => is.arrayContaining("a" as never)).toThrow(/provide an array/);
  });

  it("prints as ArrayContaining", () => {
    const message = messageOf(() => ensure({ tags: ["a"] }).toEqual({ tags: is.arrayContaining(["b"]) }));
    expect(message).toContain('Expected: {"tags": ArrayContaining ["b"]}');
  });
});

describe("is.stringContaining", () => {
  it("matches a string with the substring", () => {
    ensure({ s: "flat white" }).toEqual({ s: is.stringContaining("white") });
    ensure({ s: "x" }).toEqual({ s: is.stringContaining("") });
  });

  it("rejects other strings and non-strings", () => {
    expect(() => ensure({ s: "flat" }).toEqual({ s: is.stringContaining("white") })).toThrow(
      EnsureError
    );
    expect(() => ensure({ s: 12 }).toEqual({ s: is.stringContaining("1") })).toThrow(EnsureError);
  });

  it("works inside arrays", () => {
    ensure(["alpha", "beta"]).toEqual([is.stringContaining("lph"), is.stringContaining("et")]);
    ensure(["alpha", "beta"]).toEqual(is.arrayContaining([is.stringContaining("et")]));
  });

  it("rejects a non-string sample and prints as StringContaining", () => {
    expect(() => is.stringContaining(5 as never)).toThrow(/expects a string/);
    expect(messageOf(() => ensure({ s: "a" }).toEqual({ s: is.stringContaining("b") }))).toContain(
      'StringContaining "b"'
    );
  });
});

describe("is.stringMatching", () => {
  it("matches a RegExp or a string pattern", () => {
    ensure({ id: "ord_123" }).toEqual({ id: is.stringMatching(/^ord_\d+$/) });
    ensure({ id: "ord_123" }).toEqual({ id: is.stringMatching("d_1") });
  });

  it("rejects non-matching strings and non-strings", () => {
    expect(() => ensure({ id: "x_1" }).toEqual({ id: is.stringMatching(/^ord_/) })).toThrow(
      EnsureError
    );
    expect(() => ensure({ id: 5 }).toEqual({ id: is.stringMatching(/5/) })).toThrow(EnsureError);
  });

  it("is not tripped by a global regular expression's lastIndex", () => {
    const pattern = is.stringMatching(/a/g);
    ensure(["a", "a", "a"]).toEqual([pattern, pattern, pattern]);
  });

  it("works nested and inside arrays", () => {
    ensure({ items: [{ sku: "A-1" }, { sku: "B-2" }] }).toMatchObject({
      items: [{ sku: is.stringMatching(/^A/) }, { sku: is.stringMatching(/^B/) }],
    });
  });

  it("rejects a bad sample and prints as StringMatching", () => {
    expect(() => is.stringMatching(5 as never)).toThrow(/string or a RegExp/);
    expect(messageOf(() => ensure({ id: "x" }).toEqual({ id: is.stringMatching(/^ord_/) }))).toContain(
      "StringMatching /^ord_/"
    );
  });
});

describe("is.closeTo", () => {
  it("matches within 10 ** -precision / 2, two digits by default", () => {
    ensure({ total: 4.504 }).toEqual({ total: is.closeTo(4.5) });
    ensure({ total: 4.5049 }).toEqual({ total: is.closeTo(4.5, 2) });
    ensure({ total: 4.54 }).toEqual({ total: is.closeTo(4.5, 1) });
    ensure({ n: Infinity }).toEqual({ n: is.closeTo(Infinity) });
    ensure({ n: -Infinity }).toEqual({ n: is.closeTo(-Infinity) });
  });

  it("rejects numbers too far away, other infinities and non-numbers", () => {
    expect(() => ensure({ total: 4.51 }).toEqual({ total: is.closeTo(4.5, 2) })).toThrow(EnsureError);
    expect(() => ensure({ n: Infinity }).toEqual({ n: is.closeTo(-Infinity) })).toThrow(EnsureError);
    expect(() => ensure({ n: "4.5" }).toEqual({ n: is.closeTo(4.5) })).toThrow(EnsureError);
    expect(() => ensure({ n: null }).toEqual({ n: is.closeTo(0) })).toThrow(EnsureError);
  });

  it("works inside arrays", () => {
    ensure([0.1 + 0.2, 1.004]).toEqual([is.closeTo(0.3, 5), is.closeTo(1, 2)]);
  });

  it("rejects a non-number sample and prints digits", () => {
    expect(() => is.closeTo("1" as never)).toThrow(/expects a number/);
    expect(messageOf(() => ensure({ n: 9 }).toEqual({ n: is.closeTo(4.5, 2) }))).toContain(
      "NumberCloseTo 4.5 (2 digits)"
    );
    expect(messageOf(() => ensure({ n: 9 }).toEqual({ n: is.closeTo(4.5, 1) }))).toContain(
      "NumberCloseTo 4.5 (1 digit)"
    );
  });
});

describe("is.not.*", () => {
  it("objectContaining", () => {
    ensure({ a: 1 }).toEqual(is.not.objectContaining({ a: 2 }));
    ensure({ a: 1 }).toEqual(is.not.objectContaining({ b: 1 }));
    expect(() => ensure({ a: 1 }).toEqual(is.not.objectContaining({ a: 1 }))).toThrow(EnsureError);
    expect(messageOf(() => ensure({ a: 1 }).toEqual(is.not.objectContaining({ a: 1 })))).toContain(
      "ObjectNotContaining"
    );
  });

  it("arrayContaining", () => {
    ensure([1]).toEqual(is.not.arrayContaining([2]));
    ensure("x").toEqual(is.not.arrayContaining([2]));
    expect(() => ensure([1, 2]).toEqual(is.not.arrayContaining([2]))).toThrow(EnsureError);
    expect(messageOf(() => ensure([2]).toEqual(is.not.arrayContaining([2])))).toContain(
      "ArrayNotContaining"
    );
  });

  it("stringContaining and stringMatching", () => {
    ensure("abc").toEqual(is.not.stringContaining("z"));
    ensure("abc").toEqual(is.not.stringMatching(/^z/));
    ensure(5).toEqual(is.not.stringContaining("5"));
    expect(() => ensure("abc").toEqual(is.not.stringContaining("b"))).toThrow(EnsureError);
    expect(() => ensure("abc").toEqual(is.not.stringMatching(/c$/))).toThrow(EnsureError);
    expect(messageOf(() => ensure("abc").toEqual(is.not.stringMatching(/c$/)))).toContain(
      "StringNotMatching"
    );
  });

  it("closeTo (a non-number still never matches, as in Jest)", () => {
    ensure(1).toEqual(is.not.closeTo(5));
    expect(() => ensure(5).toEqual(is.not.closeTo(5))).toThrow(EnsureError);
    expect(() => ensure("5").toEqual(is.not.closeTo(5))).toThrow(EnsureError);
    expect(messageOf(() => ensure(5).toEqual(is.not.closeTo(5)))).toContain("NumberNotCloseTo 5");
  });
});

describe("matcher values across the equality matchers", () => {
  const order = {
    ticket: "ord_42",
    total: 4.5,
    items: [
      { drink: "Flat White", shots: 2 },
      { drink: "Mocha", shots: 1 },
    ],
  };

  it("toEqual", () => {
    ensure(order).toEqual({
      ticket: is.stringMatching(/^ord_/),
      total: is.closeTo(4.5),
      items: [is.objectContaining({ drink: "Flat White" }), { drink: "Mocha", shots: is.any(Number) }],
    });
  });

  it("toStrictEqual", () => {
    ensure(order).toStrictEqual({
      ticket: is.any(String),
      total: is.any(Number),
      items: is.arrayContaining([is.objectContaining({ drink: "Mocha" })]),
    } as never);
    ensure({ a: 1 }).toStrictEqual({ a: is.any(Number) });
    expect(() => ensure({ a: "x" }).toStrictEqual({ a: is.any(Number) })).toThrow(EnsureError);
  });

  it("toMatchObject, including a matcher value as the whole expected value", () => {
    ensure(order).toMatchObject({
      ticket: is.stringContaining("42"),
      items: [{ drink: "Flat White" }, { drink: is.stringMatching(/^M/) }],
    });
    ensure(order).toMatchObject(is.objectContaining({ ticket: "ord_42" }));
    expect(() => ensure(order).toMatchObject({ total: is.closeTo(9) })).toThrow(EnsureError);
  });

  it("toBeObjectContaining", () => {
    ensure(order).toBeObjectContaining({ total: is.closeTo(4.5), ticket: is.any(String) });
    expect(() => ensure(order).toBeObjectContaining({ total: is.any(String) } as never)).toThrow(
      EnsureError
    );
  });

  it("toContainEqual", () => {
    ensure(order.items).toContainEqual(is.objectContaining({ drink: "Mocha" }));
    expect(() => ensure(order.items).toContainEqual(is.objectContaining({ drink: "Tea" }))).toThrow(
      EnsureError
    );
    ensure(order.items).not.toContainEqual(is.objectContaining({ drink: "Tea" }));
  });

  it("toBeArrayContaining and toBeIterableContaining", () => {
    ensure([1, "a", 2]).toBeArrayContaining([is.any(String), is.any(Number)]);
    ensure(new Set([1, 2])).toBeIterableContaining([is.any(Number)]);
    expect(() => ensure([1]).toBeArrayContaining([is.any(String)])).toThrow(EnsureError);
  });

  it("toHaveProperty with a value", () => {
    ensure(order).toHaveProperty("ticket", is.stringMatching(/^ord_/));
    ensure(order).toHaveProperty("items[0]", is.objectContaining({ shots: 2 }));
    expect(() => ensure(order).toHaveProperty("ticket", is.any(Number))).toThrow(EnsureError);
  });

  it("negation", () => {
    ensure(order).not.toEqual({ ticket: is.any(Number), total: 4.5, items: [] });
    ensure(order).not.toMatchObject({ total: is.closeTo(10) });
    expect(() => ensure(order).not.toMatchObject({ total: is.closeTo(4.5) })).toThrow(EnsureError);
  });

  it("Map and Set values containing matcher values", () => {
    ensure(new Map([["k", { n: 1 }]])).toEqual(new Map([["k", is.objectContaining({ n: 1 })]]));
    ensure([new Set([1])]).toEqual([new Set([1])]);
  });

  it("failure message of a nested mismatch lists only the real difference", () => {
    const message = messageOf(() =>
      ensure(order).toMatchObject({
        ticket: is.stringMatching(/^ord_/),
        total: is.closeTo(4.5),
        items: [is.objectContaining({ drink: "Flat White" }), { drink: "Latte" }],
      })
    );
    expect(message).toContain("StringMatching /^ord_/");
    expect(message).toContain("NumberCloseTo 4.5 (2 digits)");
    expect(message).toMatch(/^- +"drink": "Latte",$/m);
    expect(message).toMatch(/^\+ +"drink": "Mocha",$/m);
    expect(message).not.toMatch(/^[-+]\s+"ticket"/m);
    expect(message).not.toMatch(/^[-+]\s+"total"/m);
  });

  it("cycles in the expected value do not hang the diff", () => {
    const expected: Record<string, unknown> = { id: is.any(Number) };
    expected.self = expected;
    const actual: Record<string, unknown> = { id: 1 };
    actual.self = actual;
    ensure(actual).toEqual(expected);
    actual.id = "x";
    expect(() => ensure(actual).toEqual(expected)).toThrow(EnsureError);
  });
});

describe("matcher value protocol", () => {
  it("is recognised by Jest's own protocol and prints through util.inspect", () => {
    const matcher = is.objectContaining({ a: 1 }) as unknown as {
      $$typeof: symbol;
      asymmetricMatch(value: unknown): boolean;
      toString(): string;
      toAsymmetricMatcher(): string;
    };
    expect(matcher.$$typeof).toBe(Symbol.for("jest.asymmetricMatcher"));
    expect(matcher.asymmetricMatch({ a: 1, b: 2 })).toBe(true);
    expect(matcher.asymmetricMatch({ a: 2 })).toBe(false);
    expect(matcher.toString()).toBe("ObjectContaining");
    expect(inspect({ field: is.any(Number) })).toContain("Any<Number>");
    expect(inspect(is.closeTo(1, 3))).toBe("NumberCloseTo 1 (3 digits)");
  });

  it("matcher values created by Jest's expect work too", () => {
    ensure({ a: 1 }).toEqual({ a: expect.any(Number) });
    ensure({ a: 1, b: 2 }).toMatchObject(expect.objectContaining({ a: 1 }) as object);
  });

  it("toBe and toContain are strict, as in Jest: matcher values do not apply", () => {
    expect(() => ensure("abc").toBe(is.stringContaining("b") as never)).toThrow(EnsureError);
    expect(() => ensure([1]).toContain(is.any(Number))).toThrow(EnsureError);
  });
});

describe("D-37 property and value matchers", () => {
  it("is.ignored() matches any value or a missing key", () => {
    ensure({ a: 1, b: "hello" }).toEqual({ a: 1, b: is.ignored() });
    ensure({ a: 1, b: null }).toEqual({ a: 1, b: is.ignored() });
    ensure({ a: 1 }).toEqual({ a: 1, b: is.ignored() });
    ensure({ a: 1 }).toMatchObject({ a: 1, b: is.ignored() });
    ensure({ a: 1 }).toEqual(is.objectContaining({ b: is.ignored() }));
    ensure({ nested: { a: 1 } }).toEqual({ nested: { a: 1, b: is.ignored() } });
    ensure({ a: 1 }).toStrictEqual({ a: 1, b: is.ignored() });
    expect(() => ensure({ a: 2 }).toEqual({ a: 1, b: is.ignored() })).toThrow(EnsureError);
  });

  it("is.present() requires the key to exist (null and undefined included)", () => {
    ensure({ a: 1 }).toEqual({ a: is.present() });
    ensure({ a: null }).toEqual({ a: is.present() });
    ensure({ a: undefined }).toEqual({ a: is.present() });
    ensure({ a: null, extra: 2 }).toMatchObject({ a: is.present() });
    ensure({ a: null }).toEqual(is.objectContaining({ a: is.present() }));
    expect(() => ensure({}).toEqual({ a: is.present() })).toThrow(EnsureError);
    expect(() => ensure({}).toMatchObject({ a: is.present() })).toThrow(EnsureError);
    expect(() => ensure({}).toEqual(is.objectContaining({ a: is.present() }))).toThrow(
      EnsureError
    );
    expect(() => ensure({}).toStrictEqual({ a: is.present() })).toThrow(EnsureError);
  });

  it("is.absent() requires the key not to exist", () => {
    ensure({ a: 1 }).toEqual({ a: 1, b: is.absent() });
    ensure({ a: 1 }).toMatchObject({ a: 1, b: is.absent() });
    ensure({ a: 1 }).toEqual(is.objectContaining({ b: is.absent() }));
    ensure({ a: 1 }).toStrictEqual({ a: 1, b: is.absent() });
    expect(() => ensure({ a: 1, b: 2 }).toEqual({ a: 1, b: is.absent() })).toThrow(EnsureError);
    expect(() => ensure({ a: 1, b: null }).toEqual({ a: 1, b: is.absent() })).toThrow(
      EnsureError
    );
    expect(() => ensure({ a: 1, b: undefined }).toEqual({ a: 1, b: is.absent() })).toThrow(
      EnsureError
    );
    expect(() => ensure({ a: 1, b: 2 }).toMatchObject({ b: is.absent() })).toThrow(EnsureError);
    expect(() => ensure({ a: 1, b: 2 }).toEqual(is.objectContaining({ b: is.absent() }))).toThrow(
      EnsureError
    );
  });

  it("is.optional() and is.nullable() compose (including Karate ##string)", () => {
    const schema = {
      name: is.any(String),
      note: is.optional(is.nullable(is.any(String))),
      tag: is.optional(is.any(String)),
      reason: is.nullable(is.any(String)),
    };
    ensure({ name: "Latte", reason: null }).toEqual(schema);
    ensure({ name: "Latte", note: undefined, tag: undefined, reason: "ok" }).toEqual(schema);
    ensure({ name: "Latte", note: null, tag: "hot", reason: null }).toEqual(schema);
    ensure({ name: "Latte", note: "oat", reason: "ok" }).toEqual(schema);
    expect(() => ensure({ name: "Latte", note: 42, reason: null }).toEqual(schema)).toThrow(
      EnsureError
    );
    expect(() => ensure({ name: "Latte", tag: null, reason: null }).toEqual(schema)).toThrow(
      EnsureError
    );
    expect(() => ensure({ name: "Latte", reason: 123 }).toEqual(schema)).toThrow(EnsureError);
    ensure({ a: 1 }).toEqual({ a: 1, b: is.optional() });
    ensure({ a: 1, b: "anything" }).toEqual({ a: 1, b: is.optional() });
  });

  it("is.arrayOf() checks element matchers and length constraints (and is.not.arrayOf)", () => {
    ensure(["a", "b"]).toEqual(is.arrayOf(is.any(String)));
    ensure([]).toEqual(is.arrayOf(is.any(String)));
    ensure([1, 2, 3]).toEqual(is.arrayOf(is.any(Number), { length: 3 }));
    ensure([1, 2]).toEqual(is.arrayOf(undefined, { length: { min: 1, max: 3 } }));
    ensure([{ id: 1 }, { id: 2 }]).toEqual(is.arrayOf(is.objectContaining({ id: is.any(Number) })));

    expect(() => ensure(["a", 2]).toEqual(is.arrayOf(is.any(String)))).toThrow(EnsureError);
    expect(() => ensure([1, 2]).toEqual(is.arrayOf(is.any(Number), { length: 3 }))).toThrow(
      EnsureError
    );
    expect(() =>
      ensure([1]).toEqual(is.arrayOf(is.any(Number), { length: { min: 2 } }))
    ).toThrow(EnsureError);
    expect(() => ensure("not-array").toEqual(is.arrayOf(is.any(String)))).toThrow(EnsureError);

    ensure([1, "x"]).toEqual(is.not.arrayOf(is.any(String)));
    ensure("not-array").toEqual(is.not.arrayOf(is.any(String)));
    expect(() => ensure(["a"]).toEqual(is.not.arrayOf(is.any(String)))).toThrow(EnsureError);

    expect(() => is.arrayOf(is.any(String), { length: -1 })).toThrow(RangeError);
    expect(() => is.arrayOf(is.any(String), { length: { min: 3, max: 1 } })).toThrow(RangeError);
  });

  it("is.schema() validates synchronous Standard Schema v1 schemas and rejects async ones", () => {
    const positiveInt = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate(value: unknown) {
          return typeof value === "number" && Number.isInteger(value) && value > 0
            ? { value }
            : { issues: [{ message: "expected positive integer" }] };
        },
      },
    };
    const asyncSchema = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: async (value: unknown) => ({ value }),
      },
    };

    ensure({ count: 3 }).toEqual({ count: is.schema(positiveInt) });
    expect(() => ensure({ count: -1 }).toEqual({ count: is.schema(positiveInt) })).toThrow(
      EnsureError
    );
    ensure({ count: -1 }).toEqual({ count: is.not.schema(positiveInt) });
    expect(() => ensure({ count: 3 }).toEqual({ count: is.not.schema(positiveInt) })).toThrow(
      EnsureError
    );
    expect(() => ensure({ count: 1 }).toEqual({ count: is.schema(asyncSchema) })).toThrow(
      /synchronous schemas/
    );
    expect(() => is.schema({} as never)).toThrow(/Standard Schema v1/);
  });

  it("is.toBeUUID / toBeEmail / toBeURL / toBeJSON validate format strings and negate cleanly", () => {
    const valid = {
      id: "123e4567-e89b-42d3-a456-426614174000",
      email: "ada@example.com",
      url: "https://example.com/orders/1",
      payload: '{"ok":true}',
    };
    ensure(valid).toEqual({
      id: is.toBeUUID(),
      email: is.toBeEmail(),
      url: is.toBeURL(),
      payload: is.toBeJSON(),
    });
    expect(() => ensure({ id: "nope" }).toEqual({ id: is.toBeUUID() })).toThrow(EnsureError);
    expect(() => ensure({ email: "nope" }).toEqual({ email: is.toBeEmail() })).toThrow(EnsureError);
    expect(() => ensure({ url: "/relative" }).toEqual({ url: is.toBeURL() })).toThrow(EnsureError);
    expect(() => ensure({ payload: "{bad" }).toEqual({ payload: is.toBeJSON() })).toThrow(
      EnsureError
    );
    ensure({ id: "nope", email: 42 }).toEqual({
      id: is.not.toBeUUID(),
      email: is.not.toBeEmail(),
    });
  });

  it("works under .not, ensure.soft, ensure.all, resolves, and strict equality", () => {
    ensure({ a: 1 }).not.toEqual({ a: 1, b: is.present() });
    ensure.soft({ a: 1 }).toEqual({ a: 1, b: is.absent() });
    ensure.all(() => {
      ensure({ a: 1 }).toEqual({ a: 1, b: is.ignored() });
      ensure({ id: "123e4567-e89b-42d3-a456-426614174000" }).toMatchObject({
        id: is.toBeUUID(),
      });
    });
    expect(() => ensure({ a: 1, b: undefined }).toStrictEqual({ a: 1 })).toThrow(EnsureError);
    expect(() =>
      ensure({ a: 1, b: undefined }).toStrictEqual({ a: 1, c: is.ignored() })
    ).toThrow(EnsureError);
  });

  it("works with async ensures (resolves)", async () => {
    await ensure(Promise.resolve({ id: "123e4567-e89b-42d3-a456-426614174000" })).resolves.toEqual({
      id: is.toBeUUID(),
      extra: is.absent(),
    });
  });

  it("preserves cycle detection when comparing property-aware expected records", () => {
    const actual: Record<string, unknown> = { id: 1 };
    actual.self = actual;
    const expected: Record<string, unknown> = { id: is.present() };
    expected.self = expected;

    ensure(actual).toEqual(expected);
    ensure(actual).toStrictEqual(expected);
    ensure(actual).toEqual(is.objectContaining({ id: is.present(), self: expected }));

    const mismatchActual: Record<string, unknown> = { id: 1, other: 1 };
    mismatchActual.self = mismatchActual;
    const mismatchExpected: Record<string, unknown> = { id: is.present(), other: 2 };
    mismatchExpected.self = mismatchExpected;
    expect(() => ensure(mismatchActual).toEqual(mismatchExpected)).toThrow(EnsureError);

    const absentMismatch: Record<string, unknown> = { id: 1 };
    absentMismatch.self = absentMismatch;
    const absentExpected: Record<string, unknown> = { id: is.absent() };
    absentExpected.self = absentExpected;
    expect(() => ensure(absentMismatch).toEqual(absentExpected)).toThrow(EnsureError);

    const actualIndirect: Record<string, unknown> = { id: 1 };
    actualIndirect.child = { parent: actualIndirect, tag: "ok" };
    const expectedIndirect: Record<string, unknown> = { id: is.present() };
    expectedIndirect.child = { parent: expectedIndirect, tag: is.optional(is.any(String)) };
    ensure(actualIndirect).toEqual(expectedIndirect);
  });

  it("matches undefined keys consistently across non-strict toEqual and strict toStrictEqual", () => {
    ensure({ a: 1, extra: undefined }).toEqual({ a: is.present() });
    expect(() => ensure({ a: 1, extra: undefined }).toStrictEqual({ a: is.present() })).toThrow(EnsureError);

    ensure({ a: 1 }).toEqual({ a: is.present(), missing: undefined });
    expect(() => ensure({ a: 1 }).toStrictEqual({ a: is.present(), missing: undefined })).toThrow(EnsureError);

    ensure({ p: null, optNull: null, ign: 123 }).toEqual({
      p: is.present(),
      abs: is.absent(),
      ign: is.ignored(),
      opt: is.optional(is.any(String)),
      optNull: is.nullable(is.any(String)),
    });
  });
});
