import { ensure, is, type EnsureChain, type EventuallyChain, type SoftChain } from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed).

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

interface Order {
  id: number;
  price: number;
  placedAt: string;
  status: "open" | "paid";
}
declare const orders: Order[];
declare const maybeOrders: Order[] | undefined;
declare const maybeText: string | undefined;
declare const mixed: Array<string | number>;
declare const anything: unknown;
declare const when: Date | string | undefined;

// ---------- toSatisfyAll / toSatisfyAny: the callback gets the element's chain ----------
ensure(orders).toSatisfyAll((order, index) => {
  export_chain(order);
  export_number(index);
  export_number(order.value.price);
  order.prop("status").toBe("open");
});
declare function export_chain(chain: EnsureChain<Order>): void;
declare function export_number(value: number): void;

// a matcher value must be able to accept the element type
ensure(["a", "b"]).toSatisfyAll(is.any(String));
ensure(orders).toSatisfyAll(is.objectContaining({ id: 1 }));
// @ts-expect-error  a matcher for numbers cannot check strings
ensure(["a", "b"]).toSatisfyAll(is.any(Number));
// @ts-expect-error  neither a matcher nor a function
ensure(orders).toSatisfyAll("open");
// @ts-expect-error  the element is an Order, which has no `nope`
ensure(orders).toSatisfyAll((order) => order.prop("nope"));

// toSatisfyAny takes any matcher: "is some element a string?" is the question
ensure(mixed).toSatisfyAny(is.any(String));
ensure(mixed).toSatisfyAny((element) => element.toBeTypeOf("string"));
ensure(anything).toSatisfyAll(is.anything());
ensure(anything).toSatisfyAny(is.any(String));

// ---------- the subject narrows to an array, and a negated chain keeps its type ----------
const sorted = ensure(maybeOrders).toBeSorted({ by: "price" });
export type _sorted_narrows = Assert<Equal<typeof sorted.value, Order[]>>;
const negatedSorted = ensure(maybeOrders).not.toBeSorted();
export type _negated_keeps = Assert<Equal<typeof negatedSorted.value, Order[] | undefined>>;
const fromUnknown = ensure(anything).toContainExactly([1]);
export type _unknown_becomes_array = Assert<Equal<typeof fromUnknown.value, readonly unknown[]>>;
ensure(orders).toContainExactly([{ id: 1 }]).toContainInOrder([is.anything()]).toHaveUniqueItems();

// ---------- toBeSorted and toHaveUniqueItems: `by` is a key of the element, or a function ----------
ensure(orders).toBeSorted({ by: "price", order: "desc" });
ensure(orders).toBeSorted({ by: (order) => order.placedAt });
ensure([3, 1]).toBeSorted({ order: "asc" });
ensure(orders).toHaveUniqueItems({ by: "id" });
ensure(orders).toHaveUniqueItems({ by: (order) => order.id });
// @ts-expect-error  Order has no `cost`
ensure(orders).toBeSorted({ by: "cost" });
// @ts-expect-error  the order is "asc" or "desc"
ensure(orders).toBeSorted({ order: "up" });
// @ts-expect-error  Order has no `sku`
ensure(orders).toHaveUniqueItems({ by: "sku" });
// @ts-expect-error  the function gets an Order
ensure(orders).toBeSorted({ by: (order: string) => order });

// ---------- toHaveLength: a number, or a range with at least one bound ----------
ensure(orders).toHaveLength(2);
ensure(orders).toHaveLength({ min: 1, max: 3 });
ensure("abc").toHaveLength({ max: 3 });
// @ts-expect-error  a range needs a min, a max or both
ensure(orders).toHaveLength({});
// @ts-expect-error  min is a number
ensure(orders).toHaveLength({ min: "1" });

// ---------- string matchers narrow to string ----------
const started = ensure(maybeText).toStartWith("a");
export type _string_narrows = Assert<Equal<typeof started.value, string>>;
const fromUnknownString = ensure(anything).toBeUUID();
export type _unknown_becomes_string = Assert<Equal<typeof fromUnknownString.value, string>>;
const negatedText = ensure(maybeText).not.toEndWith("x");
export type _string_negated_keeps = Assert<Equal<typeof negatedText.value, string | undefined>>;
ensure("a").toEqualIgnoringCase("A").toEqualIgnoringWhitespace("a").toBeEmail().toBeURL().toBeJSON();
ensure("a\nb").toMatchLines(["a", /b/, is.stringContaining("b")]);
ensure("Hello").toContain("hello", { ignoreCase: true });
// @ts-expect-error  the prefix is a string
ensure("a").toStartWith(1);
// @ts-expect-error  a line is text, a RegExp or a matcher value
ensure("a").toMatchLines([1]);
// @ts-expect-error  ignoreCase is a boolean
ensure("a").toContain("a", { ignoreCase: "yes" });

// ---------- date matchers read a Date, an ISO string or epoch milliseconds ----------
const dated = ensure(when).toBeBefore("2026-01-01");
export type _date_narrows = Assert<Equal<typeof dated.value, Date | string>>;
ensure(new Date()).toBeWithin(Date.now(), { seconds: 5 });
ensure("2026-01-01").toBeWithin(new Date(), { minutes: 1 });
ensure(0).toBeWithin("2026-01-01", { ms: 250 });
ensure(new Date()).toBeAfter(new Date()).toBeBetween("2026-01-01", 5).toBeSameDay("2026-01-01", "Europe/Dublin");
// @ts-expect-error  give exactly one unit
ensure(new Date()).toBeWithin(0, { seconds: 1, ms: 1 });
// @ts-expect-error  give a unit
ensure(new Date()).toBeWithin(0, {});
// @ts-expect-error  hours are not a unit
ensure(new Date()).toBeWithin(0, { hours: 1 });
// @ts-expect-error  a boolean is not a date
ensure(new Date()).toBeBefore(true);
// @ts-expect-error  the time zone is a name
ensure(new Date()).toBeSameDay(0, 1);

// ---------- soft, resolves and eventually offer them, with their usual types ----------
const soft = ensure.soft(orders).toBeSorted({ by: "price" }).toHaveUniqueItems({ by: "id" });
export type _soft_stays_soft = Assert<Equal<typeof soft, SoftChain<Order[]>>>;
// @ts-expect-error  no .value on a soft chain
ensure.soft(maybeText).toStartWith("a").value;

declare const orderPromise: Promise<Order[] | undefined>;
async function asyncCases() {
  const resolved = await ensure(orderPromise).resolves.toBeSorted({ by: "price" });
  export_orders(resolved.value);
  await ensure(orderPromise).resolves.not.toBeEmpty();
  await ensure(Promise.resolve("a@b.co")).resolves.toBeEmail();
  await ensure(Promise.resolve(new Date())).resolves.toBeWithin(0, { seconds: 1 });
  // @ts-expect-error  `cost` is not a key of Order
  await ensure(orderPromise).resolves.toBeSorted({ by: "cost" });

  const eventually = ensure.eventually(() => orders, { timeout: "1s" });
  export_eventually(eventually);
  await eventually.toSatisfyAll(is.objectContaining({ status: "paid" }));
  await ensure.eventually(() => "abc", { timeout: "1s" }).toStartWith("a");
  await ensure.eventually(() => orders, { timeout: "1s" }).not.toHaveUniqueItems();
}
declare function export_orders(orders: Order[]): void;
declare function export_eventually(chain: EventuallyChain<Order[]>): void;
void asyncCases;
