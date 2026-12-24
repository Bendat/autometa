// Class composition for fixtures (D-177): `provide(Class)` and `provide.factory(fn, { deps })` declare a fixture whose
// dependencies are written down, and `named(node, "http")` is the typed handle of a fixture or a world member by name.
// Nothing here creates anything: a provider is a fixture (`kind: "fixture"`) that carries what `readFixtures` needs to
// resolve its deps against the node's view, and a `build` that the engine calls with the values when the fixture is read.
// The scopes, the laziness, the awaiting and the teardown order are the fixture engine's own (fixture-scopes.ts).
import { sharedState } from "@autometa/errors";
import { invalid } from "./errors";
import { refuseUnknownKeys } from "./unknown-keys";
import type { AnyNode, FactoryWorld, Fx, FixtureDef, FxValues, NotRunScope, RunData, RunFactoryResult, Scope, Spec, HostWorld } from "./types";

/** A constructor the provider can call: any class. */
export type Class<T = unknown> = new (...args: any[]) => T;

/**
 * A class that is made by a `static create(...deps)`, sync or async, instead of by `new`: the constructor may be private, so an
 * instance that needs an async step to exist (a sign-in, a connection) is built whole, and its fields are `readonly`.
 */
export interface Creatable {
  create(...args: any[]): unknown;
}
/** What `provide` takes: a class, or a class with `static create`. */
export type Buildable = Class | Creatable;
/** What the class is called with: the parameters of `create` when it has one, else of the constructor. */
type ParamsOf<C> = C extends { create: (...args: infer A) => unknown } ? A : C extends new (...args: infer A) => unknown ? A : never;
/** What the fixture holds: what `create` resolves to when it has one, else the instance. */
type InstanceOf<C> = C extends { create: (...args: any[]) => infer R } ? Awaited<R> : C extends new (...args: any[]) => infer I ? I : never;

declare const NAMED_VALUE: unique symbol;
/**
 * A fixture or a world member, by name, with the type of what it holds (`named(root, "http")`). It is what a class lists in
 * its `deps` for something that is not a class of its own: the HTTP client, `env`, `cleanup`.
 */
export interface NamedToken<K extends string = string, T = unknown> {
  readonly kind: "named";
  readonly name: K;
  /** The type of the value, a phantom. */
  readonly [NAMED_VALUE]?: T;
}

/** What a provider lists in `deps`: a class (its own token) or a named token. */
export type Dep = Buildable | NamedToken;

/**
 * What a token or a class stands for: the type of the value a token names, or the instance of a class. Use it to name the types a
 * constructor takes, from the tokens it lists: `export type Env = Provided<typeof env>`.
 */
export type Provided<D> = D extends NamedToken<string, infer T> ? T : D extends Class<infer I> ? I : D extends Creatable ? InstanceOf<D> : never;
/** `deps` as the tuple of what they hand in. */
export type Values<D extends readonly Dep[]> = { -readonly [K in keyof D]: Provided<D[K]> };

/** The names of a node a token can name: its fixtures, and the members its factories' worlds have. */
type WorldMembers = "env" | "log" | "signal" | "cleanup" | "scenario" | "feature" | "state" | "attach" | "run" | "unique";
type SpecOf<N> = N extends { readonly "~spec": infer S extends Spec } ? S : never;
export type NamesOf<N> = (keyof SpecOf<N>["app"] | keyof SpecOf<N>["top"] | WorldMembers | keyof HostWorld) & string;
export type NamedValue<N, K extends string> =
  K extends keyof SpecOf<N>["app"] ? FxValues<SpecOf<N>["app"], "scenario">[K]
  : K extends keyof FactoryWorld<SpecOf<N>, "scenario"> ? FactoryWorld<SpecOf<N>, "scenario">[K]
  : never;

const NAMED = Symbol.for("@autometa/suite-tree/named");

