// A matcher whose check is asynchronous gives a chain to await: its method returns a promise of the chain. A synchronous
// matcher's returns the chain, as before. A matcher's definition exposes `check`, so one matcher composes another.
import type { Assert, Equal } from './schema';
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

  // awaited, it is the chain again
  (await ensure(id).toBeStored()).toBeShort(3);
  (await (await ensure(id).toBeStored()).toBeKnown('here')).toBe('o-1');
  const value: string = (await stored).value;
  ensure([id]).each((item) => void item.toBeStored());

  // @ts-expect-error  the chain of an asynchronous matcher is not there until it is awaited
  ensure(id).toBeStored().toBeShort(3);
  // @ts-expect-error  its arguments are still checked
  void ensure(id).toBeKnown(1);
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
