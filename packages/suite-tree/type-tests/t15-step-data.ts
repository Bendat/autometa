// Claim 15 (data-tables DT4, DT5, DT6, DT8, DT12, DT13; D-100 1.1 and 1.6): a step declares the table and the doc string it
// reads in its options, and the world's `table` and `docString` are typed by the declaration. A step that declares none has
// none: the member is a message type, so reading it is a compile error that says what to add.
import type { Assert, Equal, StandardSchemaV1 } from './schema';
import { defineParameterType, defineStepPack, defineSuite, type NoDocString, type NoTable, type WorldOf } from '@autometa/suite-tree';
import { defineDocStringType, defineTableType, docStringOf as gherkinDocStringOf, tableOf as gherkinTableOf } from '@autometa/gherkin';

// ---- what a suite registers: a parameter type, a table type and two doc-string types
type Size = 'S' | 'M' | 'L';
const drinkSize = defineParameterType({ name: 'drinkSize', regexp: /S|M|L/, transformer: (text) => text as Size });
class OrderLine { constructor(readonly drink: string, readonly shots: number) {} }
const orderLine = defineTableType({
  name: 'orderLine',
  columns: { drink: 'string', shots: 'int' },
  entry: (row) => new OrderLine(row.drink, row.shots),
});
const coordinates = defineTableType({ name: 'coordinates', row: ([lat, lon]) => ({ lat: Number(lat), lon: Number(lon) }) });
const menuBoard = defineTableType({ name: 'menuBoard', table: (table) => new Map(Object.entries(table.hashesBy())) });
interface OrderPayload { readonly drink: string; readonly size: Size; readonly shots: number }
declare const OrderSchema: StandardSchemaV1<unknown, OrderPayload>;
const orderJson = defineDocStringType({ name: 'orderJson', contentType: 'json', schema: OrderSchema });
const receipt = defineDocStringType({ name: 'receipt', transformer: (content) => ({ lines: content.split('\n') }) });
// built, and never registered on a node
const stray = defineTableType({ name: 'stray', row: (cells) => cells });
const strayNote = defineDocStringType({ name: 'strayNote', transformer: (content) => content.length });

const cafe = defineSuite({ parameterTypes: [drinkSize], tableTypes: [orderLine], docStringTypes: [orderJson] });
// a group's own registrations join its ancestors': names are unique across the tree
const orders = cafe.group('orders', { tableTypes: [coordinates, menuBoard], docStringTypes: [receipt] });
const deeper = orders.module('deeper');
const { Given, When, Then, tableOf, docStringOf } = orders;

// ---- undeclared means none (DT4): the step's `table` and `docString` are messages, and reading one is a compile error that says so
type W = WorldOf<typeof orders>;
type _noTableText = Assert<Equal<NoTable, 'This step declares no table: add { table: tableOf(...) } to its options'>>;
Given('nothing is declared', ({ table, docString }) => {
  type _t = Assert<Equal<typeof table, NoTable>>;
  type _d = Assert<Equal<typeof docString, NoDocString>>;
  // @ts-expect-error  Property 'hashes' does not exist on type '"This step declares no table: ..."'
  table.hashes();
  // @ts-expect-error  Property 'content' does not exist on type '"This step declares no doc string: ..."'
  docString.content;
});
// options that declare neither leave both as messages
Given('only a timeout', { timeout: '5s' }, ({ table, docString }) => {
  type _t = Assert<Equal<typeof table, NoTable>>;
  type _d = Assert<Equal<typeof docString, NoDocString>>;
});
// one declared, the other still a message
When('a table and no doc string', { table: tableOf() }, ({ table, docString }) => {
  void table.hashes();
  type _d = Assert<Equal<typeof docString, NoDocString>>;
});
When('a doc string and no table', { docString: docStringOf() }, ({ table, docString }) => {
  void docString.content;
  type _t = Assert<Equal<typeof table, NoTable>>;
});

