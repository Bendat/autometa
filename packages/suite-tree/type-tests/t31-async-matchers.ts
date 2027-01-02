// A matcher whose check is asynchronous gives a chain to await: its method returns a promise of the chain. A synchronous
// matcher's returns the chain, as before. A matcher's definition exposes `check`, so one matcher composes another.
import type { Assert, Equal } from './schema';
import type { EnsureChain } from '@autometa/assertions';
import { defineMatcher, defineSuite, type MatcherDef, type MatcherVerdict } from '@autometa/suite-tree';

const toBeStored = defineMatcher({ check: async (id: string) => ({ pass: id !== '' }) });
const toBeKnown = defineMatcher<string, [where: string]>({ check: async (id, where) => ({ pass: id !== where }) });
const toBeThenable = defineMatcher({ check: (id: string): PromiseLike<MatcherVerdict> => Promise.resolve({ pass: id !== '' }) });
const toBeShort = defineMatcher({ check: (id: string, max: number) => ({ pass: id.length <= max }) });
const toBeEither = defineMatcher({ check: (id: string): MatcherVerdict | Promise<MatcherVerdict> => ({ pass: id !== '' }) });
const annotated: MatcherDef<string> = defineMatcher({ check: async (id: string) => ({ pass: id !== '' }) });

const node = defineSuite({ assertions: { matchers: { toBeStored, toBeKnown, toBeThenable, toBeShort, toBeEither, annotated } } });

type IsPromise<T> = T extends PromiseLike<unknown> ? true : false;

node.When('asynchronous matchers', async ({ ensure }) => {
  const id = 'o-1' as string;
  const stored = ensure(id).toBeStored();
  const known = ensure(id).not.toBeKnown('here');
  const thenable = ensure(id).toBeThenable();
  const soft = ensure.soft(id).toBeStored();
  type _stored = Assert<Equal<IsPromise<typeof stored>, true>>;
  type _known = Assert<Equal<IsPromise<typeof known>, true>>;
  type _thenable = Assert<Equal<IsPromise<typeof thenable>, true>>;
  type _soft = Assert<Equal<IsPromise<typeof soft>, true>>;

  // it can be chained on without awaiting, and every later link can be awaited too
  const sync = ensure(id).toBeStored().toBeShort(3);
  const builtIn = ensure(id).toBeStored().toBe('o-1');
  const both = ensure(id).toBeStored().toBeKnown('here');
  const negated = ensure(id).toBeStored().not.toBeShort(1);
  const renamed = ensure(id).toBeStored().as('the order').toStartWith('o');
  const moved = ensure({ id }).toMatchObject({ id: 'o-1' });
  const walked = ensure([id]).each((item) => void item.toBeStored());
  const mapped = ensure([{ id }]).toBeDefined();
  const softSync = ensure.soft(id).toBeStored().toBeShort(3).toBe('o-1');
  type _sync = Assert<Equal<IsPromise<typeof sync>, true>>;
  type _builtIn = Assert<Equal<IsPromise<typeof builtIn>, true>>;
  type _both = Assert<Equal<IsPromise<typeof both>, true>>;
  type _negated = Assert<Equal<IsPromise<typeof negated>, true>>;
  type _renamed = Assert<Equal<IsPromise<typeof renamed>, true>>;
  type _moved = Assert<Equal<IsPromise<typeof moved>, false>>;
  type _walked = Assert<Equal<IsPromise<typeof walked>, false>>;
  type _mapped = Assert<Equal<IsPromise<typeof mapped>, false>>;
  type _softSync = Assert<Equal<IsPromise<typeof softSync>, true>>;

  // awaited, it is the plain chain, with the subject's type
  const plain = await ensure(id).toBeStored().toBeShort(3);
  type _plain = Assert<Equal<IsPromise<typeof plain>, false>>;
  const value: string = plain.toBeShort(4).value;
  const straight: string = ensure(id).toBeStored().toBe('o-1').value;

  // it is still the chain it was: a helper that takes a chain takes it
  const takes = (chain: EnsureChain<string>) => chain;
  takes(ensure(id).toBeStored());

  // @ts-expect-error  its arguments are still checked
  void ensure(id).toBeKnown(1);
  // @ts-expect-error  and the later links are still typed by the subject
  void ensure(id).toBeStored().toBe(1);
});

