import { describe, expect, it } from "vitest";

import { ensure, is } from "../index";
import { failureOf, plain } from "./helpers/failure";

const orders = [
  { id: 1, total: 5, status: "paid" },
  { id: 2, total: -1, status: "paid" },
  { id: 3, total: 0, status: "open" },
];

describe("toSatisfyAll", () => {
  it("passes when every element satisfies a callback or a matcher value", () => {
    ensure(orders).toSatisfyAll((order) => order.prop("id").toBeGreaterThan(0));
    ensure(["a", "b"]).toSatisfyAll(is.any(String));
    ensure([] as number[]).toSatisfyAll((element) => element.toBe(1));
  });

  it("names each failing element by index and shows the inner assertion's message", () => {
    const error = failureOf(() =>
      ensure(orders, { label: "orders" }).toSatisfyAll((order) => order.prop("total").toBeGreaterThan(0))
    );
    const message = plain(error.message);
    expect(error.matcher).toBe("toSatisfyAll");
    expect(message).toContain("2 of 3 elements did not satisfy the callback.");
    expect(message).toContain('orders[1]: {"id": 2, "status": "paid", "total": -1}');
    expect(message).toContain("toBeGreaterThan: Expected value to be greater than 0");
    expect(message).toContain("Received: -1");
    expect(message).toContain('orders[2]: {"id": 3, "status": "open", "total": 0}');
    expect(message).not.toContain("orders[0]");
  });

  it("says which matcher value an element did not match", () => {
    const error = failureOf(() => ensure(["a", 2, "c"]).toSatisfyAll(is.any(String) as never));
    const message = plain(error.message);
    expect(message).toContain("1 of 3 elements did not satisfy Any<String>.");
    expect(message).toContain("received[1]: 2");
    expect(message).toContain("does not match Any<String>");
  });

  it("counts a callback that returns false as a failure, and one that returns anything else as a pass", () => {
    const error = failureOf(() => ensure([1, 2, 3]).toSatisfyAll((element) => element.value < 3));
    expect(plain(error.message)).toContain("received[2]: 3");
    expect(plain(error.message)).toContain("the callback returned false");
    ensure([1, 2]).toSatisfyAll((element) => element.value < 3);
    ensure([1, 2]).toSatisfyAll((element) => element.toBeGreaterThan(0));
  });

  it("lists at most ten failing elements and says how many more there are", () => {
    const error = failureOf(() =>
      ensure(Array.from({ length: 14 }, (_, index) => index)).toSatisfyAll(
        (element) => element.toBeLessThan(0)
      )
    );
    const message = plain(error.message);
    expect(message).toContain("14 of 14 elements did not satisfy the callback.");
    expect(message).toContain("received[9]");
    expect(message).not.toContain("received[10]:");
    expect(message).toContain("... and 4 more");
  });

  it("with .not passes when some element fails, and fails when all satisfy", () => {
    ensure(orders).not.toSatisfyAll((order) => order.prop("total").toBeGreaterThan(0));
    const error = failureOf(() =>
      ensure([1, 2]).not.toSatisfyAll((element) => element.toBeGreaterThan(0))
    );
    expect(plain(error.message)).toContain(
      "Expected at least one element not to satisfy the callback, but all 2 elements did."
    );
  });

  it("fails for a subject that is not an array, even with .not", () => {
    expect(plain(failureOf(() => ensure("abc").toSatisfyAll(is.anything())).message)).toContain(
      "Expected value to be an array"
    );
    expect(() => ensure(undefined).not.toSatisfyAll(is.anything())).toThrow(
      "Expected value to be an array"
    );
  });

  it("rejects an argument that is neither a function nor a matcher value", () => {
    const error = failureOf(() => ensure([1]).toSatisfyAll("nope" as never));
    expect(plain(error.message)).toContain("Expected the argument to be a matcher value");
  });

  it("lets an error that is not an assertion through, and refuses a callback that returns a promise", () => {
    expect(() =>
      ensure([1]).toSatisfyAll(() => {
        throw new RangeError("boom");
      })
    ).toThrow(RangeError);
    expect(() => ensure([1]).toSatisfyAll(async () => undefined)).toThrow(/must be synchronous/);
  });

  it("checks the elements with a hard chain even inside ensure.all", () => {
    // A hard ensure(...) inside the callback is not collected: that would read as a pass.
    expect(() =>
      ensure.all(() => {
        ensure([1, 2]).toSatisfyAny((element) => {
          ensure(element.value).toBe(99);
        });
      })
    ).toThrow(/None of the 2 elements satisfied the callback/);
  });
});

