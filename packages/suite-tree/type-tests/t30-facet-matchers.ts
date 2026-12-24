// Claim 30 (D-212): a facet's `ensure` carries the domain matchers its context names, under the facet's polarity rules,
// and the node checks that it has them.
import type { Assert, Equal } from './schema';
import { defineFacet, defineMatcher, defineSuite } from '@autometa/suite-tree';
import type { Chain, FacetChain, FacetContext, FacetNeedError, Narrowing } from '@autometa/suite-tree';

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

// ---- the node's matcher has to take what the facet's context says it passes, not only have the name
type Mismatch = FacetNeedError<'facet menu needs is.toBeOnTheMenu with the subject, arguments and narrowing its context names, which this node does not provide'>;
const sameShape = defineMatcher({ check: (drink: string) => ({ pass: drink !== '' }) });
const wider = defineMatcher({ check: (drink: string | number, size?: string) => ({ pass: drink !== size }) });
const moreArgs = defineMatcher({ check: (drink: string, size: string) => ({ pass: drink !== size }) });
const otherSubject = defineMatcher({ check: (price: number) => ({ pass: price > 0 }) });
const narrower = defineMatcher({ check: (drink: 'Latte') => ({ pass: drink === 'Latte' }) });

defineSuite({ assertions: { matchers: { toBeOnTheMenu: sameShape }, facets: { menu } } }).Then('the same signature', ({ ensure }) => {
  ensure.menu.has('Latte');
});
defineSuite({ assertions: { matchers: { toBeOnTheMenu: wider }, facets: { menu } } }).Then('takes all the facet passes, and more', ({ ensure }) => {
  ensure.menu.has('Latte');
});
defineSuite({ assertions: { matchers: { toBeOnTheMenu: moreArgs }, facets: { menu } } }).Then('needs an argument', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.menu, Mismatch>>;
});
defineSuite({ assertions: { matchers: { toBeOnTheMenu: otherSubject }, facets: { menu } } }).Then('another subject', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.menu, Mismatch>>;
  // @ts-expect-error  the facet is not there
  ensure.menu.has('Latte');
});
defineSuite({ assertions: { matchers: { toBeOnTheMenu: narrower } , facets: { menu } } }).Then('a narrower subject', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.menu, Mismatch>>;
});
// a matcher inherited from the node above is checked the same way
const above = defineSuite({ assertions: { matchers: { toBeOnTheMenu: moreArgs } } });
above.group('below', { assertions: { facets: { menu } } }).Then('inherited', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.menu, Mismatch>>;
});

// ---- and it has to prove at least what the facet's matcher proves: `always` types `.value` by it
interface Exists extends Narrowing { readonly to: NonNullable<this['subject']> }
interface IsText extends Narrowing { readonly to: string }
interface Kept extends Narrowing { readonly to: this['subject'] }
const toExist = defineMatcher<unknown, [], Exists>({ check: (value) => ({ pass: value !== undefined }) });
const existsAsText = defineMatcher<unknown, [], IsText>({ check: (value) => ({ pass: typeof value === 'string' }) });
const provesNothing = defineMatcher({ check: (value: unknown) => ({ pass: value !== undefined }) });
const provesLess = defineMatcher<unknown, [], Kept>({ check: (value) => ({ pass: value !== null }) });

const reads = defineFacet(({ ensure }: FacetContext<{}, { toExist: typeof toExist }>) => ({
  text: (value: string | undefined) => {
    const sure = ensure.always(value).toExist().value;
    type _sure = Assert<Equal<typeof sure, string>>;
    return sure;
  },
}));
type Unproved = FacetNeedError<'facet reads needs is.toExist with the subject, arguments and narrowing its context names, which this node does not provide'>;

defineSuite({ assertions: { matchers: { toExist }, facets: { reads } } }).Then('the same narrowing', ({ ensure }) => {
  ensure.reads.text('a');
});
defineSuite({ assertions: { matchers: { toExist: existsAsText }, facets: { reads } } }).Then('proves more', ({ ensure }) => {
  ensure.reads.text('a');
});
defineSuite({ assertions: { matchers: { toExist: provesNothing }, facets: { reads } } }).Then('proves nothing', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.reads, Unproved>>;
});
defineSuite({ assertions: { matchers: { toExist: provesLess }, facets: { reads } } }).Then('proves less', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.reads, Unproved>>;
});

// a facet whose matcher proves nothing takes a node's that does
const loose = defineFacet(({ ensure }: FacetContext<{}, { toExist: typeof provesNothing }>) => ({
  there: (value: string | undefined) => ensure.always(value).toExist(),
}));
defineSuite({ assertions: { matchers: { toExist }, facets: { loose } } }).Then('proves more than asked', ({ ensure }) => {
  ensure.loose.there('a');
});
