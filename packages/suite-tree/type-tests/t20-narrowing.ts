// Claim 20 (D-101): a matcher can say what it proves. It narrows the subject on a hard, positive chain only, and the node's
// own matchers stay on the narrowed chain. A matcher that says nothing is as it was.
import type { Assert, Equal } from './schema';
import { defineMatcher, defineSuite } from '@autometa/suite-tree';
import type { Narrowing } from '@autometa/suite-tree';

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
