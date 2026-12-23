// Claim 14 (D-100 6.2, 6.3 and 6.5): a hook takes `{ name?, tags?, order?, timeout? }`, and a step or a hook's `timeout` is
// milliseconds or a duration string. The name is an option, never a first argument, and `{ duration, unit }` is not a form.
// An option a hook or a step does not have is refused from a variable or a spread too, not only from a literal (D-104).
import type { Assert, Equal } from './schema';
import { defineSuite, type DurationString, type HookOptions, type StepOptions } from '@autometa/suite-tree';

declare const maybe: HookOptions | undefined;
declare const cond: boolean;

const cafe = defineSuite();
const { Given, Before, After, BeforeStep, AfterStep, BeforeFeature, AfterFeature, BeforeRule, AfterRule, BeforeAll, AfterAll, BeforeRun, AfterRun } = cafe;

// ---- the shapes
type _hook = Assert<Equal<HookOptions, { readonly name?: string; readonly tags?: string; readonly order?: number; readonly timeout?: number | DurationString }>>;
type _step = Assert<Equal<keyof StepOptions, 'timeout' | 'table' | 'transpose' | 'docString' | 'perf'>>;
type _stepPerf = Assert<Equal<StepOptions['perf'], 'setup' | undefined>>;
type _stepTimeout = Assert<Equal<StepOptions['timeout'], number | DurationString | undefined>>;
type _units = Assert<Equal<'500ms' | '30s' | '2m' | '1h' extends DurationString ? true : false, true>>;

// ---- every kind takes a name and a timeout
Before({ name: 'warm cache', timeout: '5s' }, () => {});
After({ name: 'flush', timeout: 100 }, () => {});
BeforeStep({ name: 'tick', timeout: '500ms' }, () => {});
AfterStep({ name: 'tock', timeout: '1h' }, () => {});
BeforeFeature({ name: 'seed', timeout: '2m' }, () => {});
AfterFeature({ name: 'sweep', timeout: '30s' }, () => {});
BeforeRule({ name: 'open the till', timeout: '10s', tags: '@till', order: 2 }, () => {});
AfterRule({ name: 'count the till', timeout: 5000 }, () => {});
BeforeAll({ name: 'boot', timeout: '30s' }, () => {});
AfterAll({ name: 'stop', timeout: 5000 }, () => {});
BeforeRun({ name: 'prepare', timeout: '1m' }, () => {});
AfterRun({ name: 'report', timeout: '5s' }, () => {});
// together with the other options, in any order
Before({ order: 2, tags: '@slow', timeout: '10s', name: 'all of them' }, () => {});

// ---- a step takes a timeout in either form
Given('a slow step', { timeout: '30s' }, () => {});
Given('a slower step', { timeout: 30_000 }, () => {});
// A load's set-up step (D-201): the only value `perf` takes.
Given('the café has espresso in stock', { perf: 'setup' }, () => {});
// @ts-expect-error  every step is timed unless it says it is set-up: there is no 'timed'
Given('a timed step', { perf: 'timed' }, () => {});

// ---- the object form of the builder is not a form
// @ts-expect-error  Type '{ duration: number; unit: "s"; }' is not assignable to type 'number | DurationString'
Given('a step with the builder form', { timeout: { duration: 5, unit: 's' } }, () => {});
// @ts-expect-error  nor on a hook
Before({ timeout: { duration: 5, unit: 's' } }, () => {});
// @ts-expect-error  a unit the grammar does not have
Before({ timeout: '30sec' }, () => {});
// @ts-expect-error  a string that does not start with a number
Before({ timeout: 'soon' }, () => {});

// ---- the name is an option, and nothing else
// @ts-expect-error  there is no positional form: Before("warm cache", fn)
Before('warm cache', () => {});
// @ts-expect-error  nor with options after the name
Before('warm cache', { timeout: '5s' }, () => {});
// @ts-expect-error  the name is a string
Before({ name: 42 }, () => {});
// @ts-expect-error  a step has no name of its own: its text is its name
Given('a step', { name: 'nope' }, () => {});
// @ts-expect-error  `description` is the executor's word, not the tree's
Before({ description: 'warm cache' }, () => {});

// ---- an option the hook does not have, from a variable too (D-104)
const typo = { name: 'x', timout: 5000 };
// @ts-expect-error  'timout' is not a hook option: the options are name, tags, order and timeout
Before(typo, () => {});
// @ts-expect-error  a spread carries the key along
Before({ ...typo, order: 1 }, () => {});
// @ts-expect-error  a weak type with no key in common
Before({ timout: 5000 } as { timout: number }, () => {});
// @ts-expect-error  'table' is a step's option, not a hook's
Before({ name: 'x', table: 1 }, () => {});
const annotated: HookOptions = { name: 'x' };
Before(annotated, () => {});
Before({ name: 'x', timeout: '5s' } as const, () => {});
const widened = { name: 'x', timeout: '5s' };
// @ts-expect-error  a string that is not a DurationString (unchanged)
Before(widened, () => {});
Before({}, () => {});
Before(maybe ?? {}, () => {});
Before(cond ? { name: 'a' } : { order: 1 }, () => {});
Before({ ...(cond ? { tags: '@a' } : {}), name: 'n' }, () => {});
Before({ name: 'x' }, (world) => { void world; });
BeforeAll({ timeout: 100 }, function () { void this; });

// ---- and a step's, from a variable
const stepTypo = { timeout: 5, timout: 5 };
// @ts-expect-error  'timout' is not a step option: the options are timeout, table, transpose and docString
Given('a step with a typo in a variable', stepTypo, () => {});
