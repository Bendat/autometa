import { describe, expect, it } from "vitest";

import { EnsureAggregateError, EnsureError, ensure, is, isReservedMatcherName } from "../index";

const resolved = <T>(value: T) => Promise.resolve(value);

async function failureOf(run: () => unknown): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected a failure");
}

describe("ensure(promise).resolves", () => {
  it("checks the resolved value with the matchers", async () => {
    await ensure(resolved({ id: 7, tags: ["a", "b"] })).resolves.toEqual({ id: 7, tags: ["a", "b"] });
    await ensure(resolved(5)).resolves.toBe(5);
    await ensure(resolved("hello world")).resolves.toContain("world");
    await ensure(resolved([1, 2, 3])).resolves.toHaveLength(3);
    await ensure(resolved({ a: { b: 1 } })).resolves.toHaveProperty("a.b", 1);
    await ensure(resolved(null)).resolves.toBeNull();
  });

  it("fails with the matcher's own message and its label", async () => {
    const error = await failureOf(() =>
      ensure(resolved({ status: "running" }), { label: "job" }).resolves.toEqual({
        status: "completed",
      })
    );
    expect(error).toBeInstanceOf(EnsureError);
    expect((error as EnsureError).matcher).toBe("toEqual");
    expect((error as EnsureError).label).toBe("job");
    expect((error as EnsureError).message).toContain("completed");
  });

  it("accepts a function that returns a promise, and one that throws", async () => {
    await ensure(() => resolved(3)).resolves.toBe(3);
    const error = await failureOf(() =>
      ensure(() => {
        throw new Error("sync boom");
      }).resolves.toBe(1)
    );
    expect((error as EnsureError).message).toContain("Expected promise to resolve, but it rejected");
    expect((error as EnsureError).message).toContain("sync boom");
  });

  it("returns a chain over the resolved value, with .value narrowed", async () => {
    const chain = await ensure(resolved<string | undefined>("x")).resolves.toBeDefined();
    expect(chain.value).toBe("x");
    const instance = await ensure(resolved<unknown>(new Date(0))).resolves.toBeInstanceOf(Date);
    expect(instance.value.getTime()).toBe(0);
  });

  describe("a promise that rejects", () => {
    it("fails the check, naming the rejection", async () => {
      const error = await failureOf(() =>
        ensure(Promise.reject(new Error("job service down"))).resolves.toBe(1)
      );
      expect(error).toBeInstanceOf(EnsureError);
      expect((error as EnsureError).message).toContain(
        "Expected promise to resolve, but it rejected"
      );
      expect((error as EnsureError).message).toContain("job service down");
      expect((error as EnsureError).message).toContain("Rejected with");
    });

    it("fails with .not too: not.resolves means a different value, never a rejection", async () => {
      await expect(
        ensure(Promise.reject(new Error("x"))).not.resolves.toBe(1)
      ).rejects.toThrow("Expected promise to resolve, but it rejected");
      await expect(
        ensure(Promise.reject(new Error("x"))).resolves.not.toBe(1)
      ).rejects.toThrow("Expected promise to resolve, but it rejected");
    });
  });

  describe("a subject that is not a promise", () => {
    it("is a usage error, with or without .not", async () => {
      const subject = 5 as unknown as Promise<number>;
      await expect(ensure(subject).resolves.toBe(5)).rejects.toThrow(
        "Expected value to be a promise or a function returning a promise"
      );
      await expect(ensure(subject).not.resolves.toBe(6)).rejects.toThrow(
        "Expected value to be a promise or a function returning a promise"
      );
    });
  });

  describe(".not", () => {
    it("works before and after resolves", async () => {
      await ensure(resolved(1)).not.resolves.toBe(2);
      await ensure(resolved(1)).resolves.not.toBe(2);
      await ensure(resolved(1)).not.resolves.not.toBe(1);
      await expect(ensure(resolved(1)).not.resolves.toBe(1)).rejects.toBeInstanceOf(EnsureError);
      await expect(ensure(resolved(1)).resolves.not.toBe(1)).rejects.toBeInstanceOf(EnsureError);
    });

    it("negates the other matchers too", async () => {
      await ensure(resolved(undefined)).resolves.not.toBeDefined();
      await ensure(resolved(5)).resolves.not.toBeNull();
      await ensure(resolved([1])).resolves.not.toContain(2);
      await ensure(resolved({ a: 1 })).resolves.not.toMatchObject({ a: 2 });
    });
  });

  describe("matcher values", () => {
    it("work in the expected value, at any depth", async () => {
      await ensure(resolved({ id: "ord_1", price: 4.503, items: [{ drink: "Flat White" }] })).resolves
        .toMatchObject({
          id: is.stringMatching(/^ord_/),
          price: is.closeTo(4.5, 1),
          items: is.arrayContaining([is.objectContaining({ drink: "Flat White" })]),
        });
      await ensure(resolved({ id: 1 })).resolves.toEqual({ id: is.any(Number) });
      await expect(
        ensure(resolved({ id: "x" })).resolves.toEqual({ id: is.any(Number) })
      ).rejects.toBeInstanceOf(EnsureError);
    });
  });

  describe("the table matchers", () => {
    const rows = [
      { name: "Flat White", shots: 2 },
      { name: "Espresso", shots: 1 },
    ];
    const table = {
      raw: () => [["name", "shots"], ["Flat White", "2"], ["Espresso", "1"]],
      hashes: () => [
        { name: "Flat White", shots: "2" },
        { name: "Espresso", shots: "1" },
      ],
    };

    it("compare the resolved rows with a table", async () => {
      await ensure(resolved(rows)).resolves.toMatchTable(table);
      await ensure(resolved([...rows].reverse())).resolves.toMatchTableInAnyOrder(table);
      await ensure(resolved(rows)).resolves.toContainTableRows({
        raw: () => [["name", "shots"], ["Espresso", "1"]],
        hashes: () => [{ name: "Espresso", shots: "1" }],
      });
    });

    it("fail with the table diff, and negate", async () => {
      const error = await failureOf(() =>
        ensure(resolved([{ name: "Flat White", shots: 3 }])).resolves.toMatchTable({
          raw: () => [["name", "shots"], ["Flat White", "2"]],
          hashes: () => [{ name: "Flat White", shots: "2" }],
        })
      );
      expect((error as EnsureError).matcher).toBe("toMatchTable");
      await ensure(resolved(rows)).resolves.not.toMatchTable({
        raw: () => [["name", "shots"], ["Nope", "0"]],
        hashes: () => [{ name: "Nope", shots: "0" }],
      });
    });
  });

  describe("navigation is not offered", () => {
    it("map, prop, each and tap stay on the synchronous chain", () => {
      const view = ensure(resolved([1])).resolves as unknown as Record<string, unknown>;
      for (const name of ["map", "prop", "each", "pluck", "tap", "value", "then", "rejects", "resolves"]) {
        expect(view[name]).toBeUndefined();
      }
      expect(typeof view.toBe).toBe("function");
    });

    it("is not thenable itself, so awaiting it does not hang", async () => {
      const view = ensure(resolved(1)).resolves;
      expect(await Promise.resolve(view)).toBe(view);
    });
  });

  it("offers every matcher the synchronous chain has", () => {
    const view = ensure(resolved(1)).resolves as unknown as Record<string, unknown>;
    const chain = ensure(1) as unknown as Record<string, unknown>;
    const matchers = new Set<string>();
    for (
      let proto: object | null = Object.getPrototypeOf(chain);
      proto && proto !== Object.prototype;
      proto = Object.getPrototypeOf(proto)
    ) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        // What is not reserved is a public matcher: the engine derives the reserved names from the chain, so a new internal
        // member cannot leak into the view, and a new matcher is offered without a list to update.
        if (typeof descriptor?.value === "function" && !isReservedMatcherName(name)) {
          matchers.add(name);
        }
      }
    }
    expect(matchers.size).toBeGreaterThan(25);
    const missing = [...matchers].filter((name) => typeof view[name] !== "function");
    expect(missing).toEqual([]);
  });

  describe("with ensure.soft", () => {
    it("collects the failure instead of throwing, outside a scope it throws like a hard check", async () => {
      await expect(ensure.soft(resolved(1)).resolves.toBe(2)).rejects.toBeInstanceOf(EnsureError);
    });

    it("collects inside ensure.all and reports it with the block", async () => {
      const error = await failureOf(() =>
        ensure.all(async () => {
          await ensure.soft(resolved(1), { label: "first" }).resolves.toBe(2);
          await ensure(resolved(2), { label: "second" }).resolves.toBe(3);
          await ensure.soft(resolved(3), { label: "third" }).resolves.toBe(3);
        })
      );
      expect(error).toBeInstanceOf(EnsureAggregateError);
      const failures = (error as EnsureAggregateError).failures;
      expect(failures.map((failure) => failure.label)).toEqual(["first", "second"]);
    });

    it("keeps going after a soft failure with a chain over the resolved value and no .value", async () => {
      const error = await failureOf(() =>
        ensure.all(async () => {
          const chain = await ensure.soft(resolved(1)).resolves.toBe(2);
          expect((chain as unknown as { value?: unknown }).value).toBeUndefined();
          chain.toBe(1);
        })
      );
      expect((error as EnsureAggregateError).failures).toHaveLength(1);
    });
  });
});
