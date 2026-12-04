/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";

import { EnsureAggregateError, EnsureError, EventuallyError, ensure, is } from "../index";
import { asyncFailureOf, collectedBy, failureOf, plain } from "./helpers/failure";

const resolved = <T>(value: T): Promise<T> => Promise.resolve(value);

/** Every new matcher, as a way to pass and a way to fail. */
const cases = [
  ["toSatisfyAll", [1, 2], (c: any) => c.toSatisfyAll((e: any) => e.toBeGreaterThan(0)), (c: any) => c.toSatisfyAll((e: any) => e.toBeGreaterThan(1))],
  ["toSatisfyAny", [1, 2], (c: any) => c.toSatisfyAny(is.anything()), (c: any) => c.toSatisfyAny(is.any(String))],
  ["toContainExactly", [1, 2], (c: any) => c.toContainExactly([2, 1]), (c: any) => c.toContainExactly([1])],
  ["toContainInOrder", [1, 2], (c: any) => c.toContainInOrder([1, 2]), (c: any) => c.toContainInOrder([2, 1])],
  ["toBeSorted", [1, 2], (c: any) => c.toBeSorted(), (c: any) => c.toBeSorted({ order: "desc" })],
  ["toHaveUniqueItems", [1, 2], (c: any) => c.toHaveUniqueItems(), (c: any) => c.toHaveUniqueItems({ by: () => 1 })],
  ["toHaveLength", [1, 2], (c: any) => c.toHaveLength({ min: 2 }), (c: any) => c.toHaveLength({ max: 1 })],
  ["toBeEmpty", [], (c: any) => c.toBeEmpty(), (c: any) => c.not.toBeEmpty()],
  ["toStartWith", "abc", (c: any) => c.toStartWith("a"), (c: any) => c.toStartWith("b")],
  ["toEndWith", "abc", (c: any) => c.toEndWith("c"), (c: any) => c.toEndWith("b")],
  ["toEqualIgnoringCase", "abc", (c: any) => c.toEqualIgnoringCase("ABC"), (c: any) => c.toEqualIgnoringCase("abd")],
  ["toEqualIgnoringWhitespace", "a b", (c: any) => c.toEqualIgnoringWhitespace("a  b"), (c: any) => c.toEqualIgnoringWhitespace("ab")],
  ["toMatchLines", "a\nb", (c: any) => c.toMatchLines(["a", "b"]), (c: any) => c.toMatchLines(["a"])],
  ["toBeJSON", "{}", (c: any) => c.toBeJSON(), (c: any) => c.not.toBeJSON()],
  ["toBeUUID", "123e4567-e89b-42d3-a456-426614174000", (c: any) => c.toBeUUID(), (c: any) => c.not.toBeUUID()],
  ["toBeEmail", "a@b.co", (c: any) => c.toBeEmail(), (c: any) => c.not.toBeEmail()],
  ["toBeURL", "https://a.co", (c: any) => c.toBeURL(), (c: any) => c.not.toBeURL()],
  ["toBeWithin", "2026-01-01", (c: any) => c.toBeWithin("2026-01-01", { ms: 0 }), (c: any) => c.toBeWithin("2026-02-01", { ms: 0 })],
  ["toBeBefore", "2026-01-01", (c: any) => c.toBeBefore("2026-01-02"), (c: any) => c.toBeBefore("2025-01-02")],
  ["toBeAfter", "2026-01-01", (c: any) => c.toBeAfter("2025-01-02"), (c: any) => c.toBeAfter("2026-01-02")],
  ["toBeBetween", "2026-01-01", (c: any) => c.toBeBetween("2025-01-01", "2027-01-01"), (c: any) => c.toBeBetween("2027-01-01", "2028-01-01")],
  ["toBeSameDay", "2026-01-01T01:00:00Z", (c: any) => c.toBeSameDay("2026-01-01T02:00:00Z"), (c: any) => c.toBeSameDay("2026-01-02T02:00:00Z")],
] as const;

/** These already fail through `.not`, so the pairs below would negate twice. */
const writtenNegated = new Set(["toBeEmpty", "toBeJSON", "toBeUUID", "toBeEmail", "toBeURL"]);
const pairs = cases.filter(([name]) => !writtenNegated.has(name));