describe("toSatisfyAny", () => {
  it("passes when one element satisfies the check", () => {
    ensure(orders).toSatisfyAny((order) => order.prop("status").toBe("open"));
    ensure([1, "a"]).toSatisfyAny(is.any(String));
  });

  it("says why each element did not, and that an empty array has nothing to satisfy it", () => {
    const error = failureOf(() =>
      ensure(orders, { label: "orders" }).toSatisfyAny((order) => order.prop("status").toBe("shipped"))
    );
    const message = plain(error.message);
    expect(message).toContain("None of the 3 elements satisfied the callback.");
    expect(message).toContain("orders[0]");
    expect(message).toContain("orders[2]");
    expect(message).toContain('Received: "open"');
    expect(plain(failureOf(() => ensure([]).toSatisfyAny(is.anything())).message)).toContain(
      "but the array is empty"
    );
  });

  it("with .not names the elements that do satisfy the check", () => {
    ensure(orders).not.toSatisfyAny((order) => order.prop("status").toBe("shipped"));
    const message = plain(
      failureOf(() => ensure(orders).not.toSatisfyAny((order) => order.prop("status").toBe("open")))
        .message
    );
    expect(message).toContain("Expected no element to satisfy the callback, but 1 element did.");
    expect(message).toContain("received[2]");
  });
});

describe("toContainExactly", () => {
  it("ignores order and matches duplicates one for one", () => {
    ensure(["b", "a", "c"]).toContainExactly(["a", "b", "c"]);
    ensure([1, 1, 2]).toContainExactly([2, 1, 1]);
    ensure([{ id: 1 }, { id: 2 }]).toContainExactly([{ id: 2 }, { id: 1 }]);
  });

  it("accepts matcher values, pairing them with the items they can take", () => {
    ensure(["a", "b"]).toContainExactly([is.any(String), "a"]);
    ensure([{ id: 1, n: "x" }, { id: 2 }]).toContainExactly([is.objectContaining({ id: 2 }), { id: 1, n: "x" }]);
  });

  it("lists what is missing and what is unexpected", () => {
    const message = plain(
      failureOf(() => ensure(["a", "b", "c", "d"]).toContainExactly(["c", "a", "x"])).message
    );
    expect(message).toContain("expected 3 items, received 4 items");
    expect(message).toContain('Missing from received (expected, but not found):\n  - "x"');
    expect(message).toContain('Unexpected in received (found, but not expected):\n  + [1] "b"\n  + [3] "d"');
  });

  it("treats a repeated item as a different count", () => {
    const message = plain(failureOf(() => ensure(["a"]).toContainExactly(["a", "a"])).message);
    expect(message).toContain('- "a"');
    expect(message).not.toContain("Unexpected");
  });

  it("works with .not", () => {
    ensure([1, 2]).not.toContainExactly([1]);
    expect(() => ensure([1, 2]).not.toContainExactly([2, 1])).toThrow(
      "not to contain exactly these items"
    );
  });

  it("fails for a subject that is not an array", () => {
    expect(() => ensure(new Set([1])).toContainExactly([1])).toThrow("Expected value to be an array");
  });
});

describe("toContainInOrder", () => {
  it("passes when the items appear in order, with other items between them", () => {
    ensure(["a", "x", "b", "y", "c"]).toContainInOrder(["a", "b", "c"]);
    ensure([1, 2, 3]).toContainInOrder([]);
    ensure([{ id: 1 }, { id: 2 }]).toContainInOrder([is.objectContaining({ id: 1 }), { id: 2 }]);
  });

  it("names the first expected item that is out of place", () => {
    const message = plain(failureOf(() => ensure(["a", "b", "c"]).toContainInOrder(["c", "a"])).message);
    expect(message).toContain(
      'Expected item 1 "a" comes after item 0 (at index 2), but it is only at index 0, before it.'
    );
  });

  it("names the first expected item that is missing", () => {
    const message = plain(failureOf(() => ensure(["a", "b"]).toContainInOrder(["a", "z"])).message);
    expect(message).toContain('Expected item 1 "z" is not in the array. Item 0 was found, at index 0.');
    expect(plain(failureOf(() => ensure(["a", "b"]).toContainInOrder(["z"])).message)).toContain(
      'Expected item 0 "z" is not in the array.'
    );
  });

  it("works with .not", () => {
    ensure(["a", "b"]).not.toContainInOrder(["b", "a"]);
    expect(plain(failureOf(() => ensure(["a", "b"]).not.toContainInOrder(["a", "b"])).message)).toContain(
      "They are at indexes 0, 1."
    );
  });
});

