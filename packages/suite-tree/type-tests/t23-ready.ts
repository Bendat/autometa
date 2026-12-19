// Claim 23 (D-106, Q-117): `world.ready(name)` is the awaited read of a fixture. It is typed by the fixtures the world
// sees, in `app` and at the top, resolves to what the plain read gives, and follows the scope rule.
import type { Assert, Equal } from './schema';
import { defineStepPack, fixture, need } from '@autometa/suite-tree';
import { type Clock, type Db, type HttpClient } from './support';
import { root, When, current } from './suite';
import { backOffice } from './groups/back-office/node';

// ---- in a step: a name of `app`, or of the top of the world
When('a helper needs the database', async ({ ready }) => {
  const db = await ready('db');
  type _db = Assert<Equal<typeof db, Db>>;
  const http = await ready('http');                           // a package fixture, at the top of the world
  type _http = Assert<Equal<typeof http, HttpClient>>;
  // @ts-expect-error  not a fixture of this node
  await ready('nope');
  // @ts-expect-error  a built-in of the world is not a fixture
  await ready('env');
});

// ---- from a helper, through current(): no handler names the fixture
export async function rowCount(): Promise<number> {
  const db = await current().ready('db');
  return (await db.query('select 1')).length;
}

// ---- a group's own fixtures, an asynchronous one included: the value is what the factory resolves to
const g = root.group('ready', {
  fixtures({ layers }) {
    return layers(
      { session: async ({ ready }) => ({ opened: (await ready('clock')).now() }) },
      // a later layer awaits an earlier one
      { cart: async ({ ready }) => ({ session: await ready('session'), items: [] as string[] }) },
    );
  },
});
g.When('the cart is read', async (world) => {
  const cart = await world.ready('cart');
  type _cart = Assert<Equal<typeof cart, { session: { opened: Date }; items: string[] }>>;
  const clock = await world.ready('clock');                   // inherited from the root
  type _clock = Assert<Equal<typeof clock, Clock>>;
});

// ---- the scope rule: a worker hook awaits a worker or run fixture; a scenario fixture is a message, as `app.x` is
const scoped = root.group('ready-scopes', { fixtures() { return { perScenario: () => 1, perWorker: fixture(() => 2, { scope: 'worker' }) }; } });
scoped.BeforeAll(async ({ ready }) => {
  const two = await ready('perWorker');
  type _two = Assert<Equal<typeof two, number>>;
  // @ts-expect-error  perScenario is scenario-scoped: a worker hook reads a message, not a number
  const one: number = await ready('perScenario');
  void one;
});
root.BeforeAll(async ({ ready }) => { await ready('db'); });

// ---- `ready` is a built-in name of the world: a fixture cannot take it
// @ts-expect-error  fixture ready is a built-in name of the world: pick another name
root.group('takes-ready', { fixtures() { return { ready: () => 1 }; } });

// ---- a distributed pack awaits what it asked for, at the top of its need or under `app`
export const readyPack = defineStepPack('ready-pack', { requires: { world: need<{ http: HttpClient; app: { clock: Clock } }>() } }, ({ When: PackWhen }) => {
  PackWhen('the pack waits', async ({ ready }) => {
    const http = await ready('http');
    type _http = Assert<Equal<typeof http, HttpClient>>;
    const clock = await ready('clock');
    type _clock = Assert<Equal<typeof clock, Clock>>;
    // @ts-expect-error  the pack did not ask for db
    await ready('db');
  });
});
root.group('uses-ready-pack', { use: [readyPack] });

// ---- an anchored pack sees its anchor's `ready`, and attaches below the anchor
export const anchoredReady = defineStepPack(backOffice, 'anchored-ready', ({ When: PackWhen }) => {
  PackWhen('the anchored pack waits', async ({ ready }) => {
    const refunds = await ready('refunds');
    void refunds.create({ environment: 'ci', batchSize: 1 });
  });
});
backOffice.module('uses-anchored-ready', { use: [anchoredReady], fixtures() { return { extra: async () => 1 }; } });
