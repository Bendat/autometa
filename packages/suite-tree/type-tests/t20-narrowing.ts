// Claim 20 (D-101): a matcher can say what it proves. It narrows the subject on a hard, positive chain only, and the node's
// own matchers stay on the narrowed chain. A matcher that says nothing is as it was.
import type { Assert, Equal } from './schema';
import { defineMatcher, defineSuite } from '@autometa/suite-tree';
import type { MatcherDef, MatcherVerdict, Narrowing } from '@autometa/suite-tree';

type Ok = { readonly status: 200; readonly data: string };
type Failed = { readonly status: 500; readonly error: string };
type Reply = Ok | Failed;

// narrows a reply by the status it was asked about
type ByStatus<R, E> = number extends E ? R : R extends { readonly status: E } ? R : never;
interface StatusNarrowing extends Narrowing { readonly to: ByStatus<this['subject'], this['args'][0]> }
const toHaveStatus = defineMatcher<{ readonly status: number }, [expected: number], StatusNarrowing>({
  check: (actual, expected) => ({ pass: actual.status === expected, actual: actual.status, expected }),
});
const toBeEven = defineMatcher({ check: (n: number) => ({ pass: n % 2 === 0 }) });
const toHaveData = defineMatcher({ check: (actual: { readonly data: string }) => ({ pass: actual.data !== '' }) });

const node = defineSuite({ assertions: { matchers: { toHaveStatus, toBeEven, toHaveData } } });

node.When('a narrowing matcher', ({ ensure }) => {
  const reply = { status: 200, data: 'x' } as Reply;

  // hard and positive: the subject is narrowed, and `.value` is the narrowed type
  const ok = ensure(reply).toHaveStatus(200);
  type _ok = Assert<Equal<typeof ok.value, Ok>>;
  const data: string = ensure(reply).toHaveStatus(200).value.data;
  const error: string = ensure(reply).toHaveStatus(500).value.error;

  // the node's own matchers stay on the narrowed chain, and are offered by what it narrowed to
  ensure(reply).toHaveStatus(200).toHaveData();
  // @ts-expect-error  toHaveData wants a body: not offered on the 500 reply the chain narrowed to
  ensure(reply).toHaveStatus(500).toHaveData();

  // not narrowed under `.not`
  const negated = ensure(reply).not.toHaveStatus(200);
  type _negated = Assert<Equal<typeof negated.value, Reply>>;

  // not narrowed on a soft chain
  const soft = ensure.soft(reply).toHaveStatus(200);
  const plainSoft = ensure.soft(reply);
  type _soft = Assert<Equal<typeof soft, typeof plainSoft>>;

  // arguments are checked against the matcher's own parameters
  // @ts-expect-error  the status is a number
  ensure(reply).toHaveStatus('200');

  // an argument that is not a literal proves nothing about which member it was
  const any = 200 as number;
  const unnarrowed = ensure(reply).toHaveStatus(any);
  type _unnarrowed = Assert<Equal<typeof unnarrowed.value, Reply>>;
});

node.When('a matcher without a narrowing is as it was', ({ ensure }) => {
  const n = 4 as number;
  const chain = ensure(n).toBeEven();
  type _same = Assert<Equal<typeof chain.value, number>>;
  const reply = { status: 200, data: 'x' } as Reply;
  const kept = ensure(reply).not.toHaveStatus(200).toHaveStatus(500);
  type _kept = Assert<Equal<typeof kept.value, Reply>>;
});

// a narrowing declared two levels up reaches the steps below
const below = node.group('below', {}).module('m', {});
below.When('inherited', ({ ensure }) => {
  const reply = { status: 200, data: 'x' } as Reply;
  const data: string = ensure(reply).toHaveStatus(200).value.data;
});

// Claim 20b (D-102): a matcher that narrows gives its verdict synchronously. An asynchronous one says nothing about the
// subject, so it cannot narrow: the chain is returned before the verdict arrives.
export const lateStatus = defineMatcher<{ readonly status: number }, [expected: number], StatusNarrowing>({
  // @ts-expect-error  a matcher that narrows cannot be asynchronous: the chain is returned before the verdict
  check: async (actual, expected) => ({ pass: actual.status === expected }),
});
export const maybeLate = defineMatcher<{ readonly status: number }, [expected: number], StatusNarrowing>({
  // @ts-expect-error  nor one whose verdict may be a promise
  check: (actual, expected): MatcherVerdict | Promise<MatcherVerdict> => ({ pass: actual.status === expected }),
});

// an asynchronous matcher that says nothing is as it was, inferred or written out
const toBeSoon = defineMatcher({ check: async (n: number) => ({ pass: n < 10 }) });
const toBeStored = defineMatcher<{ readonly status: number }, [where: string]>({
  check: async (actual, where) => ({ pass: where !== '' && actual.status > 0 }),
});
const toBeWithin = defineMatcher({
  check: (n: number, low: number, high: number): MatcherVerdict | Promise<MatcherVerdict> => ({ pass: n >= low && n <= high }),
});

const asyncNode = defineSuite({ assertions: { matchers: { toHaveStatus, toBeSoon, toBeStored, toBeEven, toBeWithin } } });
asyncNode.When('an asynchronous matcher never narrows', async ({ ensure }) => {
  const reply = { status: 200, data: 'x' } as Reply;
  const data: string = ensure(reply).toHaveStatus(200).value.data;
  const stored = await ensure(reply).toBeStored('s3');
  type _stored = Assert<Equal<typeof stored.value, Reply>>;
  const n = (await ensure(4 as number).toBeSoon()).toBeEven().toBeWithin(1, 5);
  type _n = Assert<Equal<typeof n.value, number>>;
});

// a matcher annotated with one or two type arguments proves nothing: the subject keeps its type
const annotatedEven: MatcherDef<number> = defineMatcher({ check: (n: number) => ({ pass: n % 2 === 0 }) });
const annotatedNode = defineSuite({ assertions: { matchers: { annotatedEven } } });
annotatedNode.When('an annotated matcher', ({ ensure }) => {
  const v = ensure(4 as number).annotatedEven().value;
  type _v = Assert<Equal<typeof v, number>>;
  // @ts-expect-error  still a number, not `any`
  ensure(4 as number).annotatedEven().value.nonexistent();
});

// a matcher that narrows is still a matcher value on `is`, for the expected side of a deep comparison
node.When('a narrowing matcher on is', ({ ensure, is }) => {
  const asExpected = is.toHaveStatus(200);
  ensure({ reply: { status: 200, data: 'x' } }).toMatchObject({ reply: asExpected });
  // @ts-expect-error  the matcher's arguments are still checked
  is.toHaveStatus('200');
});