describe("toBeSorted", () => {
  it("accepts ascending by default, equal neighbours, and empty or single arrays", () => {
    ensure([1, 2, 2, 3]).toBeSorted();
    ensure([]).toBeSorted();
    ensure([1]).toBeSorted({ order: "desc" });
    ensure(["a", "b", "c"]).toBeSorted();
    ensure([2n, 3n]).toBeSorted();
    ensure([new Date(1), new Date(2)]).toBeSorted();
  });

  it("sorts descending with order", () => {
    ensure([3, 2, 2, 1]).toBeSorted({ order: "desc" });
    expect(plain(failureOf(() => ensure([1, 2]).toBeSorted({ order: "desc" })).message)).toContain(
      "not sorted descending"
    );
  });

  it("reads a property name or a function with by", () => {
    ensure([{ price: 1 }, { price: 2 }]).toBeSorted({ by: "price" });
    ensure([{ price: 2 }, { price: 1 }]).toBeSorted({ by: (item) => -item.price });
    ensure([{ at: "2026-01-01" }, { at: "2026-01-02" }]).toBeSorted({ by: "at" });
  });

  it("shows the first pair out of order", () => {
    const message = plain(failureOf(() => ensure([1, 2, 5, 4, 6]).toBeSorted()).message);
    expect(message).toContain(
      "The array is not sorted ascending. The first pair out of order is received[2] and received[3]:"
    );
    expect(message).toContain("received[2]: 5");
    expect(message).toContain("received[3]: 4");
  });

  it("shows the keys when sorting by one", () => {
    const message = plain(
      failureOf(() => ensure([{ price: 3 }, { price: 1 }]).toBeSorted({ by: "price" })).message
    );
    expect(message).toContain("not sorted ascending by `price`");
    expect(message).toContain('received[0]: {"price": 3}  (`price`: 3)');
  });

  it("says when values cannot be compared", () => {
    expect(() => ensure([1, "a"]).toBeSorted()).toThrow("one is a number, the other a string");
    expect(() => ensure([1, undefined]).toBeSorted()).toThrow(
      "undefined is not a number, bigint, string or valid Date"
    );
    expect(() => ensure([1, 2]).toBeSorted({ by: "x" as never })).toThrow("Cannot read `x` of received[0]");
    // not an assertion that passes for the wrong reason
    expect(() => ensure([1, "a"]).not.toBeSorted()).toThrow("Cannot compare");
  });

  it("checks comparability past the first out-of-order pair, plain or negated", () => {
    // [2, 1] is out of order, but 1 and "a" cannot be compared: that must fail, not pass the .not
    expect(() => ensure([2, 1, "a"]).toBeSorted()).toThrow("Cannot compare received[1] with received[2]");
    expect(() => ensure([2, 1, "a"]).not.toBeSorted()).toThrow(
      "Cannot compare received[1] with received[2]: one is a number, the other a string."
    );
    expect(() => ensure([3, 1, 2, undefined]).not.toBeSorted()).toThrow("undefined is not a number");
    expect(() => ensure([{ n: 2 }, { n: 1 }, { n: "x" }]).toBeSorted({ by: "n" })).toThrow("Cannot compare");
    expect(() => ensure([{ n: 2 }, { n: 1 }, { n: "x" }]).not.toBeSorted({ by: "n" })).toThrow("Cannot compare");
    expect(() => ensure([2, 1, 3]).not.toBeSorted()).not.toThrow();
  });

  it("still reports the first out-of-order pair when everything is comparable", () => {
    const message = plain(failureOf(() => ensure([1, 3, 2, 0]).toBeSorted()).message);
    expect(message).toContain("The first pair out of order is received[1] and received[2]");
    expect(() => ensure([3, 2, 1]).not.toBeSorted()).not.toThrow();
  });

  it("works with .not", () => {
    ensure([2, 1]).not.toBeSorted();
    expect(plain(failureOf(() => ensure([1, 2]).not.toBeSorted()).message)).toContain(
      "Expected the array not to be sorted ascending, but it is."
    );
  });
});

