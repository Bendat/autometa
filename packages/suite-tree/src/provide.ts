// Class composition for fixtures (D-177): `provide(Class)` and `provideFrom(factory, { deps })` declare a fixture whose
// dependencies are written down, and `named(node, "http")` is the typed handle of a fixture or a world member by name.
// Nothing here creates anything: a provider is a fixture (`kind: "fixture"`) that carries what `readFixtures` needs to
// resolve its deps against the node's view, and a `build` that the engine calls with the values when the fixture is read.
// The scopes, the laziness, the awaiting and the teardown order are the fixture engine's own (fixture-scopes.ts).
import { invalid } from "./errors";
import { refuseUnknownKeys } from "./unknown-keys";
import type { AnyNode, FactoryWorld, Fx, FixtureDef, FxValues, NotRunScope, RunData, RunFactoryResult, Scope, Spec } from "./types";

/** A constructor the provider can call: any class. */
export type Class<T = unknown> = new (...args: any[]) => T;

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
export type Dep = Class | NamedToken;

/** What a dep stands for at the constructor: the instance of a class, or the type of the named value. */
export type ValueOf<D> = D extends NamedToken<string, infer T> ? T : D extends Class<infer I> ? I : never;
/** `deps` as the tuple of what they hand in. */
export type Values<D extends readonly Dep[]> = { -readonly [K in keyof D]: ValueOf<D[K]> };

/** The names of a node a token can name: its fixtures, and the members its factories' worlds have. */
type WorldMembers = "env" | "log" | "signal" | "cleanup" | "scenario" | "feature" | "state" | "attach";
type SpecOf<N> = N extends { readonly "~spec": infer S extends Spec } ? S : never;
export type NamesOf<N> = (keyof SpecOf<N>["app"] | keyof SpecOf<N>["top"] | WorldMembers) & string;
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
  /** The deps of `@inject` accessors: read while the constructor runs, through {@link injected}. */
  readonly injected: readonly Dep[];
}
const classConfigs = new WeakMap<object, ClassConfig>();
export const configureClass = (ctor: object, config: ClassConfig): void => void classConfigs.set(ctor, config);

/** What an `@inject` accessor reads while the constructor of its class runs: the values of the deps that `provide` resolved. */
let constructing: ReadonlyMap<Dep, unknown> | undefined;
export const injected = (dep: Dep): unknown => constructing?.get(dep);

function construct<T>(ctor: Class<T>, values: readonly unknown[], extras: ReadonlyMap<Dep, unknown>): T {
  const before = constructing;
  constructing = extras;
  try {
    return new ctor(...values);
  } finally {
    constructing = before;
  }
}

// ---- the types of `provide`

/** What a class says about itself, as statics: `static deps = [Till] as const`, `static scope = "worker" as const`. */
type DepsOf<C> = C extends { readonly deps: infer D extends readonly Dep[] } ? D : undefined;
type ScopeOf<C> = C extends { readonly scope: infer S extends Scope } ? S : "scenario";

/** The compile error of a deps list that does not fit the constructor: named by what is wrong, with both tuples in it. */
interface WiringError<Expected, Got> {
  readonly "the deps do not fit the constructor: its parameters, and what the deps hand in": readonly [Expected, Got];
}
interface RunClassError {
  readonly "a class at run scope is refused: its instance is not data. Use provideFrom(factory, { scope: 'run' }) for data": never;
}

/**
 * The deps against the constructor: a mismatch is a compile error. A class that has no `static deps` is not checked here: its deps
 * are in `@injectable({ deps })`, which checks them where they are written, or in `provide`'s options.
 */
export type Wired<C extends Class, D extends readonly Dep[] | undefined> = [D] extends [undefined]
  ? unknown
  : D extends readonly Dep[] ? ([Values<D>] extends [ConstructorParameters<C>] ? unknown : WiringError<ConstructorParameters<C>, Values<D>>) : unknown;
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
 * A class may have `init()`, which is awaited before anyone reads the instance, and `dispose()` or `[Symbol.asyncDispose]()`,
 * which runs when the scope ends, before the disposal of what the class was built from. A class cannot live at `run` scope:
 * a run fixture's value is data (D-155), and an instance is not.
 *
 * ```ts
 * fixtures() { return layers({ till: provide(Till) }, { orders: provide(Orders) }); }
 * ```
 */
