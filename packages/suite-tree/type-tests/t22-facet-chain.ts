// Claim 23 (D-103, Q-114): a facet is written once and read two ways, `ensure.<facet>` and `ensure.not.<facet>`, so the chain
// its `ensure(subject)` gives says neither. It narrows nothing, inside the facet and for whoever a method returns it to, and
// `ensure.not.<facet>` is typed as `ensure.<facet>` with nothing untrue in either. `ensure.always` is never negated: it narrows.
import type { Assert, Equal } from './schema';
import { defineFacet, defineMatcher, defineSuite } from '@autometa/suite-tree';
import type { Chain, FacetChain, FacetContext, Narrowing } from '@autometa/suite-tree';

type Ok = { readonly status: 200; readonly data: string };
type Failed = { readonly status: 500; readonly error: string };
type Reply = Ok | Failed;
type ByStatus<R, E> = number extends E ? R : R extends { readonly status: E } ? R : never;
interface StatusNarrowing extends Narrowing { readonly to: ByStatus<this['subject'], this['args'][0]> }
const toHaveStatus = defineMatcher<{ readonly status: number }, [expected: number], StatusNarrowing>({
  check: (actual, expected) => ({ pass: actual.status === expected }),
});
const toHaveData = defineMatcher({ check: (actual: { readonly data: string }) => ({ pass: actual.data !== '' }) });
type Matchers = { readonly toHaveStatus: typeof toHaveStatus; readonly toHaveData: typeof toHaveData };
declare const lastReply: Reply;
declare const maybe: Reply | undefined;

// ---- inside the facet: `ensure(x)` proves nothing, `ensure.always(x)` does
const body = defineFacet(({ ensure }) => {
  const either = ensure(maybe);
  type _either = Assert<Equal<typeof either, FacetChain<Reply | undefined>>>;
  // a built-in that narrows on the world's chain does not narrow here: under `not` it passed because it did NOT hold
  const checked = ensure(maybe).toBeDefined().value;
  type _checked = Assert<Equal<typeof checked, Reply | undefined>>;
  // @ts-expect-error  possibly undefined: the facet's chain did not prove otherwise
  ensure(maybe).toBeDefined().value.status;
  // `.not` is the same kind of chain, also after a matcher: no way back to a chain that narrows
  const flipped = ensure(maybe).not;
  type _flipped = Assert<Equal<typeof flipped.value, Reply | undefined>>;
  const round = ensure(maybe).toBeDefined().not.toBeUndefined().not.toBeDefined().value;
  type _round = Assert<Equal<typeof round, Reply | undefined>>;
  const typeOf = ensure(1 as number | string).toBeTypeOf('number').value;
  type _typeOf = Assert<Equal<typeof typeOf, number | string>>;
  const instance = ensure(new Error('x') as Error | string).toBeInstanceOf(Error).value;
  type _instance = Assert<Equal<typeof instance, Error | string>>;
  // the matchers are offered by the subject as on any chain, with `each`, `prop`, `resolves` and `tap`
  ensure(5 as number).toBeGreaterThan(1).toBeLessThan(9);
  ensure([1, 2]).each((item) => item.toBeGreaterThan(0)).toHaveLength(2);
  ensure({ a: 1 }).prop('a').toBe(1);
  void ensure(Promise.resolve(1)).resolves.toBe(1);
  ensure(maybe).tap((value, context) => {
    type _value = Assert<Equal<typeof value, Reply | undefined>>;
    type _isNot = Assert<Equal<typeof context.isNot, boolean>>;
  });
  // it is not the world's chain: a facet cannot pass it off as one that narrows without a cast
  // @ts-expect-error  a FacetChain is not a Chain
  const claimed: Chain<Reply | undefined, {}> = ensure(maybe);
  void claimed;

  // `always` is never negated, so it is the plain chain: a precondition, and a value the facet reads back
  const always = ensure.always(maybe);
  type _always = Assert<Equal<typeof always, Chain<Reply | undefined, {}>>>;
  const required = ensure.always(maybe).toBeDefined().value;
  type _required = Assert<Equal<typeof required, Reply>>;

  return {
    maybe: () => ensure(maybe),
    isDefined: () => ensure(maybe).toBeDefined(),            // an arrow body returns its chain: the commonest facet method
    of: <T>(subject: T) => ensure(subject),
    required: () => ensure.always(maybe).toBeDefined(),
    check: (): void => { ensure(maybe).toBeDefined(); },
  };
});

