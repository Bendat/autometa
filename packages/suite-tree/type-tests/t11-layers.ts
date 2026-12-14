// Claim 11 (D-81, fixture-siblings.md option A): fixture layers. `fixtures({ layers }) { return layers({...}, {...}) }`: each
// layer sees the fixtures of the layers before it, typed. Siblings are typed, a forward reference is a compile error that
// names the layer rule, override and scope still type (D-71, D-73), the D-69 rule holds across layers, and a step sees every
// fixture with no annotation. Ported from the design's prototype (t11-layers.ts), against the package's own types.
import type { Assert, Equal } from './schema';
import { defineEnv, defineSuite, fixture as fixtureTop, override as overrideTop, type WorldOf } from '@autometa/suite-tree';
import { e, httpClient, connect, AuditClient, OrdersClient, OrdersRepo, type Db, type HttpClient, type Order } from './support';

const env = defineEnv({ MODE: e.enum(['local', 'ci']), DB_URL: e.url().default('mongodb://localhost') });
const root = defineSuite({
  env,
  fixtures({ fixture }) {
    return {
      http: httpClient(),                                                     // a package fixture, top of the world
      db: fixture(({ env }) => connect(env.DB_URL), { scope: 'worker' }),
      clock: fixture(() => new Date(), { scope: 'run' }),
    };
  },
});

// ---- claim 1: a factory sees the fixtures of earlier layers, typed
// Example 1: an HTTP client, and a domain client built from it, in one group.
const shop = root.group('shop', {
  env: (parent) => ({ SHOP_URL: e.url().default('http://localhost:4000'), MODE: parent.MODE }),
  fixtures({ layers }) {
    return layers(
      { shopHttp: ({ http, env }) => http.with({ baseUrl: env.SHOP_URL }) },
      { orders: ({ app }) => new OrdersClient(app.shopHttp) },
    );
  },
});
type Shop = typeof shop['~spec']['app'];
type _c1a = Assert<Equal<Shop['shopHttp']['out'], HttpClient>>;
type _c1b = Assert<Equal<Shop['orders']['out'], OrdersClient>>;                // built from the sibling, typed

// Example 2: a worker-scoped db, and a per-scenario repository built from it, both in the node that declares them.
const store = root.group('store', {
  env: (parent) => ({ STORE_DB_URL: e.url().default('mongodb://localhost/store'), MODE: parent.MODE }),
  fixtures({ layers, fixture }) {
    return layers(
      { storeDb: fixture(({ env }) => connect(env.STORE_DB_URL), { scope: 'worker' }) },
      { orderRepo: ({ app }) => new OrdersRepo(app.storeDb) },
    );
  },
});
type Store = typeof store['~spec']['app'];
type _c2a = Assert<Equal<Store['storeDb']['scope'], 'worker'>>;
type _c2b = Assert<Equal<Store['orderRepo']['scope'], 'scenario'>>;
type _c2c = Assert<Equal<Store['orderRepo']['out'], OrdersRepo>>;

// Example 3: a group overrides the inherited http and adds clients that use the overridden one.
const orders = root.group('orders', {
  env: (parent) => ({ ORDERS_URL: e.url().default('http://localhost:4100'), MODE: parent.MODE }),
  fixtures({ layers, override }) {
    return layers(
      { http: override(({ http, env }) => http.with({ baseUrl: env.ORDERS_URL })) },
      { orders: ({ http }) => new OrdersClient(http), audit: ({ http }) => new AuditClient(http) },
    );
  },
});
type O = typeof orders['~spec'];
type _c3a = Assert<Equal<O['top']['http']['out'], HttpClient>>;                // still at the top of the world (D-74)
type _c3b = Assert<Equal<O['app']['orders']['out'], OrdersClient>>;
type _c3c = Assert<Equal<O['app']['audit']['out'], AuditClient>>;

// a later layer sees an override's own type, not the inherited one
interface TracedHttp extends HttpClient { readonly traceId: string }
const traced = root.group('traced', {
  fixtures({ layers, override }) {
    return layers(
      { http: override(({ http }) => Object.assign(http, { traceId: 't-1' }) as TracedHttp) },
      { traceOf: ({ http }) => http.traceId },
    );
  },
});
type _c1d = Assert<Equal<typeof traced['~spec']['app']['traceOf']['out'], string>>;

// a layer sees the whole chain before it: the third reads the second, which read the first
const chain = root.group('chain', {
  fixtures({ layers }) {
    return layers(
      { first: () => 1 },
      { second: ({ app }) => app.first + 1 },
      { third: ({ app }) => `${app.first}${app.second}` },
    );
  },
});
type _c1e = Assert<Equal<typeof chain['~spec']['app']['third']['out'], string>>;

// a layer's own entries do NOT see each other: inside one layer the limit of D-72 still holds
root.group('same-layer', {
  fixtures({ layers }) {
    return layers(
      {
        one: () => 1,
        // @ts-expect-error  Property 'one' does not exist: two fixtures in the SAME layer cannot read each other
        two: ({ app }) => app.one + 1,
      },
    );
  },
});

