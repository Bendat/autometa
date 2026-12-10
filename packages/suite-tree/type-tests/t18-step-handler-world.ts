// A RegExp step's overloads do not type its handler, so the handler annotates its world. `StepHandlerWorld<W, O>` names that
// world for the options `O` the step declares: the node's world, with `table` and `docString` typed as the step gets them. The
// annotation has to match what the step gets: a handler that claims a doc string or a table the options do not declare is an
// error at the step.
import type { Assert, Equal } from './schema';
import { defineSuite, type NoDocString, type NoTable, type StepHandlerWorld, type StepOptions, type WorldOf } from '@autometa/suite-tree';
import type { DocString } from '@autometa/gherkin';

const cafe = defineSuite({});
const orders = cafe.group('orders');
const { Given, When, tableOf, docStringOf } = orders;
type W = WorldOf<typeof orders>;

// ---- a declared doc string: the world's docString is the step's doc string, not optional
const withBody = { docString: docStringOf() };
Given(/^the body is (\d+)$/, withBody, (amount: string, world: StepHandlerWorld<W, typeof withBody>) => {
  type _doc = Assert<Equal<typeof world.docString, DocString>>;
  type _content = Assert<Equal<typeof world.docString.content, string>>;
  void amount.length;
});

// ---- an optional doc string is `DocString | undefined`
const maybeBody = { docString: docStringOf().optional() };
When(/^I send (\d+) cups$/, maybeBody, (count: string, world: StepHandlerWorld<W, typeof maybeBody>) => {
  type _opt = Assert<Equal<typeof world.docString, DocString | undefined>>;
  void world.docString?.content;
  void count.length;
});

// ---- a declared table: the world's table is the typed table, and a doc string it does not declare is a message
const drinks = { table: tableOf({ drink: 'string' }) };
Given(/^the drinks are listed (\d+)$/, drinks, (count: string, world: StepHandlerWorld<W, typeof drinks>) => {
  type _rows = Assert<Equal<ReturnType<typeof world.table.hashes>[number], { drink: string }>>;
  type _doc = Assert<Equal<typeof world.docString, NoDocString>>;
  void count.length;
});

// ---- a table and a doc string together
const both = { table: tableOf({ drink: 'string' }), docString: docStringOf().optional() };
When(/^I order (\d+) cups$/, both, (count: string, world: StepHandlerWorld<W, typeof both>) => {
  type _rows = Assert<Equal<ReturnType<typeof world.table.hashes>[number], { drink: string }>>;
  type _doc = Assert<Equal<typeof world.docString, DocString | undefined>>;
  void count.length;
});

// ---- nothing declared: both members are the messages, reading one is a compile error (as for a text step)
Given(/^nothing is declared (\d+)$/, {}, (count: string, world: StepHandlerWorld<W, {}>) => {
  type _t = Assert<Equal<typeof world.table, NoTable>>;
  type _d = Assert<Equal<typeof world.docString, NoDocString>>;
  void count.length;
});
Given(/^no options at all$/, (world: StepHandlerWorld<W, {}>) => {
  type _d = Assert<Equal<typeof world.docString, NoDocString>>;
  void world;
});

// ---- the annotation is the step's world, so the same handler is accepted by the RegExp overload that matches its groups
Given(/^the card for (\w+) has (\d+) stamps$/, withBody, (card: string, stamps: string, world: StepHandlerWorld<W, typeof withBody>) => {
  void card.length;
  void stamps.length;
  void world.docString.content.length;
});

// ---- a duration string in the options needs `as const` (or `satisfies StepOptions`): without it the timeout widens to string
const plainTimed = { timeout: '5s' };
// @ts-expect-error  the timeout is string, not a duration string
Given('a plainly declared timeout', plainTimed, () => undefined);
const timed = { timeout: '5s' } as const;
Given(/^a timed (\d+)$/, timed, (count: string, world: StepHandlerWorld<W, typeof timed>) => {
  void count.length;
  void world;
});

// ---- options annotated with StepOptions lose the declaration: the world says the step declares neither
const wideOptions: StepOptions = { docString: docStringOf() };
Given(/^a wide annotation (\d+)$/, wideOptions, (count: string, world: StepHandlerWorld<W, typeof wideOptions>) => {
  type _wide = Assert<Equal<typeof world.docString, NoDocString>>;
  void count.length;
});

// ---- a wrong annotation is an error: the step declares no doc string, so its world's docString is a message, not a DocString
const noBody = { timeout: 1000 };
// @ts-expect-error  the handler claims a doc string the options do not declare
Given(/^claims a body (\d+)$/, noBody, (count: string, world: StepHandlerWorld<W, typeof withBody>) => void [count, world]);

// ---- a wrong annotation the other way: the step declares a doc string, and the handler claims a table it does not have
// @ts-expect-error  the handler claims a table the options do not declare
When(/^claims a table (\d+)$/, withBody, (count: string, world: StepHandlerWorld<W, typeof drinks>) => void [count, world]);

// ---- a handler annotated with the plain node world takes a step that declares a doc string (it is a supertype of every step's world)
When(/^a plain annotation (\d+)$/, withBody, (count: string, world: W) => {
  void count.length;
  void world;
});
