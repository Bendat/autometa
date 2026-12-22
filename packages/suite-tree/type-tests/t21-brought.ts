// Claim 21 (D-101 2.1 and 2.2): a package fixture brings assertions. `packageFixture(factory, { assertions: { from, matchers,
// facets } })` puts its matchers and facets on the chain of the node that declares it and every node below, as if each had
// declared them. A node with no such fixture has none of them. The matchers and the facet here are small stand-ins for a
// package's: a matcher that narrows, matchers that do not, and a facet that returns a chain.
import type { Assert, Equal } from './schema';
import { defineFacet, defineMatcher, defineSuite, packageFixture } from '@autometa/suite-tree';
import type { BringingFixtureDef, Chain, FacetContext, FacetNeedError, FactoryWorld, FixtureDef, MatcherDecl, Narrowing, NotRunScope, Spec } from '@autometa/suite-tree';

// ---- stand-ins for a package: replies with a code, a matcher that narrows by it, and a facet that finds the last reply
type Ok = { readonly code: 200; readonly data: { readonly id: string } };
type Missing = { readonly code: 404; readonly reason: string };
type Reply = Ok | Missing;
type ByCode<R, E> = number extends E ? R : R extends { readonly code: E } ? R : never;
interface CodeNarrowing extends Narrowing { readonly to: ByCode<this['subject'], this['args'][0]> }
const tillMatchers = {
  toHaveCode: defineMatcher<{ readonly code: number }, [expected: number], CodeNarrowing>({ check: (actual, expected) => ({ pass: actual.code === expected }) }),
  toHaveHeader: defineMatcher({ check: (actual: { readonly code: number }, name: string, expected?: string | RegExp) => ({ pass: name !== '' && expected !== undefined && actual.code > 0 }) }),
  toBeQuick: defineMatcher({ check: (actual: { readonly code: number }, limit?: number) => ({ pass: limit === undefined || actual.code < limit }) }),
};
const asDecl: MatcherDecl = tillMatchers;
void asDecl;
declare function lastReply(filter: { readonly path?: string }): Reply;
const tillFacet = defineFacet(({ ensure }) => ({
  last: (filter: { readonly path?: string }) => ensure(lastReply(filter)) as unknown as Chain<Reply, typeof tillMatchers>,
}));
declare class Till { with(options: { readonly shop: string }): Till }
function till<Sp extends Spec = Spec, S extends NotRunScope = 'scenario'>(
  options: (world: FactoryWorld<Sp, S>) => { readonly shop: string },
  settings?: { scope: S }
) {
  return packageFixture<Sp, S, Till, typeof tillMatchers, { readonly till: typeof tillFacet }>(
    (world) => { void options(world); return new Till(); },
    { ...(settings ?? {}), assertions: { from: '@acme/till', matchers: tillMatchers, facets: { till: tillFacet } } }
  );
}

// ---- a bringing fixture is a package fixture with one more phantom: nothing that reads a fixture changes
const bringing = till(() => ({ shop: 'a' }));
type _isFixtureDef = Assert<Equal<typeof bringing extends FixtureDef<Till, 'scenario', any, 'top'> ? true : false, true>>;
type _isBringing = Assert<Equal<typeof bringing extends BringingFixtureDef<Till, 'scenario', any, any> ? true : false, true>>;
// a package fixture that brings nothing is the plain one
const plainPackage = packageFixture(() => 'page');
type _plain = Assert<Equal<typeof plainPackage, FixtureDef<string, 'scenario', Spec, 'top'>>>;

// ---- a project
const toBeISODate = defineMatcher({ check: (actual: string) => ({ pass: !Number.isNaN(Date.parse(actual)) }) });
const toHaveBody = defineMatcher({ check: (actual: { data: unknown }) => ({ pass: actual.data !== null }) });
declare const reply: Reply;