// ---- claim 2: a forward reference or a cycle is a compile error (a cycle cannot be written at all)
// @ts-expect-error  fixture early reads a fixture that its layer cannot see: handing a later layer's fixture on unchanged
root.group('forward', {
  fixtures({ layers }) {
    return layers(
      { early: ({ app }) => app.later },
      { later: () => 1 },
    );
  },
});
// @ts-expect-error  fixture me reads a fixture that its layer cannot see: a fixture cannot read itself
root.group('self', {
  fixtures({ layers }) {
    return layers(
      { me: ({ app }) => app.me },
    );
  },
});
// so a cycle (a reads b, b reads a) needs one of the two to be a forward reference
// @ts-expect-error  a reads b, which is a layer below it. (b reading a would be fine: that is the only direction.)
root.group('cycle', {
  fixtures({ layers }) {
    return layers(
      { a: ({ app }) => app.b },
      { b: ({ app }) => app.a },
    );
  },
});

// ---- claim 3: override(...) and fixture(..., { scope }) still type (D-71, D-73), in the first layer and a later one
const scoped = root.group('scoped', {
  fixtures({ layers, fixture, override }) {
    return layers(
      {
        perFeature: fixture(() => 1, { scope: 'feature' }),
        db: override(() => connect('mongodb://x'), { scope: 'worker' }),      // names the inherited worker scope
        clock: override(() => new Date()),                                    // keeps the inherited run scope
      },
      {
        perWorker: fixture(({ app }) => app.db, { scope: 'worker' }),         // fixture(f, { scope }) in a later layer
        plain: ({ app }) => app.perFeature + 1,                               // a plain factory: per scenario
      },
    );
  },
});
type Sc = typeof scoped['~spec']['app'];
type _c3d = Assert<Equal<Sc['perFeature']['scope'], 'feature'>>;
type _c3e = Assert<Equal<Sc['db']['scope'], 'worker'>>;
type _c3f = Assert<Equal<Sc['clock']['scope'], 'run'>>;
type _c3g = Assert<Equal<Sc['perWorker']['scope'], 'worker'>>;
type _c3h = Assert<Equal<Sc['plain']['scope'], 'scenario'>>;
type _c3i = Assert<Equal<Sc['perWorker']['out'], Db>>;
// the module-level helpers work in a later layer too
const moduleLevel = root.group('module-level', {
  fixtures({ layers }) {
    return layers(
      { base: fixtureTop(() => 'x', { scope: 'worker' }) },
      { later: fixtureTop(({ app }) => app.base.length, { scope: 'worker' }), http: overrideTop(({ http }) => http) },
    );
  },
});
type _c3j = Assert<Equal<typeof moduleLevel['~spec']['app']['later']['out'], number>>;
// overriding where nothing is inherited is still an error (narrowing an inherited scope, D-73, is not checked by the prototype yet)
root.group('override-nothing', {
  // @ts-expect-error  fixture notInherited marks override(...) but nothing is inherited under that name
  fixtures({ layers, override }) { return layers({ one: () => 1 }, { notInherited: override(() => 2) }); },
});
// overriding, in a later layer, a fixture an earlier layer of the same node declared is NOT allowed: it is not inherited
root.group('override-sibling', {
  // @ts-expect-error  fixture one marks override(...) but nothing is inherited under that name
  fixtures({ layers, override }) { return layers({ one: () => 1 }, { one: override(() => 2) }); },
});

// ---- claim 4 (D-69): a wider fixture cannot read a narrower one, across layers
root.group('scope-rule', {
  fixtures({ layers, fixture }) {
    return layers(
      { perScenario: () => 1, perFeature: fixture(() => 2, { scope: 'feature' }) },
      {
        // @ts-expect-error  a worker fixture reads a scenario fixture of the layer before (a message, not a number)
        bad: fixture(({ app }): number => app.perScenario, { scope: 'worker' }),
        // @ts-expect-error  a run fixture reads a feature fixture of the layer before
        bad2: fixture(({ app }): number => app.perFeature, { scope: 'run' }),
        ok: fixture(({ app }) => app.perFeature + 1, { scope: 'feature' }),   // same scope: fine
      },
    );
  },
});
// the rule also covers a fixture the node inherited, as before
root.group('scope-rule-inherited', {
  fixtures({ layers, fixture }) {
    return layers(
      { one: () => 1 },
      {
        // @ts-expect-error  http is a scenario-scoped package fixture: a worker fixture cannot call it
        bad: fixture(({ http }) => http.get('/'), { scope: 'worker' }),
      },
    );
  },
});
// NOT caught at the declaration, as before (Q-93, D-80): a narrower fixture handed on unchanged
root.group('pass-through', {
  fixtures({ layers, fixture }) {
    return layers(
      { perScenario: () => [1, 2, 3] },
      { tooWide: fixture(({ app }) => app.perScenario, { scope: 'run' }) },    // compiles: the run-time check at resolution catches it
    );
  },
});

