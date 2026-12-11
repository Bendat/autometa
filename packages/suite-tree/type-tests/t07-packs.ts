// Claim 7: step packs (E8). `use: [pack]` on a node. A pack declares what it needs; attaching it to a node that cannot
// provide that is a compile error whose text names the missing piece.
import type { Assert, Equal } from './schema';
import { defineFacet, defineMatcher, defineStepPack, need, response, slot } from '@autometa/suite-tree';
import { docStringOf, tableOf } from '@autometa/gherkin';
import { root, statusCode } from './suite';
import { adminApi } from './groups/admin-api/node';
import { publicApi } from './groups/public-api/node';
import { contractRepairModule } from './groups/admin-api/contract-repair/node';
import type { Clock, CreateJobResponse, HttpClient, Order } from './support';

// ---- a distributed pack: it needs an `http` fixture and the `statusCode` parameter type
export const httpStatusPack = defineStepPack(
  'http-status',
  { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient }>() } },
  ({ Then, When }) => {
    When('I get {string}', async (path, { http }) => {
      type _path = Assert<Equal<typeof path, string>>;
      type _http = Assert<Equal<typeof http, HttpClient>>;
      await http.get(path);
    });
    Then('the status is {statusCode}', (code, world) => {
      type _code = Assert<Equal<typeof code, number>>;
      world.log(`expected ${code}`);
    });
    // @ts-expect-error  the pack asked for `http` only: nothing else of the host's world is visible to it
    When('I look for the catalogue', ({ catalogue }) => void catalogue);
    // @ts-expect-error  the pack did not ask for {jobState}
    When('a {jobState} job', () => {});
  },
);

// ---- attached where the need is met: the root has `http` and `statusCode`; every descendant inherits both
const okRoot = root.group('with-pack-1', { use: [httpStatusPack] });
okRoot.module('inherits-it', { use: [httpStatusPack] });
adminApi.module('also-fine', { use: [httpStatusPack] });
publicApi.module('also-fine-too', { use: [httpStatusPack] });
contractRepairModule.When('the pack is a package, not a node: steps registered by the pack are not on the node', () => {});

// ---- attached where the need is not met: a suite whose root has no `http`
import { defineSuite } from '@autometa/suite-tree';
const bare = defineSuite({});
// @ts-expect-error  step pack http-status needs http, which this node does not provide
bare.group('no-http', { use: [httpStatusPack] });

// ---- a need the node provides itself, in its own `fixtures` method (D-71, D-75), counts as met
export const appHttpPack = defineStepPack('app-http', { requires: { world: need<{ app: { http: HttpClient } }>() } }, () => {});
export const clockPack = defineStepPack('app-clock', { requires: { world: need<{ app: { http: HttpClient; clock: Clock } }>() } }, () => {});
bare.group('own-fixtures', {
  fixtures({ fixture }) {
    return { http: fixture(() => ({}) as HttpClient) };
  },
  use: [appHttpPack],
});
// the need is met by what the node has and what it inherits together
bare.group('has-one', { fixtures({ fixture }) { return { http: fixture(() => ({}) as HttpClient) }; } }).module('adds-the-other', {
  fixtures({ fixture }) {
    return { clock: fixture(() => ({}) as Clock) };
  },
  use: [clockPack],
});
// @ts-expect-error  step pack app-clock needs app.clock, which this node does not provide: its own fixtures give `http` only
bare.group('half', { fixtures({ fixture }) { return { http: fixture(() => ({}) as HttpClient) }; }, use: [clockPack] });
// @ts-expect-error  step pack app-http needs app.http, which this node does not provide: a `clock` is not an `http`
bare.group('wrong-fixture', { fixtures({ fixture }) { return { clock: fixture(() => ({}) as Clock) }; }, use: [appHttpPack] });

// ---- fixtures returned as a dictionary type provide only the keys they name, not every key
// @ts-expect-error  step pack app-http needs app.http, which this node does not provide: an index signature names no key
bare.group('dictionary', { fixtures(): Record<string, () => number> { return {}; }, use: [appHttpPack] });
bare.group('dictionary-with-key', {
  fixtures(): { [name: string]: () => HttpClient | number; http: () => HttpClient } {
    return { http: () => ({}) as HttpClient };
  },
  use: [appHttpPack],
});

// ---- a pack with several needs lists all that are missing
export const bigPack = defineStepPack(
  'big',
  { requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient; app: { clock: Clock } }>() } },
  () => {},
);
// @ts-expect-error  step pack big needs app.clock | http | statusCode, which this node does not provide
bare.group('missing-all', { use: [bigPack] });

// ---- an anchored pack: written inside one suite, typed by a node of it. It needs whatever the anchor provides.
export const adminPack = defineStepPack(adminApi, 'admin-extras', ({ When, Then }) => {
  When('the admin client is configured', ({ app, env, state }) => {
    type _env = Assert<Equal<typeof env.ADMIN_API_URL, string>>;
    type _s = Assert<Equal<typeof state.targetEnvironment, string>>;
    void app.contractRepair;
  });
  Then('the status is {statusCode}', () => {});
});
adminApi.module('descendant-of-anchor', { use: [adminPack] });
// @ts-expect-error  the anchor's group is admin-api: its sibling does not provide contractRepair or ADMIN_API_URL
publicApi.module('sibling', { use: [adminPack] });
// @ts-expect-error  the root does not provide contractRepair either
root.group('ancestor-of-anchor', { use: [adminPack] });

