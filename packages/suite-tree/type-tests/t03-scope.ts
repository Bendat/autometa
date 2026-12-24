// Claim 3 (D-69): fixture scope. A plain factory is per-scenario; fixture(factory, { scope }) sets a wider one.
// A fixture may depend only on fixtures of the same or a wider scope. This file shows which of that the types prove.
import type { Assert, Equal } from './schema';
import { fixture, override } from '@autometa/suite-tree';
import { Clock, connect, e, type Db } from './support';
import { root } from './suite';

// ---- scope is recorded per fixture, in the node's spec
type S = typeof root['~spec']['app'];
type _clock = Assert<Equal<S['clock']['scope'], 'worker'>>;    // fixture(() => new Clock(), { scope: 'worker' })
type _db = Assert<Equal<S['db']['scope'], 'worker'>>;          // fixture(..., { scope: 'worker' })
const g = root.group('scopes', {
  fixtures() {
    return {
      perScenario: () => 1,                                    // a plain factory: scenario
      perFeature: fixture(() => 2, { scope: 'feature' }),
      perWorker: fixture(() => 3, { scope: 'worker' }),
      perRun: fixture(() => 4, { scope: 'run' }),
    };
  },
});
type G = typeof g['~spec']['app'];
type _s1 = Assert<Equal<G['perScenario']['scope'], 'scenario'>>;
type _s2 = Assert<Equal<G['perFeature']['scope'], 'feature'>>;
type _s3 = Assert<Equal<G['perWorker']['scope'], 'worker'>>;
type _s4 = Assert<Equal<G['perRun']['scope'], 'run'>>;
// the value type of an async factory is what it resolves to
const asyncNode = root.group('async', { fixtures() { return { later: fixture(async () => connect('x'), { scope: 'worker' }) }; } });
type _awaited = Assert<Equal<typeof asyncNode['~spec']['app']['later']['out'], Db>>;

// ---- a wider-scoped fixture can use fixtures of its own scope or wider
g.module('reads-wider', {
  fixtures() {
    return {
      // a worker fixture reading the worker-scoped clock and db: allowed
      shared: fixture(({ app }) => ({ now: app.clock.now(), db: app.db }), { scope: 'worker' }),
      // a scenario fixture may read anything
      anything: ({ app }) => [app.clock, app.db, app.perScenario, app.perFeature, app.perWorker, app.perRun],
    };
  },
});

// ---- a wider-scoped fixture cannot use a narrower one: the narrower fixture reads as a message, not a value
g.module('worker-reads-scenario', {
  fixtures() {
    return {
      // @ts-expect-error  worker fixture reading a scenario fixture (app.perScenario is a message, not a number)
      bad: fixture(({ app }): number => app.perScenario, { scope: 'worker' }),
    };
  },
});
g.module('run-reads-worker', {
  fixtures() {
    return {
      // @ts-expect-error  run fixture reading a worker fixture
      bad: fixture(({ app }): number => app.perWorker, { scope: 'run' }),
    };
  },
});
g.module('feature-reads-scenario', {
  fixtures() {
    return {
      // @ts-expect-error  feature fixture reading a scenario fixture
      bad: fixture(({ app }): number => app.perScenario, { scope: 'feature' }),
    };
  },
});
// the same holds for the top-level (package) fixtures
g.module('worker-reads-top-scenario', {
  fixtures() {
    return {
      // @ts-expect-error  http is a scenario-scoped package fixture: a worker fixture cannot call it
      bad: fixture(({ http }) => http.get('/'), { scope: 'worker' }),
    };
  },
});
// a narrower fixture's world has no per-scenario members at all
g.module('worker-has-no-state', {
  fixtures() {
    return {
      // @ts-expect-error  state exists only inside a scenario (E1): not on a worker fixture's world
      bad: fixture(({ state }) => state, { scope: 'worker' }),
    };
  },
});