// ---- claim 5: the world at a step sees every fixture with its type, no annotation in the step file
const ordersModule = orders.module('place', {
  fixtures({ layers }) {
    return layers(
      { clientCount: ({ app }) => app.orders !== undefined ? 1 : 0 },
    );
  },
});
const { Given, When, Then } = ordersModule;
type W = WorldOf<typeof ordersModule>;
type _w1 = Assert<Equal<W['app']['orders'], OrdersClient>>;                    // the group's second layer
type _w2 = Assert<Equal<W['app']['audit'], AuditClient>>;
type _w3 = Assert<Equal<W['app']['clientCount'], 1 | 0>>;                      // the module's own
type _w4 = Assert<Equal<W['http'], HttpClient>>;                               // overridden, still at the top
type _w5 = Assert<Equal<W['app']['db'], Db>>;                                  // inherited from the root
Given('a placed order', async ({ app }) => {
  const order = await app.orders.place({ sku: 'tea', quantity: 2 });
  type _o = Assert<Equal<typeof order, Order>>;
  const trail = await app.audit.entries(order.reference);
  type _t = Assert<Equal<typeof trail, string[]>>;
});
When('I look it up', async function () { await this.app.orders.find('R-1'); });
Then('it is on file', async ({ app }) => { await app.audit.entries('R-1'); });

// ---- a node that returns one plain object still works (the form of D-71), and so does a module under a layered group
const plain = root.group('plain', { fixtures() { return { only: () => 1 }; } });
type _plain = Assert<Equal<typeof plain['~spec']['app']['only']['out'], number>>;
const underLayers = shop.module('under-layers', { fixtures({ layers }) { return layers({ extra: ({ app }) => app.orders }); } });
type _under = Assert<Equal<typeof underLayers['~spec']['app']['extra']['out'], OrdersClient>>;
// redeclaring an inherited fixture without override is still an error, in any layer
root.group('redeclare', {
  // @ts-expect-error  fixture db is inherited: replace it with override(...), returning a value assignable to the inherited one
  fixtures({ layers }) { return layers({ first: () => 1 }, { db: () => 2 }); },
});

// the same name in two layers of one node is an error, not a silent merge
// @ts-expect-error  fixture one is declared in two layers of this node: pick another name
root.group('twice', { fixtures({ layers }) { return layers({ one: () => 1 }, { one: () => 2 }); } });
// at most four layers (the overloads of `layers`): a fifth is "No overload matches this call"; a longer chain is a child node
const four = root.group('four', { fixtures({ layers }) { return layers({ a: () => 1 }, { b: ({ app }) => app.a }, { c: ({ app }) => app.b }, { d: ({ app }) => app.c }); } });
type _four = Assert<Equal<typeof four['~spec']['app']['d']['out'], number>>;
root.group('five', {
  fixtures({ layers }) {
    // @ts-expect-error  No overload matches this call: five layers
    return layers({ a: () => 1 }, { b: ({ app }) => app.a }, { c: ({ app }) => app.b }, { d: ({ app }) => app.c }, { e: ({ app }) => app.d });
  },
});

// ---- why `layers(...)` and not a bare array: TypeScript types the elements of a returned array one by one against ONE
// contextual type, so element 2 cannot see what element 1 returned. The same shape as an argument list can (inference
// flows left to right through arguments, and through the elements of an array LITERAL passed as an argument).
declare function arrayReturn<A extends object, B extends object>(def: { fixtures(): readonly [{ [K in keyof A]: (w: {}) => A[K] }, { [K in keyof B]: (w: A) => B[K] }] }): [A, B];
arrayReturn({
  fixtures() {
    return [
      { a: () => 1 },
      // @ts-expect-error  Property 'a' does not exist on type 'object': element 2 is typed before element 1's type is known
      { b: (w) => w.a + 1 },
    ];
  },
});
declare function arrayArgument<A extends object, B extends object>(layers: readonly [{ [K in keyof A]: (w: {}) => A[K] }, { [K in keyof B]: (w: A) => B[K] }]): [A, B];
const viaArgument = arrayArgument([{ a: () => 1 }, { b: (w) => w.a + 1 }]);     // fine, but it is a call, so it is `layers(...)`
type _viaArg = Assert<Equal<typeof viaArgument[1]['b'], number>>;

// ---- the root takes layers too, with a schema-valued env, and a package author can use packageFixture in a later layer
const layeredRoot = defineSuite({
  env,
  fixtures({ layers, fixture, packageFixture }) {
    return layers(
      { rootDb: fixture(({ env }) => connect(env.DB_URL), { scope: 'worker' }) },
      { rootRepo: ({ app }) => new OrdersRepo(app.rootDb), pkgHttp: packageFixture(({ app }) => app.rootDb, { scope: 'scenario' }) },
    );
  },
});
type _root = Assert<Equal<typeof layeredRoot['~spec']['app']['rootRepo']['out'], OrdersRepo>>;
type _rootTop = Assert<Equal<typeof layeredRoot['~spec']['top']['pkgHttp']['scope'], 'scenario'>>;