// ---- tableOf(spec) types the rows (DT5), with the node's parameter types by name
const OrderRows = tableOf({ drink: 'string', size: 'drinkSize', shots: 'int' });
When('I place these orders', { table: OrderRows }, ({ table, app }) => {
  type Row = { drink: string; size: Size; shots: number };
  type _hashes = Assert<Equal<ReturnType<typeof table.hashes>, Row[]>>;
  const [first] = table.hashes();
  type _size = Assert<Equal<NonNullable<typeof first>['size'], Size>>;
  type _column = Assert<Equal<ReturnType<typeof table.column<'shots'>>, number[]>>;
  type _by = Assert<Equal<ReturnType<typeof table.hashesBy<'drink'>>, Record<string, Row>>>;
  // the grid accessors show the feature file as written: strings
  type _cell = Assert<Equal<ReturnType<typeof table.cell>, string>>;
  type _raw = Assert<Equal<ReturnType<typeof table.raw>, string[][]>>;
  void app;
});
// the options are inline too
When('I place these inline orders', { table: tableOf({ drink: 'string', shots: { type: 'int', optional: true } }) }, ({ table }) => {
  type _row = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; shots: number | undefined }[]>>;
});
// a `json` column reads `#null`, `#notpresent`, JSON values and text: it is `unknown`, and its key is optional (`#notpresent` leaves it out)
When('I place json orders', { table: tableOf({ drink: 'string', extras: 'json' }) }, ({ table }) => {
  type _row = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; extras?: unknown }[]>>;
});
// `json` is a column type only: it is not a parameter type of step text
// @ts-expect-error  the expression names a parameter type that does not exist
Given('a {json} cell', () => {});
// `tableOf()` is a table of strings
When('I place anything', { table: tableOf() }, ({ table }) => {
  type _row = Assert<Equal<ReturnType<typeof table.hashes>, Record<string, string>[]>>;
});
// `this` in a function handler has the typed table too (E1)
When('I place orders in a function', { table: OrderRows }, function () {
  type _row = Assert<Equal<ReturnType<typeof this.table.hashes>[number]['shots'], number>>;
});
// a spec made on an ancestor works in every descendant: the ancestor's parameter types are the node's
const RootRows = cafe.tableOf({ size: 'drinkSize' });
deeper.When('a descendant uses the root spec', { table: RootRows }, ({ table }) => {
  type _row = Assert<Equal<ReturnType<typeof table.hashes>, { size: Size }[]>>;
});
// a column type that is not a parameter type of the node is an error at the spec, naming the column
// @ts-expect-error  Unknown parameter type 'drinkSiz' in column 'size'
tableOf({ drink: 'string', size: 'drinkSiz' });
// @ts-expect-error  an object column too
tableOf({ size: { type: 'drinkSiz' } });
// the gherkin package's own tableOf knows the built-in types only
gherkinTableOf({ shots: 'int' });
// @ts-expect-error  drinkSize is a type of this node, not a built-in one
gherkinTableOf({ size: 'drinkSize' });

// ---- optional: the step runs without a table, and the type says so
When('I may place orders', { table: OrderRows.optional() }, ({ table }) => {
  type _optional = Assert<Equal<typeof table extends undefined ? true : false, false>>;
  type _maybe = Assert<Equal<undefined extends typeof table ? true : false, true>>;
  // @ts-expect-error  'table' is possibly 'undefined'
  table.hashes();
  if (table) {
    type _row = Assert<Equal<ReturnType<typeof table.hashes>[number]['shots'], number>>;
  }
});

// ---- transpose (DT8): one declaration reads a vertical table
When('I place a vertical order', { table: tableOf({ size: 'drinkSize', shots: 'int' }), transpose: true }, ({ table }) => {
  type _row = Assert<Equal<ReturnType<typeof table.hashes>, { size: Size; shots: number }[]>>;
});
// @ts-expect-error  Type '{ readonly error: "transpose needs a table option"; }' is not assignable to type 'boolean'
When('a vertical order without a table', { transpose: true }, () => {});