const shop = defineSuite({
  fixtures({ fixture, layers }) {
    return layers(
      { till: till(() => ({ shop: 'x' })), clock: () => new Date(), db: fixture(() => 1, { scope: 'worker' }), leaflet: packageFixture(() => 'page') },
      { backOffice: till(() => ({ shop: 'y' })), orders: ({ till: client }) => ({ place: () => client }) }
    );
  },
  assertions: { matchers: { toBeISODate, toHaveBody } },
});
shop.Then('the matchers are on the chain, narrowing with the node\'s own', ({ ensure, till: client, backOffice, leaflet, app }) => {
  type _top = Assert<Equal<typeof client, Till>>;
  type _top2 = Assert<Equal<typeof backOffice, Till>>;
  type _leaflet = Assert<Equal<typeof leaflet, string>>;
  void app.orders.place();
  const ok = ensure(reply).toHaveCode(200).value;
  type _ok = Assert<Equal<typeof ok, Ok>>;
  const missing = ensure(reply).toHaveCode(404).value;
  type _missing = Assert<Equal<typeof missing, Missing>>;
  const negated = ensure(reply).not.toHaveCode(404).value;
  type _negated = Assert<Equal<typeof negated, Reply>>;
  ensure(reply).toHaveCode(200).toHaveBody().toHaveHeader('location', /orders/).toBeQuick(300);
  const soft = ensure.soft(reply).toHaveCode(200);
  // @ts-expect-error  a soft chain has no `.value`
  soft.value;
  soft.toHaveHeader('location');
  // @ts-expect-error  a number is not something the matcher can check
  ensure(42).toHaveCode(200);
  ensure('2026-12-11').toBeISODate();
});
shop.Then('the facet is on ensure, and not callable', ({ ensure }) => {
  ensure.till.last({ path: '/orders' }).toHaveCode(200).toHaveHeader('location');
  ensure.not.till.last({ path: '/orders' }).toHaveCode(404);
  // @ts-expect-error  `ensure.till` is a namespace, not a function
  ensure.till(reply);
});
const orders = shop.group('orders', { assertions: { matchers: { toBeFresh: defineMatcher({ check: (actual: Date) => ({ pass: actual.getTime() > 0 }) }) } } });
orders.Then('inherited below, beside a matcher of its own', ({ ensure, is }) => {
  ensure(reply).toHaveCode(200).toHaveBody();
  ensure(new Date()).toBeFresh();
  ensure.till.last({ path: '/orders' });
  ensure({ res: reply }).toMatchObject({ res: is.toHaveCode(200) });
});
orders.module('lines').Then('and below that', ({ ensure }) => { ensure(reply).toHaveCode(404).toHaveHeader('x'); });

// ---- a tree with no such fixture has none of it, with or without other package fixtures
const plain = defineSuite({ fixtures() { return { clock: () => new Date(), leaflet: packageFixture(() => 'page') }; }, assertions: { matchers: { toBeISODate } } });
plain.Then('no fixture, no matchers', ({ ensure }) => {
  // @ts-expect-error  the tree has no till
  ensure(reply).toHaveCode(200);
  // @ts-expect-error  and no till facet
  ensure.till;
});

// ---- a tree that declares the matchers itself has them, and the fixture below it adds the facet
const own = defineSuite({ fixtures() { return { client: () => ({ lastReply: reply }) }; }, assertions: { matchers: { ...tillMatchers, toBeISODate } } });
own.Then('opted in', ({ ensure }) => {
  const data = ensure(reply).toHaveCode(200).value.data;
  type _data = Assert<Equal<typeof data, Ok['data']>>;
  // @ts-expect-error  no fixture, no facet
  ensure.till;
});
const ownShop = own.group('shop', { fixtures() { return { till: till(({ env }) => ({ shop: String(env) })) }; } });
ownShop.Then('both', ({ ensure }) => { ensure(reply).toHaveCode(200).toHaveHeader('location'); ensure.till.last({ path: '/' }); });
// @ts-expect-error  a name the fixture brought is inherited below it: a node cannot declare it again
ownShop.group('again', { assertions: { matchers: { toHaveCode: toBeISODate } } });
// @ts-expect-error  a facet is inherited the same way
ownShop.group('again', { assertions: { facets: { till: tillFacet } } });

// ---- an override keeps what the fixture brought: it was brought to the node above
const admin = shop.group('admin', { fixtures({ override }) { return { till: override(({ till: client }) => client.with({ shop: 'z' })) }; } });
admin.Then('override', ({ ensure }) => { ensure(reply).toHaveCode(200); ensure.till.last({ path: '/' }); });

