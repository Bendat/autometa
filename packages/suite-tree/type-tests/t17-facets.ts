// Claim 17: facets (D-95 1.7, 6.10). `defineFacet` is the one way to declare one. `ensure.not.<facet>` has the same type as
// `ensure.<facet>` (true of both: a facet's chain says neither polarity, claim 22); `FacetContext<Need>` types the context's `world` by what the facet needs, and the node checks the need.
import type { Assert, Equal } from './schema';
import { defineFacet, defineSuite } from '@autometa/suite-tree';
import type { FacetContext, FacetNeedError } from '@autometa/suite-tree';
import { root } from './suite';
import { backOffice } from './groups/back-office/node';
import { Clock, type Db, type HttpClient } from './support';

// ---- `ensure.not.<facet>` is typed like `ensure.<facet>`, at the node that declares it and every node below
const status = defineFacet(({ ensure }) => ({
  hasStatus: (code: number): void => { ensure(code).toBe(200); },
}));
const ready = defineFacet(({ isNot }) => ({ isReady: (): boolean => !isNot }));
const withFacets = defineSuite({ assertions: { facets: { status, ready } } });
const below = withFacets.group('below', { assertions: { facets: {} } });
withFacets.When('the declaring node', ({ ensure }) => {
  type _positive = Assert<Equal<typeof ensure.status, { hasStatus: (code: number) => void }>>;
  type _negated = Assert<Equal<typeof ensure.not.status, typeof ensure.status>>;
  type _other = Assert<Equal<typeof ensure.not.ready, typeof ensure.ready>>;
  ensure.status.hasStatus(200);
  ensure.not.status.hasStatus(404);
  // @ts-expect-error  `nothing` is not a facet of this node
  ensure.not.nothing;
  // @ts-expect-error  the chain's `.not` is the chain's: the facet's methods are not on it
  ensure(1).not.hasStatus(1);
});
below.When('a node below', ({ ensure }) => {
  type _negated = Assert<Equal<typeof ensure.not.status, typeof ensure.status>>;
  ensure.not.ready.isReady();
});
// a node with no facets has an empty `not`
defineSuite().When('no facets', ({ ensure }) => {
  type _none = Assert<Equal<keyof typeof ensure.not, never>>;
  // @ts-expect-error  nothing is declared
  ensure.not.status;
});
// a facet is not declared above its node
root.When('the root', ({ ensure }) => {
  // @ts-expect-error  `status` is declared on `withFacets`, a root of its own
  ensure.not.status;
});

// ---- a plain object is not a facet
// @ts-expect-error  a facet is made with defineFacet(...)
defineSuite({ assertions: { facets: { plain: { hasStatus: (code: number) => code } } } });

// ---- the names of `ensure` are reserved
// @ts-expect-error  facet not is reserved by ensure: pick another name
defineSuite({ assertions: { facets: { not: status } } });
// @ts-expect-error  facet soft is reserved by ensure: pick another name
defineSuite({ assertions: { facets: { soft: status } } });
// @ts-expect-error  facet all is reserved by ensure: pick another name
defineSuite({ assertions: { facets: { all: status } } });
// @ts-expect-error  facet eventually is reserved by ensure: pick another name
defineSuite({ assertions: { facets: { eventually: status } } });

// @ts-expect-error  facet http is reserved by ensure: pick another name
defineSuite({ assertions: { facets: { http: status } } });

// ---- an inherited name is taken
// @ts-expect-error  facet status is inherited: pick another name
withFacets.group('again', { assertions: { facets: { status } } });

