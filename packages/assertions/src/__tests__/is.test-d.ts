import { ensure, is, type DeepExpected, type DeepPartialExpected, type Matcher } from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed).

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

type Item = { drink: string; size: "S" | "M" | "L"; shots: number };
type Customer = { id: string; name: string };
type Order = {
  ticket: string;
  createdAt: string;
  items: Item[];
  total: number;
  customer: Customer;
  notes?: string;
  note: string | null;
  size: "S" | "M" | "L";
};
declare const order: Order;

// ---------- what each matcher value is typed as ----------
export type _any_string = Assert<Equal<ReturnType<typeof is.any<StringConstructor>>, Matcher<string>>>;
const anyNumber = is.any(Number);
export type _any_number = Assert<Equal<typeof anyNumber, Matcher<number>>>;
const anyBoolean = is.any(Boolean);
export type _any_boolean = Assert<Equal<typeof anyBoolean, Matcher<boolean>>>;
const anyBigInt = is.any(BigInt);
export type _any_bigint = Assert<Equal<typeof anyBigInt, Matcher<bigint>>>;
const anySymbol = is.any(Symbol);
export type _any_symbol = Assert<Equal<typeof anySymbol, Matcher<symbol>>>;
const anyDate = is.any(Date);
export type _any_class = Assert<Equal<typeof anyDate, Matcher<Date>>>;
const anyArray = is.any(Array);
export type _any_array = Assert<Equal<typeof anyArray, Matcher<unknown[]>>>;
const anything = is.anything();
export type _anything = Assert<Equal<typeof anything, Matcher<NonNullable<unknown>>>>;
const containing = is.stringContaining("x");
export type _string_containing = Assert<Equal<typeof containing, Matcher<string>>>;
const matching = is.stringMatching(/x/);
export type _string_matching = Assert<Equal<typeof matching, Matcher<string>>>;
const close = is.closeTo(1);
export type _close_to = Assert<Equal<typeof close, Matcher<number>>>;
const arrayOf = is.arrayContaining([1]);
export type _array_containing = Assert<Equal<typeof arrayOf, Matcher<readonly unknown[]>>>;
const notClose = is.not.closeTo(1);
export type _not_matchers_accept_anything = Assert<Equal<typeof notClose, Matcher<unknown>>>;

// ---------- matcher values are accepted by every expected-value parameter, whatever the subject ----------
ensure(order).toEqual({
  ticket: is.stringMatching(/^ord_/),
  total: is.closeTo(4.5, 2),
  customer: is.objectContaining({ name: "Sam" }),
  note: is.any(String),
  anything: is.anything(),
});
ensure(order).toMatchObject({ customer: is.objectContaining({ id: is.any(String) }) });
ensure(order).toStrictEqual({ ticket: is.any(String) });
ensure(order).toBeObjectContaining({ total: is.closeTo(1) });
ensure(order.items).toContainEqual(is.objectContaining({ drink: "Mocha" }));
ensure(order).toHaveProperty("ticket", is.any(String));
ensure([1, 2]).toBeArrayContaining([is.any(Number)]);
ensure(5).toEqual(is.stringContaining("5")); // not checked by default (see DeepExpected for the opt-in)

// ---------- DeepExpected<T>: matcher values checked against the field they stand in ----------
const exact: DeepExpected<Order> = {
  ticket: is.stringMatching(/^ord_/),
  createdAt: is.any(String),
  items: [{ drink: is.stringContaining("White"), size: is.any(String), shots: is.closeTo(2) }],
  total: is.closeTo(4.5, 2),
  customer: is.objectContaining({ name: "Sam" }),
  notes: "oat",
  note: null,
  size: is.stringMatching(/^[SML]$/), // a Matcher<string> fits a literal union
};
ensure(order).toEqual<DeepExpected<Order>>(exact);
ensure(order).toEqual<DeepExpected<Order>>({
  ...exact,
  items: is.arrayContaining([is.objectContaining({ drink: "Mocha" })]),
  customer: { id: is.any(String), name: is.anything() },
});