// ---- hooks get the world of their scope (E1): BeforeAll has no state, no scenario fixtures
g.BeforeAll(({ app, env, log }) => { app.perWorker; app.perRun; env.MODE; log('x'); });
g.BeforeAll(({ app }) => {
  // @ts-expect-error  perScenario is a scenario fixture: not available in a worker hook
  const n: number = app.perScenario;
  void n;
});
// @ts-expect-error  state exists only in a scenario
g.BeforeAll(({ state }) => { void state; });
g.BeforeRun(({ app }) => {
  app.perRun;
  // @ts-expect-error  perWorker is not available once per run, in the main process
  const n: number = app.perWorker;
  void n;
});
g.BeforeFeature(({ app }) => { app.perFeature; app.perWorker; });
// a rule hook runs at feature scope: feature fixtures and wider (there is no rule scope), never scenario ones
g.BeforeRule(({ app }) => { app.perFeature; app.perWorker; app.perRun; });
g.AfterRule(({ app }) => { app.perFeature; });
g.BeforeRule(({ app }) => {
  // @ts-expect-error  perScenario is a scenario fixture: not available in a rule hook
  const n: number = app.perScenario;
  void n;
});
g.AfterRule(({ app }) => {
  // @ts-expect-error  nor in AfterRule
  const n: number = app.perScenario;
  void n;
});
// @ts-expect-error  state exists only in a scenario: a rule hook has none
g.BeforeRule(({ state }) => { void state; });
g.Before(({ app, state }) => { app.perScenario; void state; });

// ---- override keeps the inherited scope unless it names a wider one
const kept = g.module('kept', { fixtures() { return { perWorker: override(() => 30) }; } });
type _kept = Assert<Equal<typeof kept['~spec']['app']['perWorker']['scope'], 'worker'>>;
const widened = g.module('widened', { fixtures() { return { perWorker: override(() => 30, { scope: 'run' }) }; } });
type _wide = Assert<Equal<typeof widened['~spec']['app']['perWorker']['scope'], 'run'>>;

// ---- D-73: an override may widen a scope, never narrow it
// @ts-expect-error  fixture perWorker is worker-scoped: override(...) may widen the scope, never narrow it
g.module('narrowed-to-scenario', { fixtures() { return { perWorker: override(() => 30, { scope: 'scenario' }) }; } });
// @ts-expect-error  fixture perRun is run-scoped: override(...) may widen the scope, never narrow it
g.module('narrowed-to-worker', { fixtures({ override }) { return { perRun: override(() => 30, { scope: 'worker' }) }; } });
// the same scope, and a wider one, are fine
const sameScope = g.module('same-scope', { fixtures({ override }) { return { perWorker: override(() => 30, { scope: 'worker' }) }; } });
type _same = Assert<Equal<typeof sameScope['~spec']['app']['perWorker']['scope'], 'worker'>>;

// ---- `vu`, one virtual user of a load (PF15): wider than a scenario, narrower than the worker, and apart from a feature
const users = g.module('users', {
  fixtures({ fixture }) {
    return {
      session: fixture(async () => connect('session'), { scope: 'vu' }),
      // a vu fixture reads the run and worker fixtures, and has `unique`
      wide: fixture(({ app, unique }) => [app.perRun, app.perWorker, unique.id()] as const, { scope: 'vu' }),
    };
  },
});
type _vu = Assert<Equal<typeof users['~spec']['app']['session']['scope'], 'vu'>>;
type _vuOut = Assert<Equal<typeof users['~spec']['app']['session']['out'], Db>>;
users.module('vu-read-by-scenario', { fixtures() { return { reads: ({ app }) => app.session }; } });
users.module('vu-read-by-vu', { fixtures({ fixture }) { return { again: fixture(({ app }): Db => app.session, { scope: 'vu' }) }; } });
users.Before(({ app }) => { const db: Db = app.session; void db; });
users.module('worker-reads-vu', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  a worker fixture cannot read a vu one: a worker has many users
      bad: fixture(({ app }): Db => app.session, { scope: 'worker' }),
    };
  },
});
users.module('feature-reads-vu', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  a feature fixture cannot read a vu one: every user shares it
      bad: fixture(({ app }): Db => app.session, { scope: 'feature' }),
    };
  },
});
users.module('vu-reads-feature', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  a vu fixture cannot read a feature one: a user outlives the feature file
      bad: fixture(({ app }): number => app.perFeature, { scope: 'vu' }),
    };
  },
});
users.module('vu-reads-scenario', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  a vu fixture cannot read a scenario one
      bad: fixture(({ app }): number => app.perScenario, { scope: 'vu' }),
    };
  },
});
users.module('vu-has-no-state', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  state exists only inside a scenario: not on a vu fixture's world
      bad: fixture(({ state }) => state, { scope: 'vu' }),
    };
  },
});
users.BeforeAll(({ app }) => {
  // @ts-expect-error  session is a vu fixture: not available in a worker hook
  const db: Db = app.session;
  void db;
});
users.BeforeFeature(({ app }) => {
  // @ts-expect-error  nor in a feature hook
  const db: Db = app.session;
  void db;
});
// D-73: an override may widen to vu from a scenario, and from vu to the worker; never from worker or feature to vu
g.module('widened-to-vu', { fixtures({ override }) { return { perScenario: override(() => 10, { scope: 'vu' }) }; } });
users.module('widened-from-vu', { fixtures({ override }) { return { session: override(() => connect('x'), { scope: 'worker' }) }; } });
// @ts-expect-error  fixture perWorker is worker-scoped: override(...) may widen the scope, never narrow it
g.module('worker-narrowed-to-vu', { fixtures({ override }) { return { perWorker: override(() => 30, { scope: 'vu' }) }; } });
// @ts-expect-error  fixture perFeature is feature-scoped: vu is not wider
g.module('feature-moved-to-vu', { fixtures({ override }) { return { perFeature: override(() => 20, { scope: 'vu' }) }; } });
// @ts-expect-error  fixture session is vu-scoped: feature is not wider
users.module('vu-moved-to-feature', { fixtures({ override }) { return { session: override(() => connect('x'), { scope: 'feature' }) }; } });

