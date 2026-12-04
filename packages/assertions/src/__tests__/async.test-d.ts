import {
  ensure,
  type EnsureChain,
  type EventuallyChain,
  type ResolvesChain,
  type SoftChain,
} from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed).

type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;

interface Job {
  id: string;
  status: "queued" | "running" | "completed";
}
declare const jobPromise: Promise<Job>;
declare const maybePromise: Promise<string | undefined>;
declare const getJob: () => Promise<Job>;
declare const rows: Promise<Array<{ id: number; name: string }>>;

// ---------- resolves: a hard chain over the awaited type, with .value ----------
const resolved = ensure(jobPromise).resolves.toMatchObject({ status: "completed" });
export type _resolves_returns_a_promise = Assert<Equal<typeof resolved, Promise<EnsureChain<Job>>>>;

async function resolvesCases() {
  const chain = await ensure(jobPromise).resolves.toMatchObject({ id: "j1" });
  export_value(chain.value satisfies Job);

  // it narrows by what the matcher proved, as the synchronous chain does
  const defined = await ensure(maybePromise).resolves.toBeDefined();
  export_string(defined.value);
  // @ts-expect-error  `undefined` is excluded, so this is not `string | undefined`
  const _maybe: undefined = defined.value;

  // the awaited type of a function subject too
  const fromFunction = await ensure(getJob).resolves.toEqual({ id: "j1" });
  export_value(fromFunction.value);

  // .not before or after resolves
  await ensure(jobPromise).not.resolves.toEqual({ id: "j1" });
  await ensure(jobPromise).resolves.not.toEqual({ id: "j1" });

  // the matchers keep their argument types
  // @ts-expect-error  toHaveLength takes a number
  await ensure(rows).resolves.toHaveLength("2");
  await ensure(rows).resolves.toHaveLength(2);
  // @ts-expect-error  toBeInstanceOf needs a constructor
  await ensure(jobPromise).resolves.toBeInstanceOf(5);

  // a generic matcher keeps its narrowing
  const date = await ensure(Promise.resolve<unknown>(new Date())).resolves.toBeInstanceOf(Date);
  export_date(date.value);

  // table matchers type their rows from the resolved value
  await ensure(rows).resolves.toMatchTable([{ id: 1, name: "a" }]);
  // @ts-expect-error  `nope` is not a field of the row
  await ensure(rows).resolves.toMatchTable([{ nope: 1 }]);

  // matchers only: navigation stays on the synchronous chain
  // @ts-expect-error  map is not an async matcher
  ensure(rows).resolves.map((row) => row.id);
  // @ts-expect-error  no tap
  ensure(rows).resolves.tap(() => undefined);
}

// A subject that is not a promise or a function gets a readable error.
// @ts-expect-error  Property 'toBe' does not exist on type '"resolves needs a promise, ...'
ensure(5).resolves.toBe(5);
// @ts-expect-error  nor a plain object
ensure({ id: 1 }).resolves.toEqual({ id: 1 });

// ---------- the resolves chain type ----------
declare const chainType: ResolvesChain<Job, false>;
export type _resolves_has_not = Assert<Equal<typeof chainType.not, ResolvesChain<Job, true>>>;

// ---------- resolves on a soft chain has no .value ----------
async function softResolves() {
  const chain = await ensure.soft(jobPromise).resolves.toMatchObject({ id: "j1" });
  export_soft(chain satisfies SoftChain<Job>);
  // @ts-expect-error  Property 'value' does not exist on type 'SoftChainInternal<Job, false>'
  chain.value;
  // @ts-expect-error  nor after .not
  (await ensure.soft(jobPromise).not.resolves.toEqual({ id: "j1" })).value;
}

// ---------- eventually: the producer's type is the subject ----------
async function eventuallyCases() {
  const options = { timeout: "30s", interval: "500ms" } as const;

  // the design's example: the producer returns the job, not the response
  const chain = await ensure.eventually(getJob, options).toMatchObject({ status: "completed" });

  // there is no .value, on the chain it returns, or on the promise, or on the matcher object
  // @ts-expect-error  Property 'value' does not exist on type 'SoftChainInternal<Job, false>'
  chain.value;
  // @ts-expect-error  nor after .not
  (await ensure.eventually(getJob, options).not.toEqual({ id: "x" })).value;
  // @ts-expect-error  nor on the object before a matcher is called
  ensure.eventually(getJob, options).value;
  // @ts-expect-error  nor on the soft form
  (await ensure.soft.eventually(getJob, options).toBeDefined()).value;

  // matchers that look at the produced value work as on a hard chain
  await ensure.eventually(getJob, options).toHaveProperty("status", "completed");

  // a sync producer and a promise-returning producer both give T
  const sync = ensure.eventually(() => 42, options);
  export_eventually(sync satisfies EventuallyChain<number>);
  const asyncChain = ensure.eventually(async () => "x", options);
  export_eventually(asyncChain satisfies EventuallyChain<string>);
  export_eventually(ensure.eventually(getJob, options) satisfies EventuallyChain<Job>);

  // matchers keep their argument types
  // @ts-expect-error  toBeGreaterThan takes a number
  await ensure.eventually(() => 1, options).toBeGreaterThan("1");
  // @ts-expect-error  toHaveLength needs an array-like subject... and a number
  await ensure.eventually(() => [1], options).toHaveLength("1");

  // times are numbers or strings with a unit; a bare string is not a duration
  ensure.eventually(getJob, { timeout: 5000, interval: 100 });
  ensure.eventually(getJob, { timeout: "2m", interval: "1.5s" });
  ensure.eventually(getJob, { attempts: 3 });
  ensure.eventually(getJob, { timeout: { duration: 2, unit: "s" } });
  // @ts-expect-error  '30 seconds' has no recognised unit
  ensure.eventually(getJob, { timeout: "30 seconds" });
  // @ts-expect-error  options are required: a budget must be given
  ensure.eventually(getJob);

  // soft eventually has the same shape
  const soft = ensure.soft.eventually(getJob, options);
  export_eventually(soft satisfies EventuallyChain<Job>);
}

// Helpers that make the narrowing checks above type-check without executing anything.
declare function export_value(value: Job): void;
declare function export_string(value: string): void;
declare function export_date(value: Date): void;
declare function export_soft(value: SoftChain<Job>): void;
declare function export_eventually(value: unknown): void;
export { resolvesCases, softResolves, eventuallyCases };