const handle = (name: unknown, call: string): NamedToken => {
  if (typeof name !== "string" || name === "") {
    throw invalid(`${call} needs the name of a fixture or of a world member, such as "http" or "env".`);
  }
  return Object.freeze({ kind: "named" as const, name, [NAMED]: true }) as unknown as NamedToken;
};

/**
 * The typed handle of a fixture of a node, or of a member of a factory's world (`env`, `log`, `signal`, `cleanup`, `scenario`,
 * `feature`, `state`, `attach`), by its name. The node is for the types: the name must be one of its fixtures or a world member,
 * and the handle carries the type of the value. Put the handles in one file per node, so a class can import what it needs.
 *
 * `named<typeof root>()("http")` takes the node as a type only: a file of tokens that imports the node with `import type` cannot be
 * part of an import cycle with the classes the node provides.
 *
 * ```ts
 * export const http = named<typeof root>()("http");          // NamedToken<"http", HttpClient>
 * export class Orders { static deps = [http] as const; constructor(private readonly http: HttpClient) {} }
 * ```
 */
export function named<N extends AnyNode, const K extends NamesOf<N>>(node: N, name: K): NamedToken<K, NamedValue<N, K>>;
export function named<N extends AnyNode>(): <const K extends NamesOf<N>>(name: K) => NamedToken<K, NamedValue<N, K>>;
export function named(...args: unknown[]): unknown {
  if (args.length === 0) {
    return (name: unknown) => handle(name, "named<Node>()(name)");
  }
  return handle(args[1], "named(node, name)");
}

/**
 * A handle whose type is written, not read from a node: `token<HttpClient>("loyaltyApi")`. For a fixture of the node that provides
 * the class that needs it, where reading the node's type would make the types refer to themselves.
 */
export function token<T, const K extends string = string>(name: K): NamedToken<K, T> {
  return handle(name, "token<T>(name)") as NamedToken<K, T>;
}

/** True for what `named(...)` returns. */
export const isNamedToken = (value: unknown): value is NamedToken =>
  typeof value === "object" && value !== null && (value as { [NAMED]?: unknown })[NAMED] === true;

// ---- what a decorator says about a class (decorators.ts), and what the constructor of a provider is given

/** What `@injectable({ deps, scope })` and `@inject(dep) accessor` record for a class, read by `provide`. */
export interface ClassConfig {
  readonly deps?: readonly Dep[];
  readonly scope?: Scope;
  /** The `@inject` accessors: `provide` resolves their deps with the others, and gives each accessor its value once the instance is made. */
  readonly injected: readonly Injection[];
}

/**
 * What the decorators and `provide` share, in whichever copy of this package each runs (D-114): a class decorated through the
 * ESM copy is provided by the CJS one. `pending` holds the `@inject` accessors of the class being defined, which its
 * `@injectable` takes; `slots` holds what each instance was given for them. Nothing is held in a closure or a module variable.
 */
interface ClassComposition {
  readonly configs: WeakMap<object, ClassConfig>;
  readonly slots: WeakMap<object, Map<symbol, unknown>>;
  pending: PendingAccessor[];
}
/** An `@inject` accessor whose class decorator has not run yet, for a compiler that gives no `context.metadata`. */
export interface PendingAccessor extends Injection {
  readonly name: string | symbol;
}
/** One `@inject` accessor: the dep it is given, and the key of its own storage (two accessors of one token do not share). */
export interface Injection {
  readonly dep: Dep;
  readonly key: symbol;
}
const composition = sharedState<ClassComposition>("@autometa/suite-tree/class-composition", 1, "@autometa/suite-tree");
export const classComposition = (): ClassComposition =>
  composition.getOrCreate(() => ({ configs: new WeakMap(), slots: new WeakMap(), pending: [] }));

export const configureClass = (ctor: object, config: ClassConfig): void => void classComposition().configs.set(ctor, config);

const own = (target: object, key: string): boolean => Object.prototype.hasOwnProperty.call(target, key);

