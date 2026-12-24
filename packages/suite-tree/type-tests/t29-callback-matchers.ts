// Claim 29 (D-212): the node's matchers are on the chains a callback is given (`each`, `toSatisfyAll`, `toSatisfyAny`),
// and on the chains `map`, `pluck` and `prop` move to, which run them already.
import type { Assert, Equal } from './schema';
import { defineMatcher, defineSuite } from '@autometa/suite-tree';
import type { Chain } from '@autometa/suite-tree';

const toBeOnTheMenu = defineMatcher({ check: (drink: string) => ({ pass: drink !== '' }) });
const toBeEven = defineMatcher({ check: (n: number) => ({ pass: n % 2 === 0 }) });
type Matchers = { readonly toBeOnTheMenu: typeof toBeOnTheMenu; readonly toBeEven: typeof toBeEven };
declare const menu: { readonly data: readonly { readonly drink: string; readonly price: number; readonly tags: string[] }[] };
declare const price: number;

defineSuite({ assertions: { matchers: { toBeOnTheMenu, toBeEven } } }).Then('callbacks', ({ ensure }) => {
  ensure(menu.data).pluck('drink').toSatisfyAll((d) => d.toBeOnTheMenu());
  ensure(menu.data).pluck('drink').toSatisfyAny((d) => d.toBeOnTheMenu());
  ensure(menu.data).pluck('price').each((price) => price.toBeEven());
  ensure(menu.data).pluck('price').each((price) => price.not.toBeEven());
  ensure(menu.data).map((item) => item.price).each((price) => price.toBeEven());
  ensure(menu.data).each((item, index) => {
    type _index = Assert<Equal<typeof index, number>>;
    item.prop('drink').toBeOnTheMenu();
    item.prop('price').toBeEven();
  });
  ensure(menu.data).toSatisfyAll((item) => item.prop('drink').toBeOnTheMenu());
  ensure(menu.data).each((item) => item.prop('tags').each((tag) => tag.toBeOnTheMenu()));
  ensure.soft(menu.data).pluck('price').each((price) => price.toBeEven());
  ensure.soft(menu.data).pluck('price').toSatisfyAll((price) => price.toBeEven());
  ensure(menu.data).not.pluck('price').toSatisfyAll((price) => price.toBeEven());
  // a matcher value is still accepted
  ensure([1, 2]).toSatisfyAll(2 as never);
  const value = ensure(menu.data).pluck('price').toSatisfyAll((price) => price.toBeEven()).value;
  type _value = Assert<Equal<typeof value, number[]>>;

  // the array keeps its own type after `each`
  const after = ensure([1, 2]).each((n) => n.toBeEven()).value;
  type _after = Assert<Equal<typeof after, number[]>>;
  // a subject that is not an array has no `each`
  // @ts-expect-error  a price is a number
  ensure(price).each(() => undefined);

  // @ts-expect-error  toBeEven takes a number: not offered on a drink's name
  ensure(menu.data).pluck('drink').toSatisfyAll((d) => d.toBeEven());
  // @ts-expect-error  toBeOnTheMenu takes a string: not offered on a price
  ensure(menu.data).pluck('price').each((price) => price.toBeOnTheMenu());
  // @ts-expect-error  an element of a soft chain has no `.value`
  ensure.soft(menu.data).each((item) => item.value);
});

// a node with no matchers has the engine's chain, as before
defineSuite().Then('none', ({ ensure }) => {
  ensure(menu.data).pluck('price').each((price) => price.toBeGreaterThan(0));
  type _plain = Assert<Equal<ReturnType<typeof ensure<number>>, Chain<number, {}>>>;
});
void (null as unknown as Matchers);
