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
