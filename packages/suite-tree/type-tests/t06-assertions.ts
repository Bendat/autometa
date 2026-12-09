// Claim 6: assertion plugins keep their types through every level. A module that adds a plugin does not erase an
// ancestor's. (The RC builder's extendWorld/extendApp reset facet types: spike convention 7.)
import type { Assert, Equal } from './schema';
import type { WorldOf } from '@autometa/suite-tree';
import { defineMatcher } from '@autometa/suite-tree';
import { aiFacet, searchFacet, type AiJudge, type SearchFacet } from './support';
import { toBeISODate } from './suite';
import { defineSuite } from '@autometa/suite-tree';
import { contractRepairModule, toBeSettled } from './groups/admin-api/contract-repair/node';
import { adminApi } from './groups/admin-api/node';
import { publicApi } from './groups/public-api/node';

// matchers at three levels: the root adds toBeISODate, the module adds toBeSettled; a group adds a facet
const toBeEven = defineMatcher({ check: (n: number) => ({ pass: n % 2 === 0 }) });
const rootA = defineSuite({ assertions: { matchers: { toBeISODate }, facets: { ai: aiFacet } } });
const groupA = rootA.group('a', { assertions: { matchers: { toBeEven }, facets: { search: searchFacet } } });
const moduleA = groupA.module('m', { assertions: { matchers: { toBeSettled } } });

// ---- at the module: all three matchers and both facets are there, with their types
moduleA.When('all of them', ({ ensure, is }) => {
  ensure('2020-01-01').toBeISODate();                               // root's
  ensure(4).toBeEven();                                             // group's
  ensure({ jobId: 'j', state: 'done' as const }).toBeSettled();     // module's
  type _ai = Assert<Equal<typeof ensure.ai, AiJudge>>;              // root's facet
  type _search = Assert<Equal<typeof ensure.search, SearchFacet>>;  // group's facet, added below the root's: nothing erased
  // matchers as values, for toMatchObject (assertions AS2)
  is.toBeISODate();
  is.toBeEven();
  is.toBeSettled();
});

// ---- a matcher is offered only where the subject fits
moduleA.When('wrong subject', ({ ensure }) => {
  // @ts-expect-error  toBeISODate takes a string subject: not offered on a number
  ensure(5).toBeISODate();
  // @ts-expect-error  toBeEven takes a number subject: not offered on a string
  ensure('x').toBeEven();
  // @ts-expect-error  toBeSettled wants a job: not offered on a string
  ensure('x').toBeSettled();
});

// ---- a union subject fits only when every member does
moduleA.When('mixed subject', ({ ensure }) => {
  const mixed = 'x' as string | number;
  // @ts-expect-error  toBeISODate takes a string: not offered on string | number
  ensure(mixed).toBeISODate();
  // @ts-expect-error  toBeEven takes a number: not offered on string | number
  ensure(mixed).toBeEven();
  const text = 'x' as 'a' | 'b';
  ensure(text).toBeISODate();                                       // every member is a string
  ensure(text).toBe('a');
});

// ---- the type at a level is the type of that level: a parent does not see its children's additions
groupA.When('group level', ({ ensure }) => {
  ensure(4).toBeEven();
  ensure('2020-01-01').toBeISODate();
  // @ts-expect-error  toBeSettled is the module's
  ensure({ jobId: 'j', state: 'done' as const }).toBeSettled();
});
rootA.When('root level', ({ ensure }) => {
  ensure('2020-01-01').toBeISODate();
  // @ts-expect-error  toBeEven is the group's
  ensure(4).toBeEven();
  // @ts-expect-error  search is the group's facet
  ensure.search;
});

// ---- a facet added below does not replace the facet above
type W = WorldOf<typeof moduleA>;
type _facets = Assert<Equal<keyof W['ensure'] & ('ai' | 'search'), 'ai' | 'search'>>;

// ---- in the example suite: the root's matcher is still typed in the module, beside the module's own
contractRepairModule.When('the example suite', ({ ensure }) => {
  ensure(new Date().toISOString()).toBeISODate();
  ensure({ jobId: 'j', state: 'done' as const }).toBeSettled();
});
adminApi.When('group in the example suite', ({ ensure }) => { ensure('x').toBeISODate(); });
publicApi.When('public group', ({ ensure }) => { ensure('x').toBeISODate(); });

// ---- a node's assertion mode is declared (assertions.md AS8); it is data, not a type
const softRoot = defineSuite({ assertions: { mode: 'soft' } });
softRoot.group('inherits-soft');
// @ts-expect-error  mode is 'hard' or 'soft'
defineSuite({ assertions: { mode: 'sometimes' } });

// ---- the world's ensure and is are the assertions package's, plus the node's matchers (D-23, D-28)
import type { EnsureChain, EnsureStatics, Matcher } from '@autometa/assertions';

