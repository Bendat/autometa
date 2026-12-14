// Claim 25 (D-155): a run fixture's value is data. `fixture`, `override` and `packageFixture` with `scope: 'run'` check the
// factory's return type with `RunData<T>`: a function, a class with methods, a Map, a Set, a promise or a symbol inside the
// value is a compile error at the factory, and the value is read-only wherever it is read. A class with fields only looks
// like a plain object to the compiler: the run-time check (AM2535) catches it.
import type { Assert, Equal } from './schema';
import { fixture, override, packageFixture, type RunData } from '@autometa/suite-tree';
import { root } from './suite';

class Client { constructor(readonly base: string) {} get(path: string): string { return this.base + path; } }
class Address { constructor(readonly host: string, readonly port: number) {} }

// ---- plain data is accepted, and the type is kept (read-only)
const data = root.group('run-data', {
  fixtures() {
    return {
      services: fixture(() => ({ url: 'http://127.0.0.1:4010', token: 't', seeded: [{ id: 1, at: new Date() }], big: 1n, none: null, bytes: new Uint8Array(2) }), { scope: 'run' }),
      later: fixture(async () => ({ port: 4010 }), { scope: 'run' }),
      licence: fixture(() => 'licence', { scope: 'run' }),
      optional: fixture((): { id?: string; tags: string[] | undefined } => ({ tags: undefined }), { scope: 'run' }),
    };
  },
});
type D = typeof data['~spec']['app'];
type _services = Assert<Equal<Omit<D['services']['out'], 'bytes'>, {
  readonly url: string; readonly token: string; readonly seeded: readonly { readonly id: number; readonly at: Date }[];
  readonly big: bigint; readonly none: null;
}>>;
type _bytes = Assert<Equal<D['services']['out']['bytes'] extends Uint8Array ? true : false, true>>;
type _later = Assert<Equal<D['later']['out'], { readonly port: number }>>;
type _licence = Assert<Equal<D['licence']['out'], string>>;
type _optional = Assert<Equal<D['optional']['out'], { readonly id?: string; readonly tags: readonly string[] | undefined }>>;
type _scope = Assert<Equal<D['services']['scope'], 'run'>>;
data.When('the services are read', ({ app }) => {
  const id: number | undefined = app.services.seeded[0]?.id;
  const port: number = app.later.port;
  void id; void port;
  // @ts-expect-error  run data is read-only
  app.services.url = 'x';
  // @ts-expect-error  an array of run data is read-only
  app.services.seeded.push({ id: 2, at: new Date() });
});

// ---- what is not data is a compile error at the factory
root.group('run-refused', {
  fixtures() {
    return {
      // @ts-expect-error  a function member cannot be run data
      withFunction: fixture(() => ({ url: 'x', close: () => undefined }), { scope: 'run' }),
      // @ts-expect-error  a class instance with methods
      withClient: fixture(() => new Client('x'), { scope: 'run' }),
      // @ts-expect-error  a Map is not run data
      withMap: fixture(() => ({ byId: new Map<string, number>() }), { scope: 'run' }),
      // @ts-expect-error  a Set is not run data
      withSet: fixture(() => ({ ids: new Set<string>() }), { scope: 'run' }),
      // @ts-expect-error  a promise is not run data (the factory may be async; the value may not hold one)
      withPromise: fixture(() => ({ later: Promise.resolve(1) }), { scope: 'run' }),
      // @ts-expect-error  a symbol is not run data
      withSymbol: fixture(() => ({ tag: Symbol('x') }), { scope: 'run' }),
      // @ts-expect-error  a function nested in an array
      nested: fixture(() => ({ rows: [{ id: 1, open: () => 1 }] }), { scope: 'run' }),
      // @ts-expect-error  an async factory is checked by what it resolves to
      asynchronous: fixture(async () => new Client('x'), { scope: 'run' }),
    };
  },
});

// ---- the same check on override and packageFixture
const base = root.group('run-base', {
  fixtures() { return { cafe: fixture(() => ({ base: 'http://x' }), { scope: 'run' }) }; },
});
base.module('run-override', {
  fixtures() {
    return {
      cafe: override(() => ({ base: 'http://y', token: 't' }), { scope: 'run' }),
    };
  },
});
base.module('run-override-refused', {
  fixtures() {
    return {
      // @ts-expect-error  an override with scope 'run' is checked as well
      cafe: override(() => new Client('x'), { scope: 'run' }),
    };
  },
});
export const pkgData = () => packageFixture(() => ({ url: 'x' }), { scope: 'run' });
// @ts-expect-error  a package fixture with scope 'run' is checked as well
export const pkgClient = () => packageFixture(() => new Client('x'), { scope: 'run' });

// ---- every other scope may hold live objects
root.group('run-live', {
  fixtures() {
    return {
      perWorker: fixture(() => new Client('x'), { scope: 'worker' }),
      perFeature: fixture(() => new Client('x'), { scope: 'feature' }),
      perScenario: fixture(() => new Client('x')),
      plain: () => new Client('x'),
    };
  },
});

// ---- a class with fields only cannot be told from a plain object: it compiles, and AM2535 refuses it at run time
root.group('run-fields-only', { fixtures() { return { address: fixture(() => new Address('127.0.0.1', 4010), { scope: 'run' }) }; } });

// ---- the type itself
type _a = Assert<Equal<RunData<{ a: string }>, { readonly a: string }>>;
type _b = Assert<Equal<RunData<string | undefined>, string | undefined>>;
type _c = Assert<Equal<RunData<() => void>, ['a function cannot be run data']>>;