// ---- `world` is typed by the annotation, and is `{}` with none
const bare = defineFacet(({ world }) => {
  type _empty = Assert<Equal<typeof world, {}>>;
  return {};
});
const needing = defineFacet(({ ensure, isNot, world }: FacetContext<{ app: { clock: Clock } }>) => {
  type _world = Assert<Equal<typeof world, { app: { clock: Clock } }>>;
  type _isNot = Assert<Equal<typeof isNot, boolean>>;
  return { isToday: (): void => { ensure(world.app.clock.now().getTime()).toBeGreaterThan(0); } };
});
const annotated = defineFacet(({ world }: FacetContext<{ app: { lifecycle: string[] } }>) => ({
  has: (stage: string): boolean => world.app.lifecycle.includes(stage),
  // @ts-expect-error  the annotation did not ask for `http`
  broken: () => world.http,
}));
void [bare, needing, annotated];

// ---- the node checks the need: the example root has `app.clock`, `http` and `app.db`
root.group('has-it', { assertions: { facets: { today: needing } } }).When('uses it', ({ ensure }) => {
  ensure.today.isToday();
  ensure.not.today.isToday();
});
backOffice.module('and-below', { assertions: { facets: { todayToo: needing } } }).When('uses it', ({ ensure }) => ensure.todayToo.isToday());
// a need can be several things, and a top-level one too
const both = defineFacet(({ world }: FacetContext<{ http: HttpClient; app: { db: Db } }>) => ({ ok: () => world.http !== undefined && world.app.db !== undefined }));
root.group('has-both', { assertions: { facets: { both } } }).When('uses it', ({ ensure }) => ensure.both.ok());
// the node's own fixtures count, written as a method or as a function
defineSuite({
  assertions: { facets: { today: needing } },
  fixtures({ fixture }) { return { clock: fixture(() => new Clock()) }; },
}).When('own fixtures', ({ ensure }) => ensure.today.isToday());
defineSuite({
  assertions: { facets: { today: needing } },
  fixtures: ({ fixture }) => ({ clock: fixture(() => new Clock()) }),
}).When('own fixtures', ({ ensure }) => ensure.today.isToday());

// ---- a need the node does not provide is a compile error that names the facet, where the facet is used
defineSuite({ assertions: { facets: { today: needing } } }).When('lacks it', ({ ensure }) => {
  type _error = Assert<Equal<typeof ensure.today, FacetNeedError<'facet today needs app.clock, which this node does not provide'>>>;
  // @ts-expect-error  facet today needs app.clock, which this node does not provide
  ensure.today.isToday();
  // @ts-expect-error  the same under `not`
  ensure.not.today.isToday();
});
root.group('lacks-lifecycle', { assertions: { facets: { lifecycle: annotated } } }).When('lacks it', ({ ensure }) => {
  // @ts-expect-error  facet lifecycle needs app.lifecycle, which this node does not provide
  ensure.lifecycle.has('start');
});
// the type the node provides has to be the type the facet needs: `clock` here is a number
defineSuite({
  assertions: { facets: { today: needing } },
  fixtures({ fixture }) { return { clock: fixture(() => 1) }; },
}).When('wrong type', ({ ensure }) => {
  // @ts-expect-error  facet today needs app.clock, which this node does not provide
  ensure.today.isToday();
});
// a node that does not provide it does not stop a node below that does: the facet is checked where it is declared
const declaredBare = defineSuite({ assertions: { facets: { today: needing } } });
declaredBare.group('provides-it', { fixtures({ fixture }) { return { clock: fixture(() => new Clock()) }; } }).When('below', ({ ensure }) => {
  // @ts-expect-error  facet today needs app.clock of the node it is declared on, which has none
  ensure.today.isToday();
});

// ---- declared on the root, needing what the root provides: the need form has no circular initializer (TS7022)
const lifecycle = defineFacet(({ ensure, world }: FacetContext<{ app: { lifecycle: string[] } }>) => ({
  reached: (stage: string): void => { ensure(world.app.lifecycle).toContain(stage); },
}));
export const lifecycleRoot = defineSuite({
  assertions: { facets: { lifecycle } },
  fixtures({ fixture }) { return { lifecycle: fixture(() => [] as string[]) }; },
});
lifecycleRoot.When('the facet is on the root, and typed', ({ ensure }) => {
  ensure.lifecycle.reached('start');
  ensure.not.lifecycle.reached('stop');
});