export function provide<C extends Class>(
  ctor: C & Wired<C, DepsOf<C>> & NotRunClass<ScopeOf<C>>
): FixtureDef<InstanceType<C>, ScopeOf<C>, Spec>;
export function provide<C extends Class, const D extends readonly Dep[], S extends NotRunScope = ScopeOf<C> & NotRunScope>(
  ctor: C & Wired<C, D>,
  options: { readonly deps: D; readonly scope?: S }
): FixtureDef<InstanceType<C>, S, Spec>;
export function provide<C extends Class, S extends NotRunScope = ScopeOf<C> & NotRunScope>(
  ctor: C & Wired<C, DepsOf<C>>,
  options: { readonly scope: S }
): FixtureDef<InstanceType<C>, S, Spec>;
export function provide(ctor: unknown, options?: unknown): unknown {
  const call = "provide(Class, options)";
  if (typeof ctor !== "function") {
    throw invalid(`${call} needs a class as its first argument, and was given ${ctor === null ? "null" : typeof ctor}.`);
  }
  const given = optionsOf(call, options);
  const statics = ctor as { deps?: unknown; scope?: unknown };
  const decorated = classConfigs.get(ctor);
  // The options win, then what the decorator says, then the statics: the nearest to the call is the one the reader sees.
  const deps = depsOf(call, given.deps ?? decorated?.deps ?? statics.deps ?? []);
  const injectedDeps = decorated?.injected ?? [];
  const scope = scopeOf(call, given.scope ?? decorated?.scope ?? statics.scope);
  const label = nameOf(ctor);
  return provider(scope, {
    label,
    token: ctor,
    arity: deps.length,
    deps: Object.freeze([...deps, ...injectedDeps]),
    build: (values, world) => {
      const own = values.slice(0, deps.length);
      const extras = new Map<Dep, unknown>(injectedDeps.map((dep, at) => [dep, values[deps.length + at]]));
      const instance = construct(ctor as Class<Lifecycle>, own, extras);
      return lifecycle(instance, label, world);
    },
  });
}

/**
 * The hand-written factory, in the same graph as the classes: a function of its deps, sync or async, that returns the
 * value. For what is not a class (a client derived from another, a token, a plain object). The scope is `{ scope }`; a
 * `run` factory returns data.
 *
 * ```ts
 * loyaltyApi: provideFrom((http, env) => http.with({ baseUrl: env.LOYALTY_URL }), { deps: [http, env] })
 * ```
 */
export function provideFrom<T>(factory: () => T): FixtureDef<Awaited<T>, "scenario", Spec>;
export function provideFrom<const D extends readonly Dep[], T, S extends NotRunScope = "scenario">(
  factory: (...values: Values<D>) => T,
  options: { readonly deps?: D; readonly scope?: S }
): FixtureDef<Awaited<T>, S, Spec>;
export function provideFrom<const D extends readonly Dep[], T>(
  factory: (...values: Values<D>) => RunFactoryResult<T>,
  options: { readonly deps?: D; readonly scope: "run" }
): FixtureDef<RunData<Awaited<T>>, "run", Spec>;
export function provideFrom(factory: unknown, options?: unknown): unknown {
  const call = "provideFrom(factory, options)";
  if (typeof factory !== "function") {
    throw invalid(`${call} needs a function as its first argument: (...deps) => the value.`);
  }
  const given = optionsOf(call, options);
  const deps = depsOf(call, given.deps ?? []);
  const scope = scopeOf(call, given.scope);
  const label = nameOf(factory);
  return provider(scope, { label, token: undefined, arity: deps.length, deps, build: (values) => (factory as (...all: unknown[]) => unknown)(...values) });
}

// ---- what a provider is at run time

/** What a dep resolves to once the node's view is known: a fixture of the view, or a member of the world. */
export type Resolved = { readonly from: "app" | "top" | "world"; readonly name: string };

/** What `provide` and `provideFrom` put on the fixture value: `readFixtures` resolves `deps`, and calls `build` with the values. */
export interface Provider {
  /** The class or function's name, for messages and for the label of a disposal. */
  readonly label: string;
  /** The class, which is how another provider's dep finds this fixture. `undefined` for a factory. */
  readonly token: unknown;
  /** How many of `deps` the constructor is given (the rest are what `@inject` accessors read): what the arity check compares. */
  readonly arity: number;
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

/** True for a fixture value made by `provide` or `provideFrom`. */
export const providerOf = (value: unknown): Provider | undefined => {
  const candidate = (value as { provider?: unknown } | null)?.provider;
  return typeof candidate === "object" && candidate !== null && typeof (candidate as Provider).build === "function" ? (candidate as Provider) : undefined;
};

const OPTION_KEYS: readonly string[] = ["deps", "scope"];
const SCOPES: readonly string[] = ["run", "worker", "feature", "scenario"];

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
  if (typeof scope !== "string" || !SCOPES.includes(scope)) {
    throw invalid(`${call}: scope is one of ${SCOPES.join(", ")}, not ${JSON.stringify(scope)}.`);
  }
  return scope as Scope;
}

const nameOf = (value: unknown): string => {
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name !== "" ? name : "an anonymous class";
};

// ---- the lifecycle of an instance: init() awaited, disposal registered

interface Lifecycle {
  init?: () => unknown;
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
 * Registers the instance's disposal, then awaits its `init()`: the disposal is registered first, so what a failed `init()`
 * opened is closed with the scope. The disposal is a cleanup of the fixture, so it runs before the cleanups of what the
 * fixture was built from, which were registered earlier.
 */
function lifecycle(instance: Lifecycle, label: string, world: ProviderWorld): unknown {
  const dispose = disposerOf(instance);
  if (dispose !== undefined) {
    world.cleanup.add(`dispose ${label}`, dispose);
  }
  if (typeof instance.init !== "function") {
    return instance;
  }
  const started = instance.init();
  return isThenable(started) ? Promise.resolve(started).then(() => instance) : instance;
}

/** Type-level only: the `Fx` of a provider, for the specs that read it. */
export type ProvidedFx<C extends Class> = Fx<InstanceType<C>, ScopeOf<C>>;
