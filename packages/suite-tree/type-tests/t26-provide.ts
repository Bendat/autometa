// Claim 26 (D-177): class composition. `provide(Class)` declares a class as a fixture, its deps explicit, and the compiler checks
// the deps against the constructor's parameters. `named(node, name)` is the typed handle of a fixture or a world member.
import type { Assert, Equal } from './schema';
import { fixture, inject, injectable, named, provide, token, type Provided } from '@autometa/suite-tree';
import { type Clock, type Db, type HttpClient } from './support';
import { root, When } from './suite';

// ---- named tokens: typed by the node, checked against its fixtures and the world's members
const http = named(root, 'http');             // a package fixture, at the top of the world
const db = named(root, 'db');                 // an own fixture, under `app`
const env = named(root, 'env');
type _http = Assert<Equal<typeof http extends { readonly name: infer N } ? N : never, 'http'>>;
// @ts-expect-error  not a fixture of the node, and not a member of the world
named(root, 'nope');
// @ts-expect-error  the node is the first argument
named('http');

// the node as a type only: no value to import, so a file of tokens cannot be part of an import cycle
const httpByType = named<typeof root>()('http');
class ByType {
  static deps = [httpByType] as const;
  constructor(readonly http: HttpClient) {}
}
export const byType = provide(ByType);
// @ts-expect-error  not a fixture of the node
named<typeof root>()('nope');
// a handle with its type written, for a fixture the class's own node declares
const written = token<HttpClient>('loyaltyApi');
class ByHand {
  static deps = [written] as const;
  constructor(readonly http: HttpClient) {}
}
export const byHand2 = provide(ByHand);
class ByHandWrong {
  static deps = [written] as const;
  constructor(readonly db: Db) {}
}
// @ts-expect-error  the handle is an HttpClient, the constructor takes a Db
export const byHandWrong = provide(ByHandWrong);

// ---- Provided<typeof token>: the type a token (or a class) stands for, so a constructor reads `env: Env` and not a hand-written shape
export type Http = Provided<typeof http>;
export type Env = Provided<typeof env>;
type _httpType = Assert<Equal<Http, HttpClient>>;
type _envMode = Assert<Equal<Env['MODE'], 'local' | 'ci' | 'deployed'>>;
type _classType = Assert<Equal<Provided<typeof Menu>, Menu>>;

// ---- the deps must match the constructor, in order (a compile error says what was expected and what was listed)
class Menu {
  static deps = [http, db] as const;
  constructor(readonly http: HttpClient, readonly db: Db) {}
}
class MenuBackwards {
  static deps = [db, http] as const;
  constructor(readonly http: HttpClient, readonly db: Db) {}
}
// @ts-expect-error  the constructor takes http first: the deps are in the wrong order
export const wrongOrder = provide(MenuBackwards);

class OneShort {
  static deps = [http] as const;
  constructor(readonly http: HttpClient, readonly db: Db) {}
}
// @ts-expect-error  the constructor takes two, and one dep is listed
export const tooFew = provide(OneShort);
class OneTooMany {
  static deps = [http, db] as const;
  constructor(readonly http: HttpClient) {}
}
// @ts-expect-error  the constructor takes one, and two deps are listed
export const tooMany = provide(OneTooMany);
class WrongType {
  static deps = [env] as const;
  constructor(readonly http: HttpClient) {}
}
// @ts-expect-error  env is not an HttpClient
export const wrongType = provide(WrongType);

// ---- static create: called instead of new, typed against deps the same way, so the instance is built whole
class Session {
  static deps = [env, http] as const;
  static async create(env: Env, http: Http): Promise<Session> { return new Session(env.MODE + (await http.get('/')).status); }
  private constructor(readonly token: string) {}
}
export const session = provide(Session);
class SessionWrongOrder {
  static deps = [http, env] as const;
  static async create(env: Env, http: Http): Promise<SessionWrongOrder> { void env; void http; return new SessionWrongOrder(); }
  private constructor() {}
}
// @ts-expect-error  create takes env first: the deps are in the wrong order
export const sessionWrongOrder = provide(SessionWrongOrder);
class SessionTooFew {
  static deps = [env] as const;
  static create(env: Env, http: Http): SessionTooFew { void env; void http; return new SessionTooFew(); }
  private constructor() {}
}
// @ts-expect-error  create takes two, and one dep is listed
export const sessionTooFew = provide(SessionTooFew);
class SessionByOptions {
  static async create(http: Http): Promise<SessionByOptions> { void http; return new SessionByOptions(); }
  private constructor() {}
}
export const sessionByOptions = provide(SessionByOptions, { deps: [http] });
// @ts-expect-error  the options' deps are an Env where create takes an HttpClient
export const sessionByOptionsWrong = provide(SessionByOptions, { deps: [env] });
const sessions = root.group('sessions', {
  fixtures() { return { session: provide(Session) }; },
});
sessions.When('the session is read', ({ app }) => {
  type _session = Assert<Equal<typeof app.session, Session>>;
  const token: string = app.session.token;
  void token;
});