describe("toHaveUniqueItems", () => {
  it("passes when no two items are equal", () => {
    ensure([1, 2, 3]).toHaveUniqueItems();
    ensure([{ id: 1 }, { id: 2 }]).toHaveUniqueItems();
    ensure([{ id: 1, n: "a" }, { id: 1, n: "b" }]).toHaveUniqueItems();
  });

  it("names each item that repeats an earlier one", () => {
    const message = plain(failureOf(() => ensure([1, 2, 1, 2, 3]).toHaveUniqueItems()).message);
    expect(message).toContain("2 items repeat an earlier item.");
    expect(message).toContain("received[2] repeats received[0]: 1");
    expect(message).toContain("received[3] repeats received[1]: 2");
  });

  it("compares a key with by", () => {
    ensure([{ id: 1, n: "a" }, { id: 2, n: "a" }]).toHaveUniqueItems({ by: "id" });
    ensure([{ id: 1 }, { id: 2 }]).toHaveUniqueItems({ by: (item) => item.id % 10 });
    const message = plain(
      failureOf(() => ensure([{ id: 1 }, { id: 1 }]).toHaveUniqueItems({ by: "id" })).message
    );
    expect(message).toContain("1 item repeats an earlier item (by `id`).");
    expect(message).toContain("received[1] repeats received[0], both have `id` 1");
  });

  it("works with .not", () => {
    ensure([1, 1]).not.toHaveUniqueItems();
    expect(plain(failureOf(() => ensure([1, 2]).not.toHaveUniqueItems()).message)).toContain(
      "all 2 items are unique"
    );
  });
});

describe("toHaveLength with a range", () => {
  it("accepts a length within min and max, inclusive, or either bound alone", () => {
    ensure([1, 2, 3]).toHaveLength({ min: 1, max: 3 });
    ensure([1, 2, 3]).toHaveLength({ min: 3 });
    ensure("abc").toHaveLength({ max: 3 });
    ensure([1, 2, 3]).toHaveLength(3);
  });

  it("says how far outside the range the length is", () => {
    expect(plain(failureOf(() => ensure([1, 2, 3, 4, 5]).toHaveLength({ min: 1, max: 3 })).message)).toContain(
      "Length is 2 above the maximum: expected between 1 and 3 items, received 5"
    );
    expect(plain(failureOf(() => ensure("ab").toHaveLength({ min: 5 })).message)).toContain(
      "Length is 3 below the minimum: expected at least 5 characters, received 2"
    );
  });

  it("works with .not", () => {
    ensure([1]).not.toHaveLength({ min: 2 });
    expect(plain(failureOf(() => ensure([1, 2]).not.toHaveLength({ max: 2 })).message)).toContain(
      "Expected length not to be at most 2, but it is 2"
    );
  });

  it("rejects a range that cannot be satisfied", () => {
    expect(() => ensure([]).toHaveLength({})).toThrow("a `min`, a `max` or both");
    expect(() => ensure([]).toHaveLength({ min: 3, max: 1 })).toThrow("`min` not to be greater than `max`");
    expect(() => ensure([]).toHaveLength({ min: -1 })).toThrow("whole numbers that are not negative");
  });
});

describe("toBeEmpty", () => {
  it("accepts empty strings, arrays, Maps, Sets, iterables and objects", () => {
    ensure("").toBeEmpty();
    ensure([]).toBeEmpty();
    ensure(new Map()).toBeEmpty();
    ensure(new Set()).toBeEmpty();
    ensure({}).toBeEmpty();
    ensure(new Set().values()).toBeEmpty();
  });

  it("says how much there is", () => {
    expect(plain(failureOf(() => ensure([1, 2, 3]).toBeEmpty()).message)).toContain("but it has 3 items");
    expect(plain(failureOf(() => ensure("ab").toBeEmpty()).message)).toContain("but it has 2 characters");
    expect(plain(failureOf(() => ensure({ a: 1 }).toBeEmpty()).message)).toContain("but it has 1 property");
    expect(plain(failureOf(() => ensure({ a: 1, b: 2 }).toBeEmpty()).message)).toContain("2 properties");
    expect(plain(failureOf(() => ensure(new Set([1])).toBeEmpty()).message)).toContain("1 item");
  });

  it("works with .not, and fails for a value that has no size", () => {
    ensure([1]).not.toBeEmpty();
    expect(plain(failureOf(() => ensure([]).not.toBeEmpty()).message)).toContain(
      "Expected value not to be empty, but it is."
    );
    expect(() => ensure(null).toBeEmpty()).toThrow("Expected value to be a string, an array");
    expect(() => ensure(5).not.toBeEmpty()).toThrow("Expected value to be a string, an array");
  });
});