// ---- two on one node, and two chains, each bring one set
const twice = defineSuite({ fixtures() { return { first: till(() => ({ shop: '1' })), second: till(() => ({ shop: '2' })) }; } });
twice.Then('once', ({ ensure }) => { ensure(reply).toHaveCode(200); ensure.till.last({ path: '/' }); });

// ---- the kit's packageFixture brings too, and only a package fixture does
const kit = defineSuite({
  fixtures({ packageFixture: pf }) {
    return { till: pf(() => new Till(), { assertions: { from: '@acme/till', matchers: tillMatchers, facets: { http: tillFacet } } }) };
  },
});
kit.Then('from the kit', ({ ensure, till: client }) => {
  void client.with({ shop: 'k' });
  const data: string = ensure(reply).toHaveCode(200).value.data.id;
  void data;
  // a brought facet may take the name `http`, which a node cannot declare
  ensure.http.last({ path: '/' });
});
defineSuite({
  fixtures({ fixture }) {
    // @ts-expect-error  `assertions` is not an option of `fixture(...)`
    return { till: fixture(() => 1, { scope: 'worker', assertions: { from: 'x', matchers: tillMatchers } }) };
  },
});
shop.group('refused', {
  fixtures({ override }) {
    // @ts-expect-error  nor of `override(...)`
    return { db: override(() => 2, { scope: 'run', assertions: { from: 'x', matchers: tillMatchers } }) };
  },
});
// @ts-expect-error  `from` is required
packageFixture(() => 1, { assertions: { matchers: tillMatchers } });
// @ts-expect-error  a matcher is made with defineMatcher
packageFixture(() => 1, { assertions: { from: 'x', matchers: { toBeSomething: () => true } } });
// @ts-expect-error  a facet is made with defineFacet
packageFixture(() => 1, { assertions: { from: 'x', facets: { till: { last: () => 1 } } } });

// ---- options kept in a variable bring just the same: the overload that reads `assertions` comes first, so the bringing type
// is the one chosen, with or without a scope, and a plain options object is still the plain fixture
const scopedOptions = { scope: 'worker' as const, assertions: { from: '@acme/till', matchers: tillMatchers, facets: { till: tillFacet } } };
const unscopedOptions = { assertions: { from: '@acme/till', matchers: tillMatchers, facets: { till: tillFacet } } };
const plainOptions = { scope: 'worker' as const };
const viaVariable = packageFixture(() => new Till(), scopedOptions);
type _viaVariable = Assert<Equal<typeof viaVariable extends BringingFixtureDef<Till, 'worker', any, any> ? true : false, true>>;
const viaUnscoped = packageFixture(() => new Till(), unscopedOptions);
type _viaUnscoped = Assert<Equal<typeof viaUnscoped extends BringingFixtureDef<Till, 'scenario', any, any> ? true : false, true>>;
const viaPlain = packageFixture(() => new Till(), plainOptions);
type _viaPlain = Assert<Equal<typeof viaPlain extends BringingFixtureDef<Till, 'worker', any, any> ? true : false, false>>;
const scopedKit = defineSuite({ fixtures({ packageFixture: pf }) { return { scoped: pf(() => new Till(), scopedOptions) }; } });
scopedKit.Then('the kit, options in a variable with a scope', ({ ensure }) => {
  const ok = ensure(reply).toHaveCode(200).value;
  type _ok = Assert<Equal<typeof ok, Ok>>;
  ensure.till.last({ path: '/' }).toHaveCode(200);
});
const unscopedKit = defineSuite({ fixtures({ packageFixture: pf }) { return { unscoped: pf(() => 'u', unscopedOptions) }; } });
unscopedKit.Then('the kit, options in a variable without one', ({ ensure }) => { ensure(reply).toHaveCode(200); ensure.till.last({ path: '/' }); });
const moduleSuite = defineSuite({ fixtures() { return { till: packageFixture(() => new Till(), scopedOptions) }; } });
moduleSuite.Then('the module-level function too', ({ ensure }) => { ensure(reply).toHaveCode(200); ensure.till.last({ path: '/' }); });

