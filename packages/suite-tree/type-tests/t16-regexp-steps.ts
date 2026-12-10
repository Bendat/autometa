// D-100 1.2: a step's text may be a RegExp. Its capture groups arrive as strings, then the world (`this` too); options go in
// the middle, as for a text step. A RegExp's type does not say how many groups it has, so the handler takes them as a rest
// parameter: `(...args: [...string[], World])`. No parameter type converts a group.
import type { Assert, Equal } from './schema';
import { defineParameterType, defineSuite, defineStepPack, type WorldOf } from '@autometa/suite-tree';
import { tableOf } from '@autometa/gherkin';

const count = defineParameterType({ name: 'count', regexp: /\d+/, transformer: (text) => Number(text) });
const cafe = defineSuite({ parameterTypes: [count] });
const orders = cafe.group('orders');
const { Given, When, Then } = orders;
type W = WorldOf<typeof orders>;

// ---- the groups are strings, and the world comes last, typed as the node's world
Given(/^a (\w+) cup of (\d+)$/, (...args: [...string[], W]) => {
  type _args = Assert<Equal<typeof args, [...string[], W]>>;
  const world = args[args.length - 1];
  void world;
});

// ---- a group that looks like a parameter type ({int}, or the count type's pattern) is still a string
When(/^I add (\d+) cups$/, (...args: [...string[], W]) => {
  const first = args[0];
  // @ts-expect-error  a group is a string, not a number
  const asNumber: number = first;
  void asNumber;
});

// ---- `this` is the world in a function handler
Then(/^the total is (\d+)$/, function (this: W, ...args: [...string[], W]) {
  type _this = Assert<Equal<typeof this, W>>;
  void args;
});

// ---- options in the middle: a timeout, and a table the step reads (typed by its declaration)
Given(/^an order of (\d+) cups$/, { timeout: '5s' }, (...args: [...string[], W]) => {
  void args;
});
When(/^the order is placed (\d+)$/, { table: tableOf({ drink: 'string' }) }, function (...args: [...string[], W]) {
  void args;
  // `this` is the step's own world: the table it declares is typed, and a doc string it does not declare is a message
  void this.table.hashes();
  // @ts-expect-error  a step that declares no doc string has none to read
  void this.docString.content;
});

// ---- a misspelt option on a RegExp step is refused, as on a text step
// @ts-expect-error  'tags' is not a step option
Given(/^x$/, { tags: '@slow' }, () => undefined);

// ---- a text step keeps its own typing: its parameter is the parameter type's output
Given('a {count} cup', (n, world) => {
  type _n = Assert<Equal<typeof n, number>>;
  void world.app;
});

// ---- a RegExp step in a pack takes the same handler
const greeting = defineStepPack('greeting', {}, ({ Given: packGiven }) => {
  // a pack's steps see the pack's needs, not the node's world
  packGiven(/^hello (\w+)$/, (...args: unknown[]) => void args);
});
void greeting;
void Then;
