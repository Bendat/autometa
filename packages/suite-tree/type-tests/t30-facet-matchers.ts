// Claim 30 (D-212): a facet's `ensure` carries the domain matchers its context names, under the facet's polarity rules,
// and the node checks that it has them.
import type { Assert, Equal } from './schema';
import { defineFacet, defineMatcher, defineSuite } from '@autometa/suite-tree';
import type { Chain, FacetChain, FacetContext, FacetNeedError } from '@autometa/suite-tree';

const toBeOnTheMenu = defineMatcher({ check: (drink: string) => ({ pass: drink !== '' }) });
type Ms = { readonly toBeOnTheMenu: typeof toBeOnTheMenu };
declare const drinks: string[];

const menu = defineFacet(({ ensure, is }: FacetContext<{}, Ms>) => {
  is.toBeOnTheMenu();
  const chain = ensure('Latte');
  type _chain = Assert<Equal<typeof chain, FacetChain<string, Ms>>>;
  ensure('Latte').toBeOnTheMenu();
  ensure(drinks).each((drink) => drink.toBeOnTheMenu());
  ensure(drinks).toSatisfyAll((drink) => drink.toBeOnTheMenu());
  ensure.always('Latte').toBeOnTheMenu();
  // the facet's chain still narrows nothing, `always` still does
  const maybe = 'Latte' as string | undefined;
  const either = ensure(maybe).toBeDefined().value;
  type _either = Assert<Equal<typeof either, string | undefined>>;
  const sure = ensure.always(maybe).toBeDefined().value;
  type _sure = Assert<Equal<typeof sure, string>>;
  // @ts-expect-error  toBeOnTheMenu takes a string
  ensure(1).toBeOnTheMenu();
  return { has: (drink: string) => ensure(drink).toBeOnTheMenu() };
});

// a context that names no matcher has none, as before
defineFacet(({ ensure }) => {
  const chain = ensure('Latte');
  type _chain = Assert<Equal<typeof chain, FacetChain<string>>>;
  const plain: Chain<string, {}> = ensure.always('Latte');
  // @ts-expect-error  no matcher was named
  ensure('Latte').toBeOnTheMenu();
  void plain;
  return {};
});

defineSuite({ assertions: { matchers: { toBeOnTheMenu }, facets: { menu } } }).Then('has it', ({ ensure }) => {
  ensure.menu.has('Latte');
  ensure.not.menu.has('Latte');
});

defineSuite({ assertions: { facets: { menu } } }).Then('lacks it', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.menu, FacetNeedError<'facet menu needs is.toBeOnTheMenu, which this node does not provide'>>>;
});
