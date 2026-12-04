import { describe, expect, expectTypeOf, it } from "vitest";

import { EnsureError, createEnsureFactory, ensure } from "../index";
import type { AssertionPlugin } from "../plugins";

class CustomError extends Error {
  public readonly code = "E_CUSTOM";
}

function fails(fn: () => unknown, matcher?: string): EnsureError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(EnsureError);
    if (matcher) {
      expect((error as EnsureError).matcher).toBe(matcher);
    }
    return error as EnsureError;
  }
  throw new Error("expected function to throw an EnsureError");
}

async function failsAsync(fn: () => Promise<unknown>, matcher?: string): Promise<EnsureError> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(EnsureError);
    if (matcher) {
      expect((error as EnsureError).matcher).toBe(matcher);
    }
    return error as EnsureError;
  }
  throw new Error("expected promise to reject with an EnsureError");
}

describe("toMatchObject", () => {
  const payload = { id: 1, user: { name: "a", tags: ["x", "y"], extra: true }, other: 1 };

  it("matches a recursive partial", () => {
    ensure(payload).toMatchObject({ user: { name: "a", tags: ["x", "y"] } });
  });

  it("agrees with toBeObjectContaining", () => {
    const shape = { user: { name: "a" } };
    ensure(payload).toBeObjectContaining(shape);
    ensure(payload).toMatchObject(shape);
    const wrong = { user: { name: "b" } };
    fails(() => ensure(payload).toBeObjectContaining(wrong), "toBeObjectContaining");
    fails(() => ensure(payload).toMatchObject(wrong), "toMatchObject");
  });

  it("matches arrays of partial objects (same length)", () => {
    const rows = [
      { id: 1, name: "a" },
      { id: 2, name: "b" },
    ];
    ensure(rows).toMatchObject([{ id: 1 }, { id: 2 }]);
    fails(() => ensure(rows).toMatchObject([{ id: 1 }]), "toMatchObject");
  });

  it("supports .not", () => {
    ensure(payload).not.toMatchObject({ id: 2 });
    fails(() => ensure(payload).not.toMatchObject({ id: 1 }), "toMatchObject");
  });

  it("fails for non-objects and includes the label", () => {
    const error = fails(() => ensure(5, { label: "count" }).toMatchObject({ a: 1 }), "toMatchObject");
    expect(error.message).toContain("count");
    ensure(5).not.toMatchObject({ a: 1 });
  });

  it("rejects a non-object expected value", () => {
    fails(
      () => ensure(payload).toMatchObject(null as unknown as object),
      "toMatchObject"
    );
  });
});

describe("toHaveProperty", () => {
  const value = {
    a: { b: [{ c: 42 }], "dotted.key": 1 },
    flag: undefined,
    list: [1, 2, 3],
  };

  it("supports dot and index paths", () => {
    ensure(value).toHaveProperty("a.b[0].c");
    ensure(value).toHaveProperty("a.b.0.c", 42);
    ensure(value).toHaveProperty("list[2]", 3);
  });

  it("supports array paths for keys that contain dots", () => {
    ensure(value).toHaveProperty(["a", "dotted.key"], 1);
    ensure(value).toHaveProperty(["list", 1], 2);
  });

  it("compares values deeply", () => {
    ensure(value).toHaveProperty("a.b", [{ c: 42 }]);
    fails(() => ensure(value).toHaveProperty("a.b", [{ c: 1 }]), "toHaveProperty");
  });

  it("treats an explicit undefined expected value as a value check", () => {
    ensure(value).toHaveProperty("flag", undefined);
    ensure(value).toHaveProperty("flag");
    fails(() => ensure(value).toHaveProperty("list", undefined), "toHaveProperty");
  });

  it("fails when the property is missing", () => {
    const error = fails(() => ensure(value).toHaveProperty("a.missing"), "toHaveProperty");
    expect(error.message).toContain("a.missing");
    fails(() => ensure(value).toHaveProperty("a.b[3].c"), "toHaveProperty");
  });

  it("supports .not and labels", () => {
    ensure(value).not.toHaveProperty("a.missing");
    ensure(value).not.toHaveProperty("a.b[0].c", 1);
    fails(() => ensure(value).not.toHaveProperty("a.b[0].c"), "toHaveProperty");
    fails(() => ensure(value).not.toHaveProperty("a.b[0].c", 42), "toHaveProperty");
    const error = fails(() => ensure(value, { label: "body" }).toHaveProperty("nope"));
    expect(error.message).toContain("body");
  });

  it("fails for nullish receivers unless negated", () => {
    fails(() => ensure(null as unknown).toHaveProperty("a"), "toHaveProperty");
    ensure(undefined as unknown).not.toHaveProperty("a");
  });

  it("works on primitives", () => {
    ensure("abc").toHaveProperty("length", 3);
  });
});