/**
 * What a class says about itself, along its prototype chain, one class at a time: at each class, what its decorator says and what
 * its own `static deps` and `static scope` say, before its base is looked at. The nearest declaration of `deps` and of `scope` wins,
 * each on its own, and the `@inject` accessors of every class in the chain are given, the base's first. A class that says its deps
 * (or its scope) both in `@injectable` and as a static is refused: there is no nearer one to take. A subclass of a decorated class
 * is provided with what its base declared, whether or not it is decorated itself.
 */
export function configOf(ctor: object): ClassConfig {
  const { configs } = classComposition();
  let deps: unknown;
  let scope: unknown;
  const found = { deps: false, scope: false };
  const chain: ClassConfig[] = [];
  for (let at: unknown = ctor; typeof at === "function" && at !== Function.prototype; at = Object.getPrototypeOf(at)) {
    const decorated = configs.get(at);
    if (decorated !== undefined) {
      chain.push(decorated);
    }
    for (const key of ["deps", "scope"] as const) {
      const fromDecorator = decorated?.[key];
      const fromStatic = own(at, key) ? (at as unknown as Record<string, unknown>)[key] : undefined;
      if (fromDecorator !== undefined && fromStatic !== undefined) {
        throw invalid(
          `${nameOf(at)} says its ${key} twice: in @injectable and as static ${key}. A class says them once, in one place. ` +
            `Keep the decorator's, or \`static ${key}\`, and drop the other.`
        );
      }
      const nearer = fromDecorator ?? fromStatic;
      if (!found[key] && nearer !== undefined) {
        found[key] = true;
        if (key === "deps") {
          deps = nearer;
        } else {
          scope = nearer;
        }
      }
    }
  }
  const injected: Injection[] = [];
  for (const config of [...chain].reverse()) {
    for (const injection of config.injected) {
      if (!injected.includes(injection)) {
        injected.push(injection);
      }
    }
  }
  return {
    ...(deps === undefined ? {} : { deps: deps as readonly Dep[] }),
    ...(scope === undefined ? {} : { scope: scope as Scope }),
    injected,
  };
}

const slotsOf = (instance: object): Map<symbol, unknown> => {
  const { slots } = classComposition();
  let own = slots.get(instance);
  if (own === undefined) {
    own = new Map();
    slots.set(instance, own);
  }
  return own;
};
/** What an `@inject` accessor reads: the value its instance was given for `dep`, or what was assigned (a unit test's stand-in). */
export const injectedInto = (instance: object, key: symbol): unknown => classComposition().slots.get(instance)?.get(key);
export const assignInjected = (instance: object, key: symbol, value: unknown): void => void slotsOf(instance).set(key, value);

/**
 * Gives an instance the values of its `@inject` accessors, once it is made. It is done to the instance, not while the constructor
 * runs, so it does not matter that a `static create` builds the instance after an `await`, or that other instances are being
 * built at the same moment: no context is held between the two.
 */
function bind(instance: unknown, injections: readonly Injection[], values: readonly unknown[]): void {
  if (injections.length > 0 && typeof instance === "object" && instance !== null) {
    injections.forEach(({ key }, at) => assignInjected(instance, key, values[at]));
  }
}

// ---- the types of `provide`

/** What a class says about itself, as statics: `static deps = [Till] as const`, `static scope = "worker" as const`. */
type DepsOf<C> = C extends { readonly deps: infer D extends readonly Dep[] } ? D : undefined;
type ScopeOf<C> = C extends { readonly scope: infer S extends Scope } ? S : "scenario";

/** The compile error of a deps list that does not fit the constructor: named by what is wrong, with both tuples in it. */
interface WiringError<Expected, Got> {
  readonly "the deps do not fit the constructor (or static create): its parameters, and what the deps hand in": readonly [Expected, Got];
}
interface RunClassError {
  readonly "a class at run scope is refused: its instance is not data. Use provide.factory(fn, { scope: 'run' }) for data": never;
}