const partial: DeepPartialExpected<Order> = {
  customer: is.objectContaining({ id: is.any(String) }),
  items: [{ drink: "Flat White" }, { shots: is.closeTo(1) }],
  total: is.anything(),
};
ensure(order).toMatchObject<DeepPartialExpected<Order>>(partial);

// @ts-expect-error  a number matcher on a string field
const _a: DeepExpected<Order> = { ...exact, ticket: is.closeTo(1) };
// @ts-expect-error  a string matcher on a number field
const _b: DeepPartialExpected<Order> = { total: is.stringContaining("4") };
// @ts-expect-error  is.any(Number) on a string field, inside an array element
const _c: DeepPartialExpected<Order> = { items: [{ drink: is.any(Number) }] };
// @ts-expect-error  a key that the customer does not have, inside is.objectContaining
const _d: DeepPartialExpected<Order> = { customer: is.objectContaining({ nmae: "Sam" }) };
// @ts-expect-error  is.objectContaining on a number field
const _e: DeepPartialExpected<Order> = { total: is.objectContaining({ a: 1 }) };
// @ts-expect-error  an array matcher on an object field
const _f: DeepPartialExpected<Order> = { customer: is.arrayContaining([]) };
// @ts-expect-error  a string matcher does not cover a string | null field (is.optional / is.nullable come later)
const _g: DeepPartialExpected<Order> = { note: is.any(String) };
// @ts-expect-error  a plain wrong value is rejected too
const _h: DeepPartialExpected<Order> = { size: "XL" };
// @ts-expect-error  the opt-in is enforced at the call site
ensure(order).toMatchObject<DeepPartialExpected<Order>>({ ticket: is.closeTo(1) });
// @ts-expect-error  the exact form requires every field
ensure(order).toEqual<DeepExpected<Order>>({ ticket: is.any(String) });
export type _unused = [typeof _a, typeof _b, typeof _c, typeof _d, typeof _e, typeof _f, typeof _g, typeof _h];

// ---------- nothing that compiled before stops compiling ----------
ensure(order).toEqual({ ticket: "any plain value is still accepted" });
ensure(order).toMatchObject({ notAField: 1 });
declare const untyped: unknown;
ensure(untyped).toMatchObject({ anything: is.any(Number) });
ensure(order).toEqual(undefined);
export function genericSubject<T>(subject: T, expected: Partial<T>): void {
  ensure(subject).toEqual(expected);
  ensure(subject).toMatchObject({ a: 1 });
  ensure(subject).toStrictEqual(expected);
}

// The chain keeps narrowing exactly as before.
const kept = ensure(order).toMatchObject({ ticket: is.any(String) });
export type _kept_value = Assert<Equal<typeof kept.value, Order>>;

// ---------- D-37 matchers type against DeepExpected / DeepPartialExpected ----------
const withD37: DeepExpected<Order> = {
  ...exact,
  ticket: is.toBeUUID(),
  items: is.arrayOf(is.objectContaining({ drink: is.any(String) }), { length: { min: 1 } }),
  notes: is.optional(is.any(String)),
  note: is.nullable(is.any(String)),
};
ensure(order).toEqual<DeepExpected<Order>>(withD37);
ensure(order).toMatchObject<DeepPartialExpected<Order>>({
  ticket: is.ignored(),
  notes: is.absent(),
  note: is.present(),
});

// @ts-expect-error  is.arrayOf(Number) does not cover Item[]
const _i: DeepPartialExpected<Order> = { items: is.arrayOf(is.any(Number)) };
// @ts-expect-error  is.toBeUUID() does not cover number
const _j: DeepPartialExpected<Order> = { total: is.toBeUUID() };
// @ts-expect-error  is.optional(Number) does not cover string | undefined
const _k: DeepPartialExpected<Order> = { notes: is.optional(is.any(Number)) };
export type _unused_d37 = [typeof _i, typeof _j, typeof _k];
