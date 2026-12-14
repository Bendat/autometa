// Claim 4 (E1, D-23, D-24): the world at a step in a module. A step registered on a module sees the root's, the
// group's and the module's fixtures, state, env and matchers, fully typed. Arguments first, the world last, `this` bound
// to the same world. Typed parameters come from parameter types declared on an ancestor.
import type { Assert, Equal } from './schema';
import type { WorldOf } from '@autometa/suite-tree';
import type { Clock, Db, ContractRepairController, ContractRepairJob, CreateJobResponse, HttpClient } from './support';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';
const { Given, When, Then, Before, After, current, state, tableOf, docStringOf } = contractRepairModule;

type W = WorldOf<typeof contractRepairModule>;

// ---- what the world holds (D-23): app for your services, state for slots, package fixtures and built-ins at the top
type _http = Assert<Equal<W['http'], HttpClient>>;                                             // package fixture, top level
type _app = Assert<Equal<keyof W['app'], 'clock' | 'db' | 'contractRepair'>>;                  // root's, group's
type _clock = Assert<Equal<W['app']['clock'], Clock>>;                                         // root, worker scope
type _db = Assert<Equal<W['app']['db'], Db>>;                                                  // root, worker scope
type _ctl = Assert<Equal<W['app']['contractRepair'], ContractRepairController>>;               // group
type _envKeys = Assert<Equal<keyof W['env'], 'API_VERSION' | 'GATEWAY_API_KEY' | 'MODE' | 'ADMIN_API_URL'>>;
type _envUrl = Assert<Equal<W['env']['ADMIN_API_URL'], string>>;                               // group's key
type _envKey = Assert<Equal<W['env']['GATEWAY_API_KEY'], string>>;                             // optional at the root, required in admin-api
type _envMode = Assert<Equal<W['env']['MODE'], 'local' | 'ci' | 'deployed'>>;                  // root's key
type _stateTarget = Assert<Equal<W['state']['targetEnvironment'], string>>;                    // group's slot
type _stateCreate = Assert<Equal<W['state']['createJob'], CreateJobResponse>>;                 // module's slot
type _stateJob = Assert<Equal<W['state']['terminalJob'], ContractRepairJob>>;
type _builtins = Assert<Equal<keyof W & ('attach' | 'log' | 'skip' | 'signal' | 'cleanup' | 'ensure' | 'is' | 'scenario' | 'step'),
  'attach' | 'log' | 'skip' | 'signal' | 'cleanup' | 'ensure' | 'is' | 'scenario' | 'step'>>;
// the node's world has no `table` and no `docString`: a step's own options add them (data-tables DT4, claim 15), so the
// node's world is a supertype of every step's world
type _noTable = Assert<Equal<'table' extends keyof W ? true : false, false>>;
type _noDocString = Assert<Equal<'docString' extends keyof W ? true : false, false>>;

// ---- arguments first, the world last; each argument typed by its parameter type
When('I create a job with batchSize {int} for {word}', async (batchSize, environment, world) => {
  type _a1 = Assert<Equal<typeof batchSize, number>>;
  type _a2 = Assert<Equal<typeof environment, string>>;
  type _a3 = Assert<Equal<typeof world extends W ? true : false, true>>;   // the step's world is the node's, plus the step's data
  type _a4 = Assert<Equal<Omit<typeof world, 'table' | 'docString'>, Omit<W, 'table' | 'docString'>>>;
});
Then('the job ends {jobState}', (expected) => {
  // @ts-expect-error  the world is last: with one expression argument, the first parameter is that argument, not the world
  expected.state;
});
// a parameter type declared on the module (jobState), and one on the root (statusCode), both usable here
Then('request ends with {statusCode} and job {jobState}', (code, jobState) => {
  type _c = Assert<Equal<typeof code, number>>;
  type _j = Assert<Equal<typeof jobState, 'done' | 'failed'>>;
});

// ---- `this` is the same world (cucumber-js style)
When('I use this', async function (this: W) {
  type _t = Assert<Equal<typeof this, W>>;
});
When('I use this with an argument {int}', async function (n) {
  type _n = Assert<Equal<typeof n, number>>;
  type _t = Assert<Equal<typeof this.state.targetEnvironment, string>>;
  this.state.targetEnvironment = String(n);
});

// ---- state: property syntax, read and write (D-24); writing the wrong type is an error
Given('state is typed', ({ state }) => {
  state.targetEnvironment = 'staging';
  const target: string = state.targetEnvironment;
  // @ts-expect-error  Type 'number' is not assignable to type 'string'
  state.targetEnvironment = 3;
  // @ts-expect-error  Type 'string' is not assignable to type 'ContractRepairJob'
  state.terminalJob = 'done';
  // @ts-expect-error  Property 'notDeclared' does not exist on the module's state
  state.notDeclared = 1;
  // @ts-expect-error  and reading an undeclared slot is the same error
  void state.notDeclared;
  if (state.has('terminalJob')) void state.terminalJob.state;                                   // optional reads, D-24
  // @ts-expect-error  has() takes a declared slot name
  state.has('notDeclared');
  void target;
});

// ---- imported handles (the D-15 experiment): .get() and .set()
const handle = state.targetEnvironment;
type _get = Assert<Equal<ReturnType<typeof handle.get>, string>>;
handle.set('x');
// @ts-expect-error  set takes the slot's type
handle.set(1);
type _cur = Assert<Equal<ReturnType<typeof current>, WorldOf<typeof contractRepairModule>>>;

// ---- expressions: an unknown parameter type is a compile error naming it
// @ts-expect-error  Unknown parameter type {drinkSiz}
Given('I order {drinkSiz}', () => {});
// the expression gains a parameter and the handler is not updated: the world's position now receives the new argument
// @ts-expect-error  Property 'state' does not exist on type 'number'
Given('I have {int} things', ({ state }) => { void state; });
// a handler with more parameters than the expression provides
// @ts-expect-error  Target signature provides too few arguments
Given('I have things', (a, b, c) => { void [a, b, c]; });

// ---- step options sit in the middle (D-27)
Given('a slow step', { timeout: 5000 }, ({ log }) => { log('x'); });
// @ts-expect-error  unknown option
Given('a step with a bad option', { timeoutt: 5000 }, () => {});
// steps take no tags (D-98): the tags of a hook are its own, and a step is in the group or module it belongs to
// @ts-expect-error  Object literal may only specify known properties, and 'tags' does not exist in type 'StepOptions'
Given('a step with tags', { tags: '@slow' }, () => {});

// ---- hooks: the world is the only parameter; its type depends on the scope
Before(({ state, scenario }) => { state.targetEnvironment = scenario.name; });
After({ tags: '@cleanup' }, ({ app }) => { void app.contractRepair; });

// ---- step table and docString: declared in the options, typed without casts (the full claim is t15-step-data.ts)
Given('a step reads table and docString directly', { table: tableOf(), docString: docStringOf() }, ({ table, docString }) => {
  const rows = table.hashes();
  const text = docString.content.trim();
  void [rows, text];
});

// ---- attach(name, data, options?): the options are optional, and a wrong key is an error (D-113 item 2)
Given('an attachment is written', ({ attach }) => {
  attach('shot.png', new Uint8Array());
  attach('report', 'text', { mediaType: 'text/markdown', fileName: 'report.md' });
  // @ts-expect-error  the options are mediaType and fileName: a media type under another key is not one of them
  attach('report', 'text', { mediaTyp: 'text/markdown' });
});