// ---- registered table types (DT6), selected by value: `value` is what the type converts to
When('I place these order lines', { table: orderLine }, ({ table }) => {
  type _value = Assert<Equal<typeof table.value, OrderLine[]>>;
  type _row = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; shots: number }[]>>;
});
// registered on the node's own list
When('I read coordinates', { table: coordinates }, ({ table }) => {
  type _value = Assert<Equal<typeof table.value, { lat: number; lon: number }[]>>;
});
When('I read the menu board', { table: menuBoard }, ({ table }) => {
  type _value = Assert<Equal<typeof table.value, Map<string, Record<string, string>>>>;
});
When('I may read order lines', { table: orderLine.optional() }, ({ table }) => {
  type _maybe = Assert<Equal<undefined extends typeof table ? true : false, true>>;
  if (table) {
    type _value = Assert<Equal<typeof table.value, OrderLine[]>>;
  }
});
// inherited: the root registered orderLine, the group and the module below use it
deeper.When('a module uses an inherited type', { table: orderLine }, ({ table }) => {
  type _value = Assert<Equal<typeof table.value, OrderLine[]>>;
});
// a type registered on a sibling or below is not registered here: the root registered orderLine only
cafe.When('the root uses its own type', { table: orderLine }, () => {});
// @ts-expect-error  tableType 'coordinates' is not registered on this node or its ancestors
cafe.When('the root uses a type of its group', { table: coordinates }, () => {});
// @ts-expect-error  tableType 'stray' is not registered on this node or its ancestors
When('I use a type nobody registered', { table: stray }, () => {});
// @ts-expect-error  the optional form is checked too
When('I use a type nobody registered, optionally', { table: stray.optional() }, () => {});

// ---- doc strings (DT12): content and content type always; value when a converter is declared (D-100 1.6)
When('I read a note', { docString: docStringOf() }, ({ docString }) => {
  type _content = Assert<Equal<typeof docString.content, string>>;
  type _contentType = Assert<Equal<typeof docString.contentType, string | undefined>>;
  // @ts-expect-error  a text doc string has no value
  docString.value;
});
When('I read a note of one content type', { docString: docStringOf({ contentType: 'xml' }) }, ({ docString }) => {
  type _contentType = Assert<Equal<typeof docString.contentType, string | undefined>>;
});
When('I read some json', { docString: docStringOf.json() }, ({ docString }) => {
  type _value = Assert<Equal<typeof docString.value, unknown>>;
  type _content = Assert<Equal<typeof docString.content, string>>;
});
When('I submit this order', { docString: docStringOf.json(OrderSchema) }, ({ docString }) => {
  type _value = Assert<Equal<typeof docString.value, OrderPayload>>;
  type _content = Assert<Equal<typeof docString.content, string>>;
  type _contentType = Assert<Equal<typeof docString.contentType, string | undefined>>;
});
When('I submit this registered order', { docString: orderJson }, ({ docString }) => {
  type _value = Assert<Equal<typeof docString.value, OrderPayload>>;
});
When('I read this receipt', { docString: receipt }, ({ docString }) => {
  type _value = Assert<Equal<typeof docString.value, { lines: string[] }>>;
});
When('I may read a note', { docString: docStringOf().optional() }, ({ docString }) => {
  // @ts-expect-error  'docString' is possibly 'undefined'
  docString.content;
  if (docString) {
    type _content = Assert<Equal<typeof docString.content, string>>;
  }
});
// @ts-expect-error  docStringType 'strayNote' is not registered on this node or its ancestors
When('I use a doc string type nobody registered', { docString: strayNote }, () => {});

// ---- a table and a doc string on one step (DT13): each declaration types its own member
When('I place these orders with a note', { table: OrderRows, docString: docStringOf.json(OrderSchema) }, ({ table, docString }) => {
  type _row = Assert<Equal<ReturnType<typeof table.hashes>[number]['size'], Size>>;
  type _value = Assert<Equal<typeof docString.value, OrderPayload>>;
});
// the world's other members are what they were
When('the rest of the world is unchanged', { table: tableOf() }, ({ state, app, step, scenario, feature, ensure }) => {
  void [state, app, step.text, scenario.name, feature.uri];
  ensure(1).toBe(1);
});