// ---- a brought facet is checked as a declared one is: what it needs of the world has to be on the node that declares the fixture
// (claim 17, `FacetMethods`). `needing` reads `app.clock`; a package that brings it puts that on the node's contract.
declare class Clock { now(): Date }
const today = defineFacet(({ world }: FacetContext<{ app: { clock: Clock } }>) => ({ isToday: (): boolean => world.app.clock.now() instanceof Date }));
const freshFor = <Sp extends Spec = Spec>(world: (w: FactoryWorld<Sp, 'scenario'>) => Till) =>
  packageFixture<Sp, 'scenario', Till, {}, { readonly today: typeof today }>(world, { assertions: { from: '@acme/clocked', facets: { today } } });
// met: the node's own fixtures provide `app.clock`, as a method or in an earlier layer
defineSuite({
  fixtures({ fixture, packageFixture: pf }) {
    return { clock: fixture(() => new Clock()), clocked: pf(() => new Till(), { assertions: { from: '@acme/clocked', facets: { today } } }) };
  },
}).Then('the need is met by the node\'s own fixture', ({ ensure }) => {
  ensure.today.isToday();
  ensure.not.today.isToday();
});
defineSuite({
  fixtures: ({ fixture, layers }) => layers({ clock: fixture(() => new Clock()) }, { clocked: freshFor(() => new Till()) }),
}).Then('and in a layer', ({ ensure }) => { ensure.today.isToday(); });
// met: the node inherits `app.clock` from above
const clockRoot = defineSuite({ fixtures({ fixture }) { return { clock: fixture(() => new Clock()) }; } });
clockRoot.group('brings it below', { fixtures() { return { clocked: freshFor(() => new Till()) }; } }).Then('inherited need', ({ ensure }) => { ensure.today.isToday(); });
// not met: the node has no clock. The facet is an error that names it and the missing piece, the same text as a declared one
defineSuite({ fixtures() { return { clocked: freshFor(() => new Till()) }; } }).Then('lacks it', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.today, FacetNeedError<'facet today needs app.clock, which this node does not provide'>>>;
  // @ts-expect-error  facet today needs app.clock, which this node does not provide
  ensure.today.isToday();
  // @ts-expect-error  the same under `not`
  ensure.not.today.isToday();
});
// the kit's packageFixture is checked the same
defineSuite({
  fixtures({ packageFixture: pf }) { return { clocked: pf(() => new Till(), { assertions: { from: '@acme/clocked', facets: { today } } }) }; },
}).Then('the kit, lacking it', ({ ensure }) => {
  // @ts-expect-error  facet today needs app.clock, which this node does not provide
  ensure.today.isToday();
});
// the type has to be the one the facet needs
defineSuite({
  fixtures({ fixture }) { return { clock: fixture(() => 1), clocked: freshFor(() => new Till()) }; },
}).Then('wrong type', ({ ensure }) => {
  // @ts-expect-error  facet today needs app.clock, which this node does not provide
  ensure.today.isToday();
});
// the need is the declaring node's: a node below that has the clock does not make a facet brought above it work
const clockedAbove = defineSuite({ fixtures() { return { clocked: freshFor(() => new Till()) }; } });
clockedAbove.group('has-clock', { fixtures({ fixture }) { return { clock: fixture(() => new Clock()) }; } }).Then('below', ({ ensure }) => {
  // @ts-expect-error  facet today needs app.clock of the node the fixture is declared on, which has none
  ensure.today.isToday();
});
// a brought facet with no need is offered as before, and a node with a facet of its own keeps both checks
defineSuite({ fixtures() { return { clocked: freshFor(() => new Till()), till: till(() => ({ shop: 'a' })) }; }, assertions: { facets: { own: tillFacet } } })
  .Then('a mix', ({ ensure }) => {
    ensure.till.last({ path: '/' });
    ensure.own.last({ path: '/' });
    // @ts-expect-error  facet today needs app.clock, which this node does not provide
    ensure.today.isToday();
  });

// a facet may need the fixture that brings it: it is on the node that declares it, so that need is met
const needsTill = defineFacet(({ world }: FacetContext<{ till: Till }>) => ({ ready: (): boolean => world.till !== undefined }));
defineSuite({
  fixtures() {
    return { till: packageFixture(() => new Till(), { assertions: { from: '@acme/till', facets: { own: needsTill } } }) };
  },
}).Then('needs itself', ({ ensure }) => { ensure.own.ready(); });