describe("toMatch / toContain", () => {
  it("toMatch accepts regex and substring", () => {
    ensure("hello world").toMatch(/wor/);
    ensure("hello world").toMatch("lo wo");
    fails(() => ensure("hello").toMatch(/x/), "toMatch");
    fails(() => ensure("hello").toMatch("x"), "toMatch");
  });

  it("toMatch is stateless for global regexes", () => {
    const re = /o/g;
    ensure("foo").toMatch(re);
    ensure("foo").toMatch(re);
  });

  it("toMatch supports .not, label and non-strings", () => {
    ensure("hello").not.toMatch(/x/);
    fails(() => ensure("hello").not.toMatch("ell"), "toMatch");
    const error = fails(() => ensure(5 as unknown, { label: "text" }).toMatch(/5/), "toMatch");
    expect(error.message).toContain("text");
    ensure(5 as unknown).not.toMatch(/5/);
  });

  it("toContain handles substrings", () => {
    ensure("abcdef").toContain("cd");
    ensure("abcdef").not.toContain("zz");
    fails(() => ensure("abc").toContain("zz"), "toContain");
    fails(() => ensure("abc").toContain(1), "toContain");
  });

  it("toContain uses strict element equality for iterables", () => {
    const item = { id: 1 };
    ensure([item, 2]).toContain(item);
    ensure(new Set([1, 2])).toContain(2);
    fails(() => ensure([{ id: 1 }]).toContain({ id: 1 }), "toContain");
    ensure([{ id: 1 }]).not.toContain({ id: 1 });
    fails(() => ensure([1, 2]).not.toContain(2), "toContain");
  });

  it("toContain rejects non-iterables unless negated", () => {
    fails(() => ensure(5 as unknown).toContain(5), "toContain");
    ensure(5 as unknown).not.toContain(5);
  });

  it("narrows string values", () => {
    const value: string | number = "abc";
    const chain = ensure(value).toMatch(/a/);
    expectTypeOf(chain.value).toEqualTypeOf<string>();
  });
});

describe("toThrow", () => {
  const boom = () => {
    throw new CustomError("exploded: id 7");
  };

  it("passes when the function throws and exposes the error", () => {
    const chain = ensure(boom).toThrow();
    expect(chain.value).toBeInstanceOf(CustomError);
  });

  it("matches by substring, regex, class and instance", () => {
    ensure(boom).toThrow("exploded");
    ensure(boom).toThrow(/id \d/);
    ensure(boom).toThrow(CustomError);
    ensure(boom).toThrow(new CustomError("exploded: id 7"));
    fails(() => ensure(boom).toThrow("other"), "toThrow");
    fails(() => ensure(boom).toThrow(/nope/), "toThrow");
    fails(() => ensure(boom).toThrow(TypeError), "toThrow");
    fails(() => ensure(boom).toThrow(new Error("different")), "toThrow");
  });

  it("narrows to the class instance", () => {
    const chain = ensure(boom).toThrow(CustomError);
    expectTypeOf(chain.value).toEqualTypeOf<CustomError>();
    expect(chain.value.code).toBe("E_CUSTOM");
  });

  it("handles non-Error throws", () => {
    ensure(() => {
      throw "plain text";
    }).toThrow("plain");
  });

  it("fails when nothing is thrown", () => {
    const error = fails(() => ensure(() => 1).toThrow(), "toThrow");
    expect(error.message).toContain("returned normally");
  });

  it("supports .not", () => {
    ensure(() => 1).not.toThrow();
    ensure(boom).not.toThrow("unrelated");
    ensure(boom).not.toThrow(TypeError);
    fails(() => ensure(boom).not.toThrow(), "toThrow");
    fails(() => ensure(boom).not.toThrow(CustomError), "toThrow");
  });

  it("includes the label and rejects non-functions", () => {
    const error = fails(() => ensure(() => 1, { label: "parse" }).toThrow());
    expect(error.message).toContain("parse");
    fails(() => ensure(5 as unknown).toThrow(), "toThrow");
    fails(() => ensure(5 as unknown).not.toThrow(), "toThrow");
  });
});