// ---- what a class stands for as a dep is its instance, and the fixture is typed by it
class Orders {
  static deps = [Menu, http] as const;
  constructor(readonly menu: Menu, readonly http: HttpClient) {}
  total(): number { return 1; }
}
export const orders = provide(Orders);
export const ok = provide(Menu);

const shop = root.group('shop', {
  fixtures({ layers }) {
    return layers({ menu: provide(Menu) }, { orders: provide(Orders) });
  },
});
shop.When('the order is totalled', ({ app }) => {
  type _orders = Assert<Equal<typeof app.orders, Orders>>;
  type _menu = Assert<Equal<typeof app.menu, Menu>>;
  const total: number = app.orders.total();
  void total;
});

// ---- `{ deps }` in the options is the same check
export const viaOptions = provide(Orders, { deps: [Menu, http] });
// @ts-expect-error  the deps in the options are in the wrong order
export const viaOptionsWrong = provide(Orders, { deps: [http, Menu] });

// ---- the scope: from the class (`static scope`) or the options, as a literal type
class Pool {
  static scope = 'worker' as const;
  readonly size = 1;
}
const pooled = provide(Pool);
type _pooledScope = Assert<Equal<typeof pooled extends { readonly scope: infer S } ? S : never, 'worker'>>;
const widened = provide(Menu, { scope: 'feature' });
type _widened = Assert<Equal<typeof widened extends { readonly scope: infer S } ? S : never, 'feature'>>;

// a class cannot live at run scope: its instance is not data (D-155)
class RunClass {
  static scope = 'run' as const;
}
// @ts-expect-error  a class at run scope is refused
provide(RunClass);
// @ts-expect-error  run is not a scope a class can take
provide(Pool, { scope: 'run' });

// ---- provide.factory: the hand-written factory, with deps typed from the list
const clock = named(root, 'clock');
export const loyalty = provide.factory((client, now) => ({ client, at: now.now() }), { deps: [http, clock] });
type _loyalty = Assert<Equal<typeof loyalty extends { readonly scope: infer S } ? S : never, 'scenario'>>;
// @ts-expect-error  the factory takes what the deps hand in: a Db is not an HttpClient
provide.factory((client: HttpClient) => client, { deps: [db] });
export const asRun = provide.factory(() => ({ port: 1 }), { scope: 'run' });
// @ts-expect-error  a run fixture holds data: a function is not
provide.factory(() => () => 1, { scope: 'run' });

// ---- a provider is a fixture like another: a clash with an inherited name is the node's own check
// @ts-expect-error  fixture db is inherited: replace it with override(...)
root.group('clash', { fixtures() { return { db: provide(Menu) }; } });

// ---- decorators: the same check where the deps are written
@injectable({ deps: [http, db] })
class Decorated {
  constructor(readonly http: HttpClient, readonly db: Db) {}
}
export const decorated = provide(Decorated);

// @ts-expect-error  the decorator's deps are in the wrong order for the constructor
@injectable({ deps: [db, http] })
class DecoratedBackwards {
  constructor(readonly http: HttpClient, readonly db: Db) {}
}
export const decoratedBackwards = provide(DecoratedBackwards);

@injectable()
class WithAccessor {
  @inject(http) accessor http!: HttpClient;
  // @ts-expect-error  the accessor is typed as a Db, and the dep is an HttpClient
  @inject(http) accessor wrong!: Db;
}
export const withAccessor = provide(WithAccessor);

// ---- plain construction is untouched: the class is a class
export const byHand: Orders = new Orders(new Menu({} as HttpClient, {} as Db), {} as HttpClient);
export const clockUnused: Clock | undefined = undefined;
void fixture;
When('unused', () => {});