// ---- packs are data on the node: the node's declaration lists them (claim 10)
const withPack = root.group('listed', { use: [httpStatusPack] });
type _listed = Assert<Equal<typeof withPack.decl.own.packs[number], 'http-status'>>;

// ---- a pack's handlers see what it asked for and the built-ins, and never `state` (D-83): the world has no pack state, and no state at all
export const worldPack = defineStepPack('world-pack', { requires: { world: need<{ http: HttpClient }>() } }, ({ When }) => {
  When('the built-ins are there', ({ ensure, is, log, scenario, attach, skip, signal, cleanup, step, table, docString }) => {
    ensure(1).toBe(1);
    // a pack's step has none until it declares them (claim 15): both are messages here
    void [is, log, scenario, attach, skip, signal, cleanup, step, table, docString];
  });
  When('it declares a table and a doc string', { table: tableOf(), docString: docStringOf() }, ({ table, docString }) => {
    void [table.hashes(), docString.content];
  });
  // @ts-expect-error  `state` is not on a pack's world: a pack's slots are reached through `state` of its register callback
  When('it reads the world state', ({ state }) => void state);
  // @ts-expect-error  `env` is a need like any other, and this pack did not ask for it
  When('it reads the env', ({ env }) => void env);
});

// ---- private state: the pack's own steps use `state`, other code uses the pack's handle (D-83)
export const orderSteps = defineStepPack(
  'order-steps',
  {
    requires: { parameterTypes: [statusCode], world: need<{ http: HttpClient }>() },
    state: { order: slot<Order>(), placed: response<CreateJobResponse>('Place Order') },
  },
  ({ Given, Then, state }) => {
    Given('an order of {statusCode}', (code, { http }) => {
      type _get = Assert<Equal<ReturnType<typeof state.order.get>, Order>>;
      type _placed = Assert<Equal<ReturnType<typeof state.placed.get>, CreateJobResponse>>;
      void http;
      state.order.set({ reference: `R${code}`, status: 'placed', total: 1 });
      // @ts-expect-error  a slot takes the type it was declared with
      state.order.set('not an order');
    });
    Then('the order was kept', ({ ensure }) => {
      ensure(state.order.has()).toBe(true);
      // @ts-expect-error  there is no slot of that name
      state.missing.get();
    });
  },
);
// the handle from outside, typed like a node's: this is how other code reaches the slot
type _handle = Assert<Equal<ReturnType<typeof orderSteps.state.order.get>, Order>>;
type _slots = Assert<Equal<keyof typeof orderSteps.state, 'order' | 'placed'>>;
// @ts-expect-error  no slot of that name
orderSteps.state.missing;
// @ts-expect-error  from outside a slot can be read, and only the pack's own steps write it
orderSteps.state.order.set({ reference: 'R1', status: 'placed', total: 1 });

// attaching adds nothing to the node: its world has no `order`, its state has none, its parameter types are its own
const withState = root.group('with-state', { use: [orderSteps] });
withState.When('a step of the node reads the world', ({ state, app }) => {
  // @ts-expect-error  the pack's slot is not on the node's state
  state.order;
  // @ts-expect-error  nor on the fixtures
  app.order;
});
withState.When('a step of the node uses the pack handle', () => {
  const order: Order = orderSteps.state.order.get();
  void order;
});
// @ts-expect-error  the node's own handles do not list the pack's slots either
withState.state.order;
type _noOwnState = Assert<Equal<keyof typeof withState.state, keyof typeof root.state>>;

// an anchored pack may keep private state too
export const adminState = defineStepPack(adminApi, 'admin-state', { state: { checked: slot<boolean>() } }, ({ When, state }) => {
  When('the admin check ran', ({ state: nodeState }) => {
    state.checked.set(true);
    // the node's own state is on the world, as for any step of the node
    type _t = Assert<Equal<typeof nodeState.targetEnvironment, string>>;
  });
});
type _adminChecked = Assert<Equal<ReturnType<typeof adminState.state.checked.get>, boolean>>;
adminApi.module('has-admin-state', { use: [adminState] });
// @ts-expect-error  an anchored pack with state is still anchored: its sibling lacks what the anchor provides
publicApi.module('sibling-of-admin-state', { use: [adminState] });

// ---- an anchored pack's need is its anchor's world without `ensure` and `is` (AnchorNeed, D-75): a module below the
// anchor that adds a matcher and a facet still has every one the anchor has, so the anchored pack attaches to it
const adminChecks = defineStepPack(adminApi, 'admin-checks', ({ Then }) => {
  Then('the admin check passed', () => {});
});
const isBlankText = defineMatcher({ check: (actual: string) => ({ pass: actual.trim() === '' }) });
const blankText = defineFacet(({ ensure }) => ({
  isBlankText: (text: string): void => { ensure(text.trim()).toBe(''); },
}));
adminApi.module('adds-a-matcher-and-a-facet', {
  assertions: { matchers: { isBlankText }, facets: { blankText } },
  use: [adminChecks],
});

// a need the pack states is still checked: a pack that asks for `app.ledger` is refused where the node has no ledger
const needsLedger = defineStepPack('needs-ledger', { requires: { world: need<{ app: { ledger: { entries: number } } }>() } }, () => {});
// @ts-expect-error  the module has no `app.ledger`
adminApi.module('lacks-the-ledger', { use: [needsLedger] });
