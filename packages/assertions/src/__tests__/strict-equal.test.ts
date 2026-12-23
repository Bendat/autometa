import { describe, expect, it } from "vitest";

import { EnsureError, ensure, is } from "../index";
import { asyncFailureOf, collectedBy, failureOf, plain } from "./helpers/failure";

class Order {
  constructor(readonly drink = "Latte") {}
}

class Refund {
  constructor(readonly drink = "Latte") {}
}

const like = { drink: "Latte" };
const fast = { timeout: "20ms", interval: "1ms" } as const;

describe("toStrictEqual compares prototypes", () => {
  it.each([
    ["a class instance and a plain object", new Order(), like],
    ["a plain object and a class instance", like, new Order()],
    ["instances of two classes", new Order(), new Refund()],
    ["an object without a prototype and a plain object", Object.assign(Object.create(null), like), like],
    ["a nested property", { order: new Order() }, { order: like }],
    ["an array item", [new Order()], [like]],
    ["a map value", new Map([["a", new Order()]]), new Map([["a", like]])],
    ["a set member", new Set([new Order()]), new Set([like])],
  ])("fails for %s with the same fields, and passes under .not", (_, actual, expected) => {
    const failure = failureOf(() => ensure<unknown>(actual).toStrictEqual(expected));
    expect(failure.matcher).toBe("toStrictEqual");
    expect(plain(failure.message)).toContain("including prototypes");
    ensure<unknown>(actual).not.toStrictEqual(expected);
    ensure<unknown>(actual).toEqual(expected);
  });

  it("passes for instances of the same class, and fails under .not", () => {
    ensure(new Order()).toStrictEqual(new Order());
    ensure({ order: [new Order()] }).toStrictEqual({ order: [new Order()] });
    expect(() => ensure(new Order()).not.toStrictEqual(new Order())).toThrow(EnsureError);
  });

  it("compares prototypes under soft and all", () => {
    const failures = collectedBy(() =>
      ensure.all(() => {
        ensure.soft<unknown>(new Order()).toStrictEqual(like);
        ensure<unknown>(new Order()).toStrictEqual(like);
      })
    );
    expect(failures.map((failure) => failure.matcher)).toEqual(["toStrictEqual", "toStrictEqual"]);
  });

  it("compares prototypes on a resolved value", async () => {
    const failure = await asyncFailureOf(() =>
      ensure(Promise.resolve<unknown>(new Order())).resolves.toStrictEqual(like)
    );
    expect(plain(failure.message)).toContain("including prototypes");
    await ensure(Promise.resolve<unknown>(new Order())).resolves.not.toStrictEqual(like);
  });

  it("compares prototypes on a polled value", async () => {
    await expect(
      Promise.resolve(ensure.eventually<unknown>(() => new Order(), fast).toStrictEqual(like))
    ).rejects.toThrow("including prototypes");
    await ensure.eventually<unknown>(() => new Order(), fast).not.toStrictEqual(like);
  });

  it("still lets a matcher value stand in for an instance", () => {
    ensure({ order: new Order() }).toStrictEqual({ order: is.any(Order) });
    ensure({ order: new Order() }).toStrictEqual({ order: is.objectContaining({ drink: "Latte" }) });
    ensure([new Order()]).toStrictEqual(is.arrayContaining([new Order()]));
    ensure(new Order()).toStrictEqual(Object.assign(new Order(), { drink: is.present() }));
  });
});

describe("toStrictEqual keeps missing apart from undefined", () => {
  it.each([
    ["an undefined property", { drink: "Latte", note: undefined }, { drink: "Latte" }],
    ["a missing property", { drink: "Latte" }, { drink: "Latte", note: undefined }],
    ["a hole at the start", [, 1], [undefined, 1]], // eslint-disable-line no-sparse-arrays
    ["an undefined item", [undefined, 1], [, 1]], // eslint-disable-line no-sparse-arrays
    ["a nested hole", { sizes: [1, , 3] }, { sizes: [1, undefined, 3] }], // eslint-disable-line no-sparse-arrays
    ["an array of holes and an empty one", new Array(2), []],
  ])("fails for %s", (_, actual, expected) => {
    failureOf(() => ensure<unknown>(actual).toStrictEqual(expected));
    ensure<unknown>(actual).not.toStrictEqual(expected);
  });
});
