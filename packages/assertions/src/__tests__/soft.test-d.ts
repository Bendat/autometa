import { ensure, type EnsureChain, type SoftChain, type SoftNegatedChain } from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed).

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

declare const maybe: string | undefined;
declare const rows: Array<{ id: number; name: string }>;

// ---------- ensure.soft(x) returns a SoftChain with no .value ----------
const soft = ensure.soft(maybe);
export type _soft_is_soft_chain = Assert<Equal<typeof soft, SoftChain<string | undefined>>>;

// @ts-expect-error  Property 'value' does not exist on type 'SoftChainInternal<string | undefined, false>'
soft.value;
// @ts-expect-error  nor after a matcher
ensure.soft(maybe).toBeDefined().value;
// @ts-expect-error  nor after .not
ensure.soft(maybe).not.toBe("x").value;
// @ts-expect-error  nor after navigation
ensure.soft(rows).prop("length").value;
// @ts-expect-error  nor after map
ensure.soft(rows).map((row) => row.id).value;
// @ts-expect-error  nor on element chains in each
ensure.soft(rows).each((row) => row.value);

// A hard chain still has it.
const hard = ensure(maybe);
export type _hard_has_value = Assert<Equal<typeof hard, EnsureChain<string | undefined>>>;
export type _hard_value_type = Assert<Equal<typeof hard.value, string | undefined>>;
export type _hard_narrows = Assert<Equal<ReturnType<typeof hard.toBeDefined>["value"], string>>;

// ---------- the soft chain keeps the subject type and the same matchers ----------
const stay = ensure.soft(maybe).toBeDefined();
export type _soft_does_not_narrow = Assert<Equal<typeof stay, SoftChain<string | undefined>>>;
const negated = ensure.soft(1).not;
export type _soft_not = Assert<Equal<typeof negated, SoftNegatedChain<number>>>;
export type _soft_not_not = Assert<Equal<typeof negated.not, SoftChain<number>>>;

ensure.soft(1).toBe(1).toBeGreaterThan(0).toBeCloseTo(1);
ensure.soft("x").toMatch(/x/).toContain("x").toHaveLength(1);
ensure.soft({ a: 1 }).toEqual({ a: 1 }).toMatchObject({ a: 1 }).toHaveProperty("a", 1);
// @ts-expect-error  toBe is typed against the subject, like the hard chain
ensure.soft(1).toBe("one");

// navigation keeps typing
ensure.soft(rows).prop("length").toBe(1);
ensure.soft(rows).pluck("name").toEqual(["a"]);
ensure.soft(rows).map((row) => row.id).toEqual([1]);
ensure.soft(rows).each((row) => row.prop("id").toBeGreaterThan(0));
// @ts-expect-error  not a key of the row
ensure.soft(rows).pluck("nope");

// function subjects and the async matcher
const thrown = ensure.soft(() => JSON.parse("{")).toThrow(SyntaxError);
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON.parse returns any
export type _soft_function_subject = Assert<Equal<typeof thrown, SoftChain<() => any>>>;
export async function softRejects(): Promise<void> {
  const next = await ensure.soft(Promise.resolve(1)).rejects.toThrow();
  // @ts-expect-error  the chain after rejects.toThrow is soft too: no .value
  next.value;
  next.toBeDefined();
}

// ---------- ensure.all ----------
const sync = ensure.all(() => 42);
export type _all_sync = Assert<Equal<typeof sync, number>>;
const async = ensure.all(async () => "x");
export type _all_async = Assert<Equal<typeof async, Promise<string>>>;
const voided = ensure.all(() => {
  ensure(1).toBe(1);
});
export type _all_void = Assert<Equal<typeof voided, void>>;