// ---- not proven by the types: see suite-tree.md ("what is runtime-only")
// A fixture that depends on another fixture declared in the SAME node: the factory's world is the parent's, so the
// sibling is not on it. (The same limit applies to a node's own state, matchers and parameter types.)
root.group('same-node', {
  fixtures() {
    return {
      first: fixture(() => 1, { scope: 'worker' }),
      // @ts-expect-error  Property 'first' does not exist: a factory sees what is inherited, not its siblings in this node
      second: ({ app }) => app.first,
    };
  },
});
void Clock;

// ---- the kit: `fixtures({ fixture, override })` binds both helpers to the node, which a module-level call cannot be
// when the node's env is an inline function that takes `parent`. A node with such an env and a module-level fixture(...)
// fails: TypeScript types the call before it knows the env.
root.group('inline-env-module-level', {
  env: (parent) => ({ INLINE_URL: e.url().default('http://localhost:1'), MODE: parent.MODE }),
  fixtures() {
    return {
      // @ts-expect-error  Property 'clock' does not exist on type 'object': the world was typed before the env was known
      wide: fixture(({ app }) => app.clock.now(), { scope: 'feature' }),
    };
  },
});
const withKit = root.group('inline-env-kit', {
  env: (parent) => ({ INLINE_URL: e.url().default('http://localhost:1'), MODE: parent.MODE }),
  fixtures({ fixture, override }) {
    return {
      wide: fixture(({ app, env }) => [app.clock.now(), env.INLINE_URL] as const, { scope: 'feature' }),
      db: override(() => connect('x'), { scope: 'worker' }),
    };
  },
});
type _kit = Assert<Equal<typeof withKit['~spec']['app']['wide']['scope'], 'feature'>>;
type _kitDb = Assert<Equal<typeof withKit['~spec']['app']['db']['scope'], 'worker'>>;
// the kit's fixtures obey the same scope rule
withKit.module('kit-scope', {
  fixtures({ fixture }) {
    return {
      // @ts-expect-error  a run-scoped fixture cannot read a feature-scoped one: using it as a value fails
      tooWide: fixture(({ app }) => app.wide.length, { scope: 'run' }),
    };
  },
});

// NOT caught at the declaration: a narrower fixture handed on unchanged. `app.wide` reads as a message, and returning it
// uses nothing, so the new fixture simply holds the message. It fails where the value is next used as what it should be.
const passThrough = root.group('pass-through', {
  env: (parent) => ({ P_URL: e.url().default('http://localhost:1'), MODE: parent.MODE }),
  fixtures({ fixture }) {
    return { wide: fixture(() => [1, 2, 3], { scope: 'feature' }) };
  },
}).module('pass-through-child', {
  fixtures({ fixture }) {
    return { tooWide: fixture(({ app }) => app.wide, { scope: 'run' }) };       // compiles
  },
});
passThrough.When('uses it', ({ app }) => {
  // @ts-expect-error  the held message is not an array: the mistake shows here, not where it was made
  app.tooWide.length;
});