// ---- the options are checked: a misspelt option, tags and an option that is not one are errors
// @ts-expect-error  'tabel' is not a step option: the options are timeout, table, transpose and docString
When('a misspelt option', { tabel: tableOf() }, () => {});
// @ts-expect-error  'tags' is not a step option: steps take no tags
When('a step with tags', { tags: '@slow', table: tableOf() }, () => {});
// @ts-expect-error  a table option holds a table declaration, not rows
When('rows instead of a declaration', { table: [['a']] }, () => {});

// ---- step packs take the same options (a pack's steps are not checked against a node's registrations)
export const orderPack = defineStepPack('order-rows', {}, ({ When: PackWhen, Then: PackThen }) => {
  PackWhen('the pack reads a table', { table: gherkinTableOf({ drink: 'string', shots: 'int' }) }, ({ table }) => {
    type _row = Assert<Equal<ReturnType<typeof table.hashes>, { drink: string; shots: number }[]>>;
  });
  PackWhen('the pack reads a doc string', { docString: gherkinDocStringOf.json(OrderSchema) }, ({ docString }) => {
    type _value = Assert<Equal<typeof docString.value, OrderPayload>>;
  });
  PackThen('the pack declares nothing', ({ table, docString }) => {
    type _t = Assert<Equal<typeof table, NoTable>>;
    type _d = Assert<Equal<typeof docString, NoDocString>>;
  });
  PackWhen('the pack may read a table', { table: gherkinTableOf().optional() }, ({ table }) => {
    // @ts-expect-error  'table' is possibly 'undefined'
    table.hashes();
  });
});

// ---- a helper typed with the node's world takes the world of any step (the node's world carries neither member)
type _nodeHasNoTable = Assert<Equal<'table' | 'docString' extends keyof W ? true : false, false>>;
type _supertypeKeyed = Assert<Equal<keyof W & ('table' | 'docString'), never>>;
declare function helper(world: W): void;
declare function helperOfFeature(world: WorldOf<typeof deeper>): void;
// a step that declares nothing, a table, a doc string, both, and each of them optional
Given('helper, nothing declared', (world) => { helper(world); });
Given('helper, a table', { table: tableOf({ drink: 'string' }) }, (world) => { helper(world); });
Given('helper, an optional table', { table: tableOf().optional() }, (world) => { helper(world); });
Given('helper, a doc string', { docString: docStringOf() }, (world) => { helper(world); });
Given('helper, both', { table: tableOf(), docString: docStringOf.json(OrderSchema) }, (world) => { helper(world); });
Given('helper, a registered table type', { table: orderLine, transpose: true }, (world) => { helper(world); });
// a `function` handler: `this` is the same world
Given('helper, this', { table: tableOf() }, function () { helper(this); this.table.hashes(); });
Given('helper, this, undeclared', function () {
  helper(this);
  // @ts-expect-error  Property 'hashes' does not exist on type '"This step declares no table: ..."'
  this.table.hashes();
});
// the helper still cannot read what the node's world lacks
declare const helperWorld: W;
// @ts-expect-error  Property 'table' does not exist on the node's world: a step declares it in its options
helperWorld.table;
// a pack's helper, a step pack's steps, and the world of another node of the tree
const packed = defineStepPack(orders, 'helped', ({ Given: PackGiven }) => {
  PackGiven('a pack step, undeclared', (world) => { helper(world); });
  PackGiven('a pack step, a table', { table: tableOf() }, (world) => { helper(world); });
  PackGiven('a pack step, a doc string', { docString: docStringOf() }, (world) => { helper(world); });
});
void packed;
deeper.Given('a deeper step', { table: tableOf() }, (world) => { helperOfFeature(world); });