moduleA.When('the whole chain is there', async ({ ensure, is }) => {
  ensure(1).toBeGreaterThan(0);                                     // a built-in matcher the old world chain lacked
  ensure('latte').toStartWith('la');
  ensure(1).not.toBe(2);                                            // .not
  ensure([1, 2]).not.toHaveLength(3);
  await ensure(Promise.resolve(1)).resolves.toBe(1);                // resolves and rejects
  ensure.soft(1).toBe(1);                                           // ensure.soft
  ensure.all(() => { ensure(1).toBe(1); });                         // ensure.all
  ensure.eventually(() => 1, { timeout: 10 });                      // ensure.eventually
  is.objectContaining({ a: 1 });                                    // the package's matcher values
  is.any(String);
  // the types are the package's: a narrowing matcher narrows
  const maybe = 'x' as string | null;
  const narrowed = ensure(maybe).toBeDefined().value;
  type _narrowed = Assert<Equal<typeof narrowed, string>>;
  // the statics are the package's
  type _all = Assert<Equal<typeof ensure.all, EnsureStatics['all']>>;
});

moduleA.When('the node matchers sit on every chain of the engine', ({ ensure, is }) => {
  ensure(4).toBeEven();
  ensure(3).not.toBeEven();                                         // after .not
  ensure(4).not.not.toBeEven();
  ensure.soft(4).toBeEven();                                        // on a soft chain
  ensure.soft(3).not.toBeEven();
  ensure(4).toBeEven().toBeEven();                                  // a node matcher chains with itself
  // @ts-expect-error  toBeEven takes a number subject: not offered on a string, not even after .not
  ensure('x').not.toBeEven();
  // @ts-expect-error  and not on a soft chain
  ensure.soft('x').toBeEven();
  // @ts-expect-error  a matcher nobody declared is not there: unknown names are compile errors
  ensure(4).toBeOdd();
  // @ts-expect-error  nor on `not`
  ensure(4).not.toBeOdd();
  // matcher values are typed by the subject they accept
  const value: Matcher<number> = is.toBeEven();
  type _value = Assert<Equal<typeof value, Matcher<number>>>;
  // the node's matchers are values for the package's expected types
  ensure({ n: 4 }).toEqual({ n: is.toBeEven() });
  // @ts-expect-error  there is no is.toBeOdd
  is.toBeOdd();
});

// ---- WorldOf<typeof node>['ensure'] shows the node's matchers: they are in the type of the chain it returns
type EnsureAtModule = WorldOf<typeof moduleA>['ensure'];
declare const moduleEnsure: EnsureAtModule;
type ChainOfNumber = ReturnType<typeof moduleEnsure<number>>;
type _hasMatchers = Assert<Equal<'toBeEven' extends keyof ChainOfNumber ? true : false, true>>;
type _hasBuiltIns = Assert<Equal<'toBeGreaterThan' extends keyof ChainOfNumber ? true : false, true>>;
type _hasNot = Assert<Equal<'not' extends keyof ChainOfNumber ? true : false, true>>;
type _keepsEngine = Assert<Equal<ChainOfNumber extends EnsureChain<number> ? true : false, true>>;
// the root's world has the root's matchers only
declare const rootEnsure: WorldOf<typeof rootA>['ensure'];
type RootChainOfNumber = ReturnType<typeof rootEnsure<number>>;
type _rootHasNoEven = Assert<Equal<'toBeEven' extends keyof RootChainOfNumber ? true : false, false>>;

// ---- a matcher's check may say why it failed (D-93): text, or a function of whether the check was negated
const toBeOnTheMenu = defineMatcher({
  check: (actual: string) => ({
    pass: ['espresso', 'latte'].includes(actual),
    message: (negated) => {
      type _negated = Assert<Equal<typeof negated, boolean>>;
      return `${actual} is ${negated ? '' : 'not '}on the menu`;
    },
  }),
});
defineMatcher({ check: (actual: string) => ({ pass: actual === 'a', message: 'it is not a' }) });
defineMatcher({ check: async (actual: string) => ({ pass: actual === 'a', message: () => 'it is not a' }) });
defineMatcher({ check: (actual: string) => ({ pass: actual === 'a' }) });                 // the message is optional
// @ts-expect-error  a message is text, or a function that returns text
defineMatcher({ check: (actual: string) => ({ pass: actual === 'a', message: 5 }) });
// @ts-expect-error  the verdict has a `pass`
defineMatcher({ check: (actual: string) => ({ message: actual }) });
const withMessage = defineSuite({ assertions: { matchers: { toBeOnTheMenu } } });
withMessage.When('the matcher with a message is typed as any other', ({ ensure }) => {
  ensure('latte').toBeOnTheMenu();
  ensure('latte').not.toBeOnTheMenu();
});