describe("the new matchers in every mode", () => {
  describe("under .not", () => {
    it.each(pairs)("%s: passes where it would fail, and fails where it would pass", (name, subject, pass, fail) => {
      // `.not` goes on the chain before the matcher: what failed now passes, and the reverse.
      const negated = () => (ensure(subject as never) as any).not;
      expect(() => fail(negated())).not.toThrow();
      expect(failureOf(() => pass(negated())).matcher).toBe(name);
    });
  });

  describe("under ensure.soft", () => {
    it.each(cases)("%s: collects the failure instead of throwing it", (name, subject, pass, fail) => {
      const failures = collectedBy(() =>
        ensure.all(() => {
          pass(ensure.soft(subject as never));
          fail(ensure.soft(subject as never));
          fail(ensure.soft(subject as never));
        })
      );
      expect(failures).toHaveLength(2);
      expect(failures.every((failure) => failure.matcher === name)).toBe(true);
    });

    it("keeps checking after a soft failure, and has no .value", () => {
      const failures = collectedBy(() =>
        ensure.all(() => {
          const chain = ensure.soft([3, 1]).toBeSorted().toHaveUniqueItems().toContainInOrder([1, 3]);
          expect((chain as unknown as { value?: unknown }).value).toBeUndefined();
        })
      );
      expect(failures.map((failure) => failure.matcher)).toEqual(["toBeSorted", "toContainInOrder"]);
    });
  });

  describe("under ensure.all", () => {
    it("collects hard chains too and lists every failure in order, labels included", () => {
      let thrown: unknown;
      try {
        ensure.all(() => {
          ensure(["b", "a"], { label: "names" }).toBeSorted();
          ensure("hello", { label: "greeting" }).toStartWith("x");
          ensure("2026-01-01", { label: "created" }).toBeAfter("2026-06-01");
        });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(EnsureAggregateError);
      const failures = (thrown as EnsureAggregateError).failures;
      expect(failures.map((failure) => [failure.matcher, failure.label])).toEqual([
        ["toBeSorted", "names"],
        ["toStartWith", "greeting"],
        ["toBeAfter", "created"],
      ]);
      expect(plain((thrown as Error).message)).toContain("The array is not sorted ascending");
    });
  });

  describe("each() in soft mode", () => {
    it("keeps going after a failing element and reports all of them", () => {
      const failures = collectedBy(() =>
        ensure.all(() => {
          ensure.soft(["a", "bb", "c", "dd"]).each((element) => element.toHaveLength(1), { label: "item" });
        })
      );
      expect(failures).toHaveLength(2);
      expect(failures.map((failure) => failure.label)).toEqual(["item (index 1)", "item (index 3)"]);
    });

    it("works with the new matchers on each element", () => {
      const failures = collectedBy(() =>
        ensure.all(() => {
          ensure
            .soft([{ email: "a@b.co" }, { email: "nope" }, { email: "also nope" }])
            .each((row) => row.prop("email").toBeEmail());
        })
      );
      expect(failures.map((failure) => failure.matcher)).toEqual(["toBeEmail", "toBeEmail"]);
    });

    it("stops at the first failing element in hard mode", () => {
      const seen: number[] = [];
      expect(() =>
        ensure(["a", "bb", "dd"]).each((element, index) => {
          seen.push(index);
          element.toHaveLength(1);
        })
      ).toThrow(EnsureError);
      expect(seen).toEqual([0, 1]);
    });
  });

  describe("under resolves", () => {
    it.each(cases)("%s: checks the resolved value", async (name, subject, pass, fail) => {
      await pass((ensure(resolved(subject as never)) as any).resolves);
      const error = await asyncFailureOf(async () => fail((ensure(resolved(subject as never)) as any).resolves));
      expect(error.matcher).toBe(name);
    });

    it("works with .not on either side", async () => {
      await ensure(resolved(["b", "a"])).not.resolves.toBeSorted();
      await ensure(resolved(["b", "a"])).resolves.not.toBeSorted();
      await ensure(resolved("abc")).resolves.not.toStartWith("x");
    });

    it("carries on after a soft failure with the resolved value", async () => {
      let thrown: unknown;
      try {
        await ensure.all(async () => {
          await ensure.soft(resolved([2, 1])).resolves.toBeSorted();
          await ensure.soft(resolved("abc")).resolves.toStartWith("b");
        });
      } catch (error) {
        thrown = error;
      }
      expect((thrown as EnsureAggregateError).failures.map((failure) => failure.matcher)).toEqual([
        "toBeSorted",
        "toStartWith",
      ]);
    });
  });

  describe("under ensure.eventually", () => {
    const fast = { timeout: "2s", interval: "1ms" } as const;

    it("retries until a new matcher passes", async () => {
      let calls = 0;
      await ensure
        .eventually(() => (calls += 1) >= 3 ? ["a", "b"] : ["b", "a"], fast)
        .toBeSorted();
      expect(calls).toBe(3);
    });

    it("works with .not, and ends with the matcher's own message", async () => {
      await ensure.eventually(() => "abc", fast).not.toStartWith("x");
      const error = await asyncFailureOf(() =>
        ensure.eventually(() => "2026-01-01T12:00:03Z", { timeout: 20, interval: 1 }).toBeBefore("2026-01-01T12:00:00Z")
      );
      expect(error).toBeInstanceOf(EventuallyError);
      expect(plain(error.message)).toContain("but it is 3s later.");
    });
  });
});