describe("rejects.toThrow", () => {
  const rejecting = () => Promise.reject(new CustomError("async boom"));

  it("accepts promises and functions returning promises", async () => {
    await ensure(rejecting()).rejects.toThrow();
    await ensure(rejecting).rejects.toThrow("async");
    await ensure(rejecting).rejects.toThrow(/boom/);
    await ensure(rejecting).rejects.toThrow(new CustomError("async boom"));
  });

  it("exposes the rejection reason", async () => {
    const chain = await ensure(rejecting).rejects.toThrow(CustomError);
    expectTypeOf(chain.value).toEqualTypeOf<CustomError>();
    expect(chain.value.code).toBe("E_CUSTOM");
  });

  it("treats a synchronous throw from the function as a rejection", async () => {
    await ensure(() => {
      throw new Error("sync");
    }).rejects.toThrow("sync");
  });

  it("fails when the promise resolves", async () => {
    const error = await failsAsync(
      () => ensure(Promise.resolve("ok")).rejects.toThrow(),
      "rejects.toThrow"
    );
    expect(error.message).toContain("resolved");
  });

  it("fails when the reason does not match", async () => {
    await failsAsync(() => ensure(rejecting).rejects.toThrow("other"), "rejects.toThrow");
    await failsAsync(() => ensure(rejecting).rejects.toThrow(TypeError), "rejects.toThrow");
  });

  it("supports .not (the promise must not reject)", async () => {
    await ensure(Promise.resolve(1)).not.rejects.toThrow();
    await ensure(rejecting).not.rejects.toThrow("unrelated");
    await failsAsync(() => ensure(rejecting).not.rejects.toThrow(), "rejects.toThrow");
  });

  it("includes the label and rejects non-promises", async () => {
    const error = await failsAsync(() =>
      ensure(Promise.resolve(1), { label: "job" }).rejects.toThrow()
    );
    expect(error.message).toContain("job");
    await failsAsync(() => ensure(5 as unknown).rejects.toThrow(), "rejects.toThrow");
  });
});

describe("plugin-level negation", () => {
  interface Facet {
    check(run: () => void): void;
  }
  const plugin: AssertionPlugin<object, Facet> = ({ ensure: ens }) => () => ({
    check(run) {
      ens({ a: { b: 1 }, s: "hello" }).toMatchObject({ a: { b: 1 } });
      ens({ a: { b: 1 } }).toHaveProperty("a.b", 1);
      ens("hello").toMatch(/ell/);
      ens("hello").toContain("ell");
      ens(run).toThrow("bad");
    },
  });
  const factory = createEnsureFactory<object, { custom: AssertionPlugin<object, Facet> }>(
    ensure,
    { custom: plugin }
  );
  const facade = factory({});
  const throwing = () => {
    throw new Error("bad");
  };

  it("passes positively", () => {
    expect(() => facade.custom.check(throwing)).not.toThrow();
  });

  it("inverts every new matcher under ensure.not.<facet>", () => {
    expect(() => facade.not.custom.check(throwing)).toThrow(EnsureError);
    // each matcher on its own, through the negated invoker
    type Probe = Record<string, () => unknown>;
    const probe: AssertionPlugin<object, Probe> = ({ ensure: ens }) => () => ({
      toMatchObject: () => ens({ a: 1 }).toMatchObject({ a: 2 }),
      toHaveProperty: () => ens({ a: 1 }).toHaveProperty("b"),
      toMatch: () => ens("x").toMatch(/y/),
      toContain: () => ens("x").toContain("y"),
      toThrow: () => ens(() => 1).toThrow(),
    });
    const negated = createEnsureFactory<object, { probe: AssertionPlugin<object, Probe> }>(
      ensure,
      { probe }
    )({});
    const positive = negated.probe as Record<string, () => unknown>;
    const inverted = negated.not.probe as Record<string, () => unknown>;
    for (const name of ["toMatchObject", "toHaveProperty", "toMatch", "toContain", "toThrow"]) {
      expect(() => positive[name]?.()).toThrow(EnsureError);
      expect(() => inverted[name]?.()).not.toThrow();
    }
  });
});

describe("equality typing", () => {
  type Status = "running" | "completed";
  type StatusCode = 200 | 201 | 404;

  it("accepts the widened primitive for literal unions", () => {
    const status = "running" as string;
    const job: { status: Status } = { status: "running" };
    ensure(job.status).toBe(status);
    const code: StatusCode = 201;
    const expected = 201 as number;
    ensure(code).toBe(expected);
    ensure(code).toBe(201);
    expectTypeOf(ensure(job.status).toBe(status).value).toEqualTypeOf<Status>();
  });

  it("still type-checks object comparisons", () => {
    const value = { id: 1 };
    fails(() => {
      // @ts-expect-error objects are not widened
      ensure(value).toBe({ id: "1" });
    });
    ensure(value).toBe(value);
  });
});

describe("toBeTruthy narrowing", () => {
  it("removes falsy members from the value type", () => {
    const maybe = "x" as string | null | undefined;
    const chain = ensure(maybe).toBeTruthy();
    expectTypeOf(chain.value).toEqualTypeOf<string>();
    expect(chain.value).toBe("x");
    const flag = true as boolean;
    expectTypeOf(ensure(flag).toBeTruthy().value).toEqualTypeOf<true>();
  });

  it("keeps the union when negated", () => {
    const maybe = null as string | null;
    expectTypeOf(ensure(maybe).not.toBeTruthy().value).toEqualTypeOf<string | null>();
  });
});

describe("toBeDefined narrowing", () => {
  it("exposes a NonNullable value for subsequent code", () => {
    const maybe = { id: 1 } as { id: number } | null | undefined;
    const defined = ensure(maybe).toBeDefined().value;
    expectTypeOf(defined).toEqualTypeOf<{ id: number }>();
    expect(defined.id).toBe(1);
  });
});