// ---- what `httpClient` will bring (D-101 2.3): the facet's chain with the package's matchers on it
const replies = defineFacet(({ ensure }: FacetContext) => ({
  last: () => ensure(lastReply) as FacetChain<Reply, Matchers>,
}));

const node = defineSuite({ assertions: { matchers: { toHaveStatus, toHaveData }, facets: { body, replies } } });
node.Then('a chain a facet returns', ({ ensure }) => {
  // the same type both ways, and true of both
  type _same = Assert<Equal<typeof ensure.not.body, typeof ensure.body>>;
  type _sameReplies = Assert<Equal<typeof ensure.not.replies, typeof ensure.replies>>;

  // Q-114's own line: passes when the status is not 200, and is typed as the reply it was, not the 200 one
  const negated = ensure.not.replies.last().toHaveStatus(200).value;
  type _negated = Assert<Equal<typeof negated, Reply>>;
  // @ts-expect-error  no `data` on a reply that was not proved to be the 200 one
  ensure.not.replies.last().toHaveStatus(200).value.data;
  // and on the positive side: the method cannot say which side it is read from
  const positive = ensure.replies.last().toHaveStatus(200).value;
  type _positive = Assert<Equal<typeof positive, Reply>>;
  // twice negated is typed as it runs: still nothing proved
  const twice = ensure.not.replies.last().not.toHaveStatus(200).value;
  type _twice = Assert<Equal<typeof twice, Reply>>;
  // the package's matchers chain on, offered by the subject, and the built-ins after them
  ensure.not.replies.last().toHaveStatus(200).toHaveStatus(500).toBeDefined();
  ensure.replies.last().not.toHaveStatus(404).toHaveStatus(200);
  // @ts-expect-error  toHaveData wants a body, and the chain did not narrow to the reply that has one
  ensure.replies.last().toHaveStatus(200).toHaveData();

  // a built-in on a returned chain
  const defined = ensure.not.body.maybe().toBeDefined().value;
  type _defined = Assert<Equal<typeof defined, Reply | undefined>>;
  const after = ensure.not.body.isDefined().value;
  type _after = Assert<Equal<typeof after, Reply | undefined>>;
  type _terminal = Assert<Equal<ReturnType<typeof ensure.not.body.check>, void>>;

  // a generic method keeps its type parameter under `not` (`not` maps nothing)
  const n = ensure.not.body.of(5 as number);
  type _n = Assert<Equal<typeof n, FacetChain<number>>>;
  ensure.not.body.of(5 as number).toBeGreaterThan(9);
  const s = ensure.not.body.of('a' as string | undefined).toBeDefined().value;
  type _s = Assert<Equal<typeof s, string | undefined>>;

  // a method written on `always` narrows, and is not negated under `not`: true both ways
  const required = ensure.body.required().value;
  type _required = Assert<Equal<typeof required, Reply>>;
  const requiredToo = ensure.not.body.required().value;
  type _requiredToo = Assert<Equal<typeof requiredToo, Reply>>;

  // the world's own chain is as it was: narrowed, and not under `.not`
  const data: string = ensure(lastReply).toHaveStatus(200).value.data;
  const kept = ensure(lastReply).not.toHaveStatus(200).value;
  type _kept = Assert<Equal<typeof kept, Reply>>;
  void data;
});