const anyList = defineMatcher({ check: async (ids: readonly string[]) => ({ pass: ids.length > 0 }) });
const anyOrder = defineMatcher({ check: async (value: { readonly id: string }) => ({ pass: value.id !== '' }) });
const walking = defineSuite({ assertions: { matchers: { anyList, anyOrder, toBeShort, toBeStored } } });
walking.When('the walks of a pending chain', ({ ensure }) => {
  const list = ['o-1'] as string[];
  const order = { id: 'o-1' as string };
  const prop = ensure(order).anyOrder().prop('id').toBeStored();
  const propSync = ensure(order).anyOrder().prop('id').toBeShort(3);
  const mapped = ensure(list).anyList().map((id) => id.length).toContain(3);
  const each = ensure(list).anyList().each((item) => void item.toBeShort(3));
  type _prop = Assert<Equal<IsPromise<typeof prop>, true>>;
  type _propSync = Assert<Equal<IsPromise<typeof propSync>, true>>;
  type _mapped = Assert<Equal<IsPromise<typeof mapped>, true>>;
  type _each = Assert<Equal<IsPromise<typeof each>, true>>;
});

node.When('synchronous matchers', ({ ensure }) => {
  const short = ensure('o-1' as string).toBeShort(3);
  type _short = Assert<Equal<IsPromise<typeof short>, false>>;
  short.toBeShort(4).toBe('o-1');
  // a check that may or may not be asynchronous, and an annotated definition, are typed as before
  const either = ensure('o-1').toBeEither().toBeShort(3);
  const written = ensure('o-1').annotated().toBeShort(3);
  type _either = Assert<Equal<IsPromise<typeof either>, false>>;
  type _written = Assert<Equal<IsPromise<typeof written>, false>>;
});

// a check typed `any` or `never` says nothing of a promise: synchronous, as before
const anything = defineMatcher({ check: (id: string) => JSON.parse(id) });
const throwing = defineMatcher({ check: (id: string): never => { throw new Error(id); } });
const anythingTyped = defineMatcher<string>({ check: (id) => JSON.parse(id) });
defineSuite({ assertions: { matchers: { anything, throwing, anythingTyped } } }).When('any and never', ({ ensure }) => {
  const a = ensure('o-1').anything();
  const b = ensure('o-1').throwing();
  const c = ensure('o-1').anythingTyped();
  type _a = Assert<Equal<IsPromise<typeof a>, false>>;
  type _b = Assert<Equal<IsPromise<typeof b>, false>>;
  type _c = Assert<Equal<IsPromise<typeof c>, false>>;
});

// `message`'s parameter is typed from the context, whichever way `check` gives its verdict
export const said = defineMatcher({ check: async (id: string) => ({ pass: id !== '', message: (negated) => `${negated}` }) });
export const saidNow = defineMatcher({ check: (id: string) => ({ pass: id !== '', message: (negated) => `${negated}` }) });
export const saidTyped = defineMatcher<string, [max: number]>({ check: async (id, max) => ({ pass: id.length < max, message: (negated) => `${negated}` }) });

export const saidEither = defineMatcher({ check: (id: string): MatcherVerdict | Promise<MatcherVerdict> => ({ pass: id !== '', message: (negated) => `${negated}` }) });
export const saidSync = defineMatcher<string, [max: number]>({ check: (id, max) => ({ pass: id.length < max, message: (negated) => `${negated}` }) });

// composing: `check` is typed as it was written
export const toBeShortAndStored = defineMatcher({
  check: async (id: string) => {
    const short = toBeShort.check(id, 3);
    type _sync = Assert<Equal<typeof short, MatcherVerdict>>;
    if (!short.pass) return short;
    return toBeStored.check(id);
  },
});
export const toBeTiny = defineMatcher({ check: (id: string) => toBeShort.check(id, 1) });
// @ts-expect-error  the composed check's arguments are checked
toBeShort.check('o-1', 'three');
// @ts-expect-error  an asynchronous check's verdict is a promise
export const lost: boolean = toBeStored.check('o-1').pass;