/**
 * The deps against the constructor: a mismatch is a compile error. A class that has no `static deps` is not checked here: its deps
 * are in `@injectable({ deps })`, which checks them where they are written, or in `provide`'s options.
 */
export type Wired<C extends Buildable, D extends readonly Dep[] | undefined> = [D] extends [undefined]
  ? unknown
  : D extends readonly Dep[] ? ([Values<D>] extends [ParamsOf<C>] ? unknown : WiringError<ParamsOf<C>, Values<D>>) : unknown;
type NotRunClass<S> = [S] extends ["run"] ? RunClassError : unknown;

export interface ProvideOptions<D extends readonly Dep[] = readonly Dep[], S extends Scope = Scope> {
  /** What to hand the constructor, in order. Wins over the class's `static deps`. */
  readonly deps?: D;
  /** Where the instance lives. Wins over the class's `static scope`; `scenario` when neither says. */
  readonly scope?: S;
}

/**
 * Declares a class as a fixture. Its dependencies are written down: `static deps = [Till, http] as const` on the class, or
 * `{ deps }` here; a class is its own token, and `named(node, "http")` stands for a fixture or world member by name. The
 * instance is built when something reads it, from the instances of its deps (which are built first, and awaited), and the
 * scope is the fixture engine's: `static scope = "worker" as const` or `{ scope }`, `scenario` by default.
 *
 * A class that needs an async step to exist has a `static create(...deps)`, called instead of `new` and awaited, so the instance
 * is built whole and its fields are `readonly`. A class may have `dispose()` or `[Symbol.asyncDispose]()`, which runs when the
 * scope ends, before the disposal of what the class was built from. A class cannot live at `run` scope: a run fixture's value is
 * data (D-155), and an instance is not.
 *
 * ```ts
 * fixtures() { return layers({ till: provide(Till) }, { orders: provide(Orders) }); }
 * ```
 */
function provideClass<C extends Buildable>(
  ctor: C & Wired<C, DepsOf<C>> & NotRunClass<ScopeOf<C>>
): FixtureDef<InstanceOf<C>, ScopeOf<C>, Spec>;
function provideClass<C extends Buildable, const D extends readonly Dep[], S extends NotRunScope = ScopeOf<C> & NotRunScope>(
  ctor: C & Wired<C, D>,
  options: { readonly deps: D; readonly scope?: S }
): FixtureDef<InstanceOf<C>, S, Spec>;
function provideClass<C extends Buildable, S extends NotRunScope = ScopeOf<C> & NotRunScope>(
  ctor: C & Wired<C, DepsOf<C>>,
  options: { readonly scope: S }
): FixtureDef<InstanceOf<C>, S, Spec>;
function provideClass(ctor: unknown, options?: unknown): unknown {
  const call = "provide(Class, options)";
  if (typeof ctor !== "function") {
    throw invalid(`${call} needs a class as its first argument, and was given ${ctor === null ? "null" : typeof ctor}.`);
  }
  const given = optionsOf(call, options);
  const statics = ctor as { create?: unknown };
  const decorated = configOf(ctor);
  // The options win, then what the class says, nearest class first (its decorator or its statics): the one nearest the call.
  const deps = depsOf(call, given.deps ?? decorated.deps ?? []);
  const injections = decorated.injected;
  const scope = scopeOf(call, given.scope ?? decorated.scope);
  const label = nameOf(ctor);
  const creator = typeof statics.create === "function" ? (statics.create as (...args: unknown[]) => unknown) : undefined;
  return provider(scope, {
    label,
    token: ctor,
    arity: deps.length,
    takes: creator?.length ?? ctor.length,
    entry: creator === undefined ? "constructor" : "static create",
    deps: Object.freeze([...deps, ...injections.map(({ dep }) => dep)]),
    build: (values, world) => {
      const own = values.slice(0, deps.length);
      const extras = values.slice(deps.length);
      const ready = (instance: unknown): unknown => {
        bind(instance, injections, extras);
        return lifecycle(instance as Lifecycle, label, world);
      };
      const made = creator === undefined ? new (ctor as Class<Lifecycle>)(...own) : creator.apply(ctor, own);
      return isThenable(made) ? Promise.resolve(made).then(ready) : ready(made);
    },
  });
}