describe("sparse arrays: a hole is an undefined element", () => {
  // eslint-disable-next-line no-sparse-arrays
  const holey = (): unknown[] => [1, , 3];

  it("toContainExactly counts holes", () => {
    expect(() => ensure(new Array(1)).toContainExactly([])).toThrow("expected 0 items, received 1 item");
    expect(() => ensure([]).toContainExactly(new Array(1))).toThrow("Missing from received");
    ensure(new Array(2)).toContainExactly([undefined, undefined]);
    ensure(holey()).toContainExactly([1, undefined, 3]);
    expect(() => ensure(holey()).toContainExactly([1, 3])).toThrow("Unexpected in received");
  });

  it("toContainInOrder reads holes as undefined, in the array and in the items", () => {
    ensure(holey()).toContainInOrder([1, undefined, 3]);
    expect(() => ensure([1, 3]).toContainInOrder([1, undefined, 3])).toThrow("is not in the array");
    ensure([1, 2]).toContainInOrder(new Array(0));
    expect(() => ensure([1, 2]).toContainInOrder(new Array(1))).toThrow("is not in the array");
  });

  it("toSatisfyAll and toSatisfyAny visit holes", () => {
    const seen: unknown[] = [];
    expect(() =>
      ensure(holey()).toSatisfyAll((element) => {
        seen.push(element.value);
        element.toBeDefined();
      })
    ).toThrow("received[1]: undefined");
    expect(seen).toEqual([1, undefined, 3]);
    ensure(holey()).toSatisfyAny((element) => element.toBeUndefined());
    expect(() => ensure(new Array(1)).not.toSatisfyAll(is.anything())).not.toThrow();
  });

  it("toBeSorted reports a hole as an element that cannot be compared", () => {
    expect(() => ensure(holey()).toBeSorted()).toThrow("received[1]: undefined is not a number");
    expect(() => ensure(new Array(2)).toBeSorted()).toThrow("Cannot compare received[0]");
  });

  it("toHaveUniqueItems sees two holes as repeated", () => {
    expect(() => ensure(new Array(2)).toHaveUniqueItems()).toThrow("received[1] repeats received[0]");
    ensure(holey()).toHaveUniqueItems();
  });

  it("toBeEmpty says a sparse array has items", () => {
    expect(() => ensure(new Array(2)).toBeEmpty()).toThrow("it has 2 items");
  });
});

describe("toBeEmpty on a plain object", () => {
  it("reads own enumerable keys, whatever its length property says", () => {
    expect(() => ensure({ length: 0, data: "x" }).toBeEmpty()).toThrow("but it has 2 properties");
    expect(() => ensure({ length: 0 }).toBeEmpty()).toThrow("but it has 1 property");
    ensure({ length: 3 }).not.toBeEmpty();
    ensure({}).toBeEmpty();
  });

  it("counts own enumerable symbol keys as properties", () => {
    const data = Symbol("data");
    expect(() => ensure({ [data]: 1 }).toBeEmpty()).toThrow("but it has 1 property");
    expect(() => ensure({ a: 1, [data]: 1 }).toBeEmpty()).toThrow("but it has 2 properties");
    ensure({ [data]: 1 }).not.toBeEmpty();
    expect(plain(failureOf(() => ensure({ [data]: 1 }).toBeEmpty()).message)).toContain("but it has 1 property");
    // a symbol key that is not enumerable is not a property of the object's contents
    const hidden = Object.defineProperty({}, Symbol("hidden"), { value: 1, enumerable: false });
    ensure(hidden).toBeEmpty();
  });

  it("still reads typed arrays, array-likes the platform defines, Maps and Sets by size", () => {
    ensure(new Uint8Array(0)).toBeEmpty();
    expect(() => ensure(new Uint8Array(2)).toBeEmpty()).toThrow("it has 2 items");
    ensure(new Map()).toBeEmpty();
  });
});

describe("a callback that returns a promise", () => {
  it("leaves no unhandled rejection behind when the promise rejects", async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", record);
    try {
      const rejecting = async (): Promise<void> => {
        throw new Error("late failure");
      };
      expect(() => ensure([1]).toSatisfyAll(rejecting)).toThrow(/must be synchronous/);
      expect(() => ensure([1]).toSatisfyAny(rejecting)).toThrow(/must be synchronous/);
      // Unhandled rejections are reported once the microtask queue has drained and a tick passed.
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off("unhandledRejection", record);
    }
    expect(unhandled).toEqual([]);
  });
});