/**
 * The hand-written factory, in the same graph as the classes: a function of its deps, sync or async, that returns the
 * value. For what is not a class (a client derived from another, a token, a plain object). The scope is `{ scope }`; a
 * `run` factory returns data.
 *
 * ```ts
 * loyaltyApi: provide.factory((http, env) => http.with({ baseUrl: env.LOYALTY_URL }), { deps: [http, env] })
 * ```
 */
function provideFactory<T>(factory: () => T): FixtureDef<Awaited<T>, "scenario", Spec>;
function provideFactory<const D extends readonly Dep[], T, S extends NotRunScope = "scenario">(
  factory: (...values: Values<D>) => T,
  options: { readonly deps?: D; readonly scope?: S }
): FixtureDef<Awaited<T>, S, Spec>;
function provideFactory<const D extends readonly Dep[], T>(
  factory: (...values: Values<D>) => RunFactoryResult<T>,
  options: { readonly deps?: D; readonly scope: "run" }
): FixtureDef<RunData<Awaited<T>>, "run", Spec>;
function provideFactory(factory: unknown, options?: unknown): unknown {
  const call = "provide.factory(fn, options)";
  if (typeof factory !== "function") {
    throw invalid(`${call} needs a function as its first argument: (...deps) => the value.`);
  }
  const given = optionsOf(call, options);
  const deps = depsOf(call, given.deps ?? []);
  const scope = scopeOf(call, given.scope);
  const label = nameOf(factory);
  return provider(scope, {
    label,
    token: undefined,
    arity: deps.length,
    takes: 0,
    entry: "function",
    deps,
    build: (values) => (factory as (...all: unknown[]) => unknown)(...values),
  });
}

/**
 * `provide(Class)` declares a class as a fixture, with its deps written down; `provide.factory(fn, { deps })` does the same for a
 * function. See {@link provideClass} and {@link provideFactory}.
 */
export const provide = Object.assign(provideClass, { factory: provideFactory });

// ---- what a provider is at run time

/** What a dep resolves to once the node's view is known: a fixture of the view, or a member of the world. */
export type Resolved = { readonly from: "app" | "top" | "world"; readonly name: string };

/** What `provide` and `provide.factory` put on the fixture value: `readFixtures` resolves `deps`, and calls `build` with the values. */
export interface Provider {
  /** The class or function's name, for messages and for the label of a disposal. */
  readonly label: string;
  /** The class, which is how another provider's dep finds this fixture. `undefined` for a factory. */
  readonly token: unknown;
  /** How many of `deps` the constructor or `create` is given (the rest are what `@inject` accessors read). */
  readonly arity: number;
  /** How many parameters the constructor or `create` declares, and which of them it is: what the arity check compares. */
  readonly takes: number;
  readonly entry: "constructor" | "static create" | "function";
  readonly deps: readonly Dep[];
  readonly build: (values: readonly unknown[], world: ProviderWorld) => unknown;
}

/** The part of a factory's world a provider uses. */
export interface ProviderWorld {
  readonly cleanup: { add(label: string, fn: () => unknown): void };
}

const provider = (scope: Scope, value: Provider): unknown =>
  Object.freeze({ kind: "fixture" as const, scope, space: "app" as const, provider: Object.freeze(value), factory: unresolved });

/** The factory of a provider is made when its deps are resolved, in `readFixtures`; this one only says so if it is called early. */
const unresolved = (): never => {
  throw invalid("A provider was read before its node resolved its deps: declare it in a node's fixtures.");
};

/** True for a fixture value made by `provide` or `provide.factory`. */
export const providerOf = (value: unknown): Provider | undefined => {
  const candidate = (value as { provider?: unknown } | null)?.provider;
  return typeof candidate === "object" && candidate !== null && typeof (candidate as Provider).build === "function" ? (candidate as Provider) : undefined;
};

const OPTION_KEYS: readonly string[] = ["deps", "scope"];
const SCOPES: readonly string[] = ["run", "worker", "feature", "scenario"];
/** What the runtime takes: the public scopes and `vu`, which only a load's own tests declare until `autometa perf` ships. */
const RUNTIME_SCOPES: readonly string[] = [...SCOPES, "vu"];

function optionsOf(call: string, options: unknown): { deps?: unknown; scope?: unknown } {
  if (options === undefined) {
    return {};
  }
  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw invalid(`${call}: the options are { deps, scope }.`);
  }
  refuseUnknownKeys(call, "option", options as Record<string, unknown>, OPTION_KEYS);
  return options as { deps?: unknown; scope?: unknown };
}

function depsOf(call: string, deps: unknown): readonly Dep[] {
  if (!Array.isArray(deps)) {
    throw invalid(`${call}: deps is a list of classes and named tokens, as in \`static deps = [Till, http] as const\`.`);
  }
  deps.forEach((dep, index) => {
    if (typeof dep !== "function" && !isNamedToken(dep)) {
      throw invalid(`${call}: dep ${index + 1} is neither a class nor a named token (named(node, "http")); it is ${dep === null ? "null" : typeof dep}. A dep that is undefined is usually a circular import.`);
    }
  });
  return Object.freeze([...deps]) as readonly Dep[];
}

function scopeOf(call: string, scope: unknown): Scope {
  if (scope === undefined) {
    return "scenario";
  }
  if (typeof scope !== "string" || !RUNTIME_SCOPES.includes(scope)) {
    throw invalid(`${call}: scope is one of ${SCOPES.join(", ")}, not ${JSON.stringify(scope)}.`);
  }
  return scope as Scope;
}

const nameOf = (value: unknown): string => {
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name !== "" ? name : "an anonymous class";
};

// ---- the lifecycle of an instance: disposal registered

interface Lifecycle {
  dispose?: () => unknown;
  [key: symbol]: unknown;
}

/** `Symbol.asyncDispose`, where the runtime has one (Node 20 and later); older lines have no such symbol and a class there uses `dispose()`. */
const ASYNC_DISPOSE: symbol | undefined = (Symbol as unknown as { asyncDispose?: symbol }).asyncDispose;
const SYNC_DISPOSE: symbol | undefined = (Symbol as unknown as { dispose?: symbol }).dispose;

const disposerOf = (instance: Lifecycle): (() => unknown) | undefined => {
  for (const key of [ASYNC_DISPOSE, SYNC_DISPOSE]) {
    const method = key === undefined ? undefined : instance[key];
    if (typeof method === "function") {
      return () => (method as () => unknown).call(instance);
    }
  }
  return typeof instance.dispose === "function" ? () => (instance.dispose as () => unknown)() : undefined;
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" && value !== null && typeof (value as { then?: unknown }).then === "function";

/**
 * Registers the instance's disposal. It is a cleanup of the fixture, so it runs before the cleanups of what the fixture was built
 * from, which were registered earlier. An instance that was never made (a `create` that threw) has nothing to dispose: what
 * `create` opened before it failed is its own to close.
 */
function lifecycle(instance: Lifecycle, label: string, world: ProviderWorld): unknown {
  const dispose = instance === null || instance === undefined ? undefined : disposerOf(instance);
  if (dispose !== undefined) {
    world.cleanup.add(`dispose ${label}`, dispose);
  }
  return instance;
}

/** Type-level only: the `Fx` of a provider, for the specs that read it. */
export type ProvidedFx<C extends Buildable> = Fx<InstanceOf<C>, ScopeOf<C>>;
