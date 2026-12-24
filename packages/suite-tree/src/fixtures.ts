// Fixtures, as a node declares them (E3, D-30, D-69, D-71, D-73, D-74, D-81): `fixture`, `packageFixture`, `override` and
// `layers`, and the reading of a node's `fixtures` slot into records. Nothing here builds a fixture: that is fixture-scopes.ts.
import { isReservedMatcherName, reservedMatcherNames } from "@autometa/assertions";

import { isFacet } from "./define";
import { fixtureName, fixtureNotVisible, invalid, overrideNarrows } from "./errors";
import { isNamedToken, providerOf, type Class, type Dep, type Provider } from "./provide";
import type { BroughtAssertions, FixtureRecord, FixtureView, LaterFixture, NarrowerRead } from "./registry";
import { refuseUnknownKeys } from "./unknown-keys";
import { wordsIn } from "./words";
import { ENSURE_OWN_MEMBERS } from "./world-assertions";
import type {
  AnyMatcherDef,
  BringingFixtureDef,
  Brings,
  FacetDecl,
  FacetDef,
  FactoryWorld,
  FixtureDef,
  Layered,
  MatcherDecl,
  NotRunScope,
  OverrideDef,
  RunData,
  RunFactoryResult,
  RuntimeScope,
  Scope,
  Spec,
} from "./types";

export const SCOPES: readonly Scope[] = ["run", "worker", "feature", "scenario"];
/** What the runtime takes: the public scopes and `vu`, which only a load's own tests declare until `autometa perf` ships. */
const RUNTIME_SCOPES: readonly RuntimeScope[] = [...SCOPES, "vu"];

/**
 * What something of each scope may read (D-69): its own scope and the wider ones, as `AtLeastAsWide` says in the types.
 * `vu` and `feature` cannot read each other: a virtual user's fixtures outlive a feature file, and a feature file's are
 * shared by every user (PF15).
 */
const READABLE: Readonly<Record<RuntimeScope, readonly RuntimeScope[]>> = {
  run: ["run"],
  worker: ["run", "worker"],
  vu: ["run", "worker", "vu"],
  feature: ["run", "worker", "feature"],
  scenario: ["run", "worker", "vu", "feature", "scenario"],
};

/** True when a fixture of scope `fixture` may be read by something of scope `reader`: the same scope or a wider one (D-69). */
export const wideEnough = (fixture: RuntimeScope, reader: RuntimeScope): boolean => READABLE[reader].includes(fixture);

/** Playwright's fixtures on the world (D-191): reserved on every host, so a suite can move to Playwright. */
const PLAYWRIGHT_MEMBERS: ReadonlySet<string> = new Set(["page", "context", "request", "browserName"]);

/** Names the world already uses (E1). Kept in step with `Reserved` in the types. */
const RESERVED = new Set([
  "env", "app", "state", "attach", "log", "skip", "signal", "cleanup", "ensure", "is", "table", "docString", "feature", "rule", "scenario", "step", "ready", "run", "unique",
  ...PLAYWRIGHT_MEMBERS,
]);

const reservedProblem = (name: string): string =>
  PLAYWRIGHT_MEMBERS.has(name)
    ? "is a built-in name of the world: page, context, request and browserName are Playwright's fixtures there, and are reserved on every host so a suite can move to Playwright. Pick another name."
    : "is a built-in name of the world: pick another name.";

/**
 * True for a name a handler can read as `app.name`: letters, digits, `_` and `$`, not starting with a digit. Characters
 * above ASCII count as letters, as they do when the text of a handler is scanned for the names it reads.
 */
export function isIdentifierName(name: string): boolean {
  const first = name.charAt(0);
  if (name.length === 0 || (first >= "0" && first <= "9")) {
    return false;
  }
  for (let at = 0; at < name.length; at += 1) {
    const character = name.charAt(at);
    const ok =
      (character >= "a" && character <= "z") ||
      (character >= "A" && character <= "Z") ||
      (character >= "0" && character <= "9") ||
      character === "_" ||
      character === "$" ||
      character > "\u007f";
    if (!ok) {
      return false;
    }
  }
  return true;
}

/** The most layers one node takes: the overloads of `layers` (D-81). */
export const MAX_LAYERS = 4;

const LAYERS = Symbol.for("@autometa/suite-tree/layers");

interface FixtureValue {
  readonly kind: "fixture";
  readonly scope: RuntimeScope;
  readonly space: "app" | "top";
  readonly factory: (world: never) => unknown;
  /** Only a package fixture with an `assertions` option has this. */
  readonly brings?: BroughtAssertions;
  /** Only `provide(Class)` and `provide.factory(fn)` make this (D-177): the deps are resolved against the node's view, where the record is made. */
  readonly provider?: Provider;
}
interface OverrideValue {
  readonly kind: "override";
  readonly scope: RuntimeScope | "inherit";
  readonly factory: (world: never) => unknown;
}
interface LayersValue {
  readonly [LAYERS]: true;
  readonly layers: readonly Record<string, unknown>[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The options of `fixture` and `override`: only a scope. `packageFixture` also takes `assertions` (D-101). */
const FIXTURE_OPTION_KEYS: readonly string[] = ["scope"];
const PACKAGE_FIXTURE_OPTION_KEYS: readonly string[] = ["scope", "assertions"];

/** The scope an options argument names, after refusing any key the call does not take (D-104); `known` is that call's list. */
function scopeOf(call: string, options: unknown, known: readonly string[]): RuntimeScope | undefined {
  if (options === undefined) {
    return undefined;
  }
  if (isRecord(options)) {
    refuseUnknownKeys(call, "option", options, known);
  }
  const scope = isRecord(options) ? options["scope"] : undefined;
  if (!RUNTIME_SCOPES.includes(scope as RuntimeScope)) {
    throw invalid(`${call}: the options are { scope }, and scope is one of ${SCOPES.join(", ")}${scope === undefined ? "" : `, not ${JSON.stringify(scope)}`}.`);
  }
  return scope as RuntimeScope;
}

/** Only a package fixture brings assertions (D-101): `fixture(...)` and `override(...)` refuse the option, in JavaScript, where TypeScript has already refused it. */
function refuseAssertions(call: string, options: unknown): void {
  if (isRecord(options) && "assertions" in options) {
    throw invalid(`${call}: only a package fixture brings assertions. Declare yours in the node's \`assertions\`: assertions: { matchers, facets }.`);
  }
}

/**
 * The `assertions` option of `packageFixture` (D-101): `{ from, matchers?, facets? }`. `from` names the package, `matchers` are
 * `defineMatcher` values and `facets` are `defineFacet` values, and none may take a name `ensure` keeps for itself.
 */
function broughtOf(call: string, value: unknown): BroughtAssertions {
  if (!isRecord(value)) {
    throw invalid(`${call}: assertions is { from, matchers?, facets? }: the package the fixture is from, and what it brings.`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "from" && key !== "matchers" && key !== "facets") {
      throw invalid(`${call}: unknown key "${key}" in assertions. The keys are from, matchers, facets.`);
    }
  }
  const from = value["from"];
  if (typeof from !== "string" || from.trim() === "") {
    throw invalid(`${call}: assertions needs \`from\`, the name of the package the fixture is from ("@autometa/http"). It is how a matcher brought twice is told apart from a clash.`);
  }
  const matchers = value["matchers"] ?? {};
  if (!isRecord(matchers)) {
    throw invalid(`${call}: assertions.matchers must be an object of defineMatcher(...) values.`);
  }
  for (const [name, matcher] of Object.entries(matchers)) {
    if (!isRecord(matcher) || matcher["kind"] !== "matcher") {
      throw invalid(`${call}: assertions.matchers.${name} is not a matcher: build it with defineMatcher(...).`);
    }
    if (isReservedMatcherName(name)) {
      throw invalid(`${call}: assertions.matchers: "${name}" is a member of every ensure(...) chain (${reservedMatcherNames().join(", ")}); a matcher cannot take it. Pick another name.`);
    }
  }
  const facets = value["facets"] ?? {};
  if (!isRecord(facets)) {
    throw invalid(`${call}: assertions.facets must be an object of defineFacet(...) values.`);
  }
  for (const [name, facet] of Object.entries(facets)) {
    if (!isFacet(facet)) {
      throw invalid(`${call}: assertions.facets.${name} is not a facet: build it with defineFacet((ctx) => ({ ...its methods })).`);
    }
    if (ENSURE_OWN_MEMBERS.includes(name)) {
      throw invalid(`${call}: assertions.facets: "${name}" is reserved by ensure (${ENSURE_OWN_MEMBERS.join(", ")}); a facet cannot take it. Pick another name.`);
    }
  }
  return Object.freeze({
    from,
    matchers: Object.freeze({ ...matchers }) as Readonly<Record<string, AnyMatcherDef>>,
    facets: Object.freeze({ ...facets }) as Readonly<Record<string, FacetDef>>,
  });
}

function factoryOf(call: string, factory: unknown): (world: never) => unknown {
  if (typeof factory !== "function") {
    throw invalid(`${call} needs a factory function as its first argument: (world) => the value.`);
  }
  return factory as (world: never) => unknown;
}

/**
 * A fixture with a scope: `run` (once per run), `worker` (once per worker), `vu` (once per virtual user of a load, and
 * once per worker on every other run), `feature` (once per feature file) or `scenario`, the default for a plain factory
 * (D-69). The factory receives the world of that scope, and returns the
 * value, or a promise of it. It is called on first read, and its value is shared by everything in the scope.
 *
 * ```ts
 * fixtures({ fixture }) {
 *   return { till: fixture(({ env }) => connectTill(env.TILL_URL), { scope: "worker" }) };
 * }
 * ```
 */
export function fixture<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "scenario">) => T
): FixtureDef<Awaited<T>, "scenario", Sp>;
// A run fixture's value is data (D-155): `RunData` checks the factory's type. Before the general scoped signature.
export function fixture<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "run">) => RunFactoryResult<T>,
  options: { scope: "run" }
): FixtureDef<RunData<Awaited<T>>, "run", Sp>;
export function fixture<Sp extends Spec, S extends NotRunScope = "scenario", T = unknown>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options?: { scope: S }
): FixtureDef<Awaited<T>, S, Sp>;
export function fixture(factory: unknown, options?: unknown): unknown {
  refuseAssertions("fixture(factory, options)", options);
  const value: FixtureValue = Object.freeze({
    kind: "fixture" as const,
    scope: scopeOf("fixture(factory, options)", options, FIXTURE_OPTION_KEYS) ?? "scenario",
    space: "app" as const,
    factory: factoryOf("fixture(factory, options)", factory),
  });
  return value;
}

/**
 * For package authors: a fixture that sits at the top of the world, beside `env` (`http`, `page`), not under `app` (D-74).
 * An `override` of one stays at the top.
 *
 * ```ts
 * export const till = () => packageFixture(({ env }) => new Till(env.TILL_URL), { scope: "worker" });
 * ```
 *
 * A package fixture can also bring assertions (D-101): the matchers and facets of the package, put on the chain of the node
 * that declares the fixture and of every node below it, as if each had declared them. `from` is the package's name.
 *
 * ```ts
 * export const till = () =>
 *   packageFixture(({ env }) => new Till(env.TILL_URL), {
 *     scope: "worker",
 *     assertions: { from: "@acme/till", matchers: tillMatchers, facets: { till: tillFacet } },
 *   });
 * ```
 */
export function packageFixture<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "scenario">) => T
): FixtureDef<Awaited<T>, "scenario", Sp, "top">;
// The signature that reads `assertions` comes before the plain scoped one: options held in a variable, with a scope and
// assertions, are also a `{ scope }`, and the first overload that fits would drop what the fixture brings from the type.
export function packageFixture<
  Sp extends Spec,
  T = unknown,
  const CM extends MatcherDecl = {},
  const CA extends FacetDecl = {},
>(
  factory: (world: FactoryWorld<Sp, "run">) => RunFactoryResult<T>,
  options: { scope: "run"; assertions: { from: string; matchers?: CM; facets?: CA } }
): BringingFixtureDef<RunData<Awaited<T>>, "run", Sp, Brings<CM, CA>>;
export function packageFixture<
  Sp extends Spec,
  S extends NotRunScope = "scenario",
  T = unknown,
  const CM extends MatcherDecl = {},
  const CA extends FacetDecl = {},
>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options: { scope?: S; assertions: { from: string; matchers?: CM; facets?: CA } }
): BringingFixtureDef<Awaited<T>, S, Sp, Brings<CM, CA>>;
export function packageFixture<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "run">) => RunFactoryResult<T>,
  options: { scope: "run" }
): FixtureDef<RunData<Awaited<T>>, "run", Sp, "top">;
export function packageFixture<Sp extends Spec, S extends NotRunScope = "scenario", T = unknown>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options?: { scope: S }
): FixtureDef<Awaited<T>, S, Sp, "top">;
export function packageFixture(factory: unknown, options?: unknown): unknown {
  const call = "packageFixture(factory, options)";
  if (isRecord(options)) {
    refuseUnknownKeys(call, "option", options, PACKAGE_FIXTURE_OPTION_KEYS);
  }
  const brings = isRecord(options) && "assertions" in options ? broughtOf(call, options["assertions"]) : undefined;
  // `{ assertions }` alone is a scenario fixture: the scope is read from the options only when it is there.
  const scopeOption = brings !== undefined && isRecord(options) && !("scope" in options) ? undefined : options;
  const value: FixtureValue = Object.freeze({
    kind: "fixture" as const,
    scope: scopeOf(call, scopeOption, PACKAGE_FIXTURE_OPTION_KEYS) ?? "scenario",
    space: "top" as const,
    factory: factoryOf(call, factory),
    ...(brings !== undefined ? { brings } : {}),
  });
  return value;
}

/**
 * Replaces an inherited fixture (D-30). The factory reads the inherited one under the same name. It keeps the inherited
 * scope, unless `{ scope }` names a wider one: an override may widen a scope, never narrow it (D-73).
 *
 * ```ts
 * fixtures({ override }) {
 *   return { http: override(({ http, env }) => http.with({ baseUrl: env.BACK_OFFICE_URL })) };
 * }
 * ```
 */
export function override<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "scenario">) => T
): OverrideDef<Awaited<T>, Sp, "inherit">;
export function override<Sp extends Spec, T = unknown>(
  factory: (world: FactoryWorld<Sp, "run">) => RunFactoryResult<T>,
  options: { scope: "run" }
): OverrideDef<RunData<Awaited<T>>, Sp, "run">;
export function override<Sp extends Spec, S extends NotRunScope, T = unknown>(
  factory: (world: FactoryWorld<Sp, S>) => T,
  options: { scope: S }
): OverrideDef<Awaited<T>, Sp, S>;
export function override(factory: unknown, options?: unknown): unknown {
  refuseAssertions("override(factory, options)", options);
  const value: OverrideValue = Object.freeze({
    kind: "override" as const,
    scope: scopeOf("override(factory, options)", options, FIXTURE_OPTION_KEYS) ?? "inherit",
    factory: factoryOf("override(factory, options)", factory),
  });
  return value;
}

/**
 * `layers({...}, {...})`: fixtures that read the fixtures declared in this node, in the layers above theirs (D-81). Up to
 * four layers. A node that reads nothing of its own returns one plain object instead.
 *
 * ```ts
 * fixtures({ layers, override }) {
 *   return layers(
 *     { http: override(({ http, env }) => http.with({ baseUrl: env.SHOP_URL })) },
 *     { orders: ({ http }) => new OrdersClient(http) },       // reads the overridden http
 *   );
 * }
 * ```
 */
export function layers<A extends object>(a: A): Layered<[A]>;
export function layers<A extends object, B extends object>(a: A, b: B): Layered<[A, B]>;
export function layers<A extends object, B extends object, C extends object>(a: A, b: B, c: C): Layered<[A, B, C]>;
export function layers<A extends object, B extends object, C extends object, D extends object>(a: A, b: B, c: C, d: D): Layered<[A, B, C, D]>;
export function layers(...all: unknown[]): unknown {
  if (all.length === 0 || all.length > MAX_LAYERS) {
    throw invalid(`layers(...) takes one to ${MAX_LAYERS} objects of fixtures, one per layer, not ${all.length}. A node that needs more has outgrown one node: move the rest to a module.`);
  }
  all.forEach((layer, index) => {
    if (!isRecord(layer)) {
      throw invalid(`layers(...): layer ${index + 1} must be an object of fixtures.`);
    }
  });
  const value: LayersValue = Object.freeze({ [LAYERS]: true as const, layers: Object.freeze(all.map((layer) => ({ ...(layer as Record<string, unknown>) }))) });
  return value;
}

const isLayers = (value: unknown): value is LayersValue => isRecord(value) && (value as Partial<LayersValue>)[LAYERS] === true;

/** What a node starts with when it has no parent: no fixtures. */
export const EMPTY_VIEW: FixtureView = Object.freeze({ app: new Map(), top: new Map() });

const lookup = (view: FixtureView, name: string): FixtureRecord | undefined => view.app.get(name) ?? view.top.get(name);

const extend = (view: FixtureView, records: readonly FixtureRecord[]): FixtureView => {
  const app = new Map(view.app);
  const top = new Map(view.top);
  for (const record of records) {
    (record.space === "app" ? app : top).set(record.name, record);
  }
  return Object.freeze({ app, top });
};

interface Entry {
  readonly name: string;
  readonly layer: number;
  readonly value: unknown;
}

/** One layer's entries, in the order written, as a node declares them. */
function entriesOf(layer: Record<string, unknown>, index: number): Entry[] {
  return Object.entries(layer).map(([name, value]) => ({ name, layer: index, value }));
}

function normalise(node: string, entry: Entry): FixtureValue | OverrideValue {
  const { name, value } = entry;
  if (typeof value === "function") {
    return { kind: "fixture", scope: "scenario", space: "app", factory: value as FixtureValue["factory"] };
  }
  if (isRecord(value) && (value["kind"] === "fixture" || value["kind"] === "override") && typeof value["factory"] === "function") {
    return value as unknown as FixtureValue | OverrideValue;
  }
  throw invalid(`fixtures on "${node}": "${name}" is not a fixture. Write a factory function, or build it with fixture(...), packageFixture(...) or override(...).`);
}

const OVERRIDE_OF_NOTHING = "is marked override(...), but nothing is inherited under that name. Declare it without override(...).";
const OVERRIDE_OF_OWN =
  "is marked override(...), but nothing is inherited under that name: an override replaces a fixture the node inherits, not one of its own layers.";

/** The names of `shadowed` that a factory's text mentions (a plan-time guess: text can name a variable, not a fixture). */
const mentioned = (factory: unknown, shadowed: ReadonlySet<string>): readonly string[] => {
  if (shadowed.size === 0) {
    return [];
  }
  const words = wordsIn(factory as (...args: never[]) => unknown);
  return [...shadowed].filter((name) => words.has(name));
};

/**
 * The fixtures of `view` that a function's text names at a scope narrower than `readerScope` (D-99): each is a read the run
 * refuses with AM2513 when the reader runs. The same test the run makes (`namedFixtures` and `check` in fixture-scopes.ts),
 * on the text, so it can over-name, as the run's own scan does.
 */
export const narrowerReads = (
  source: (...args: never[]) => unknown,
  view: FixtureView,
  readerScope: RuntimeScope,
  reader: string
): readonly NarrowerRead[] => {
  if (view.app.size === 0 && view.top.size === 0) {
    return Object.freeze([]);
  }
  const words = wordsIn(source);
  const found: NarrowerRead[] = [];
  for (const space of [view.app, view.top]) {
    for (const [name, record] of space) {
      if (words.has(name) && !wideEnough(record.scope, readerScope)) {
        found.push({ fixture: name, fixtureScope: record.scope, readerScope, reader });
      }
    }
  }
  return Object.freeze(found);
};


/** What a provider's dep is, in the view of the record that lists it: a fixture, or a member of the world. */
interface Wired {
  readonly from: "app" | "top" | "world";
  readonly name: string;
  readonly record: FixtureRecord | undefined;
}

/** The members of the world a dep can name besides the fixtures: the reserved names a factory's world carries at every scope or most. */
const WORLD_DEPS: ReadonlySet<string> = new Set([
  "env", "log", "signal", "cleanup", "state", "scenario", "feature", "attach", "skip", "ensure", "is", "run", "unique",
  ...PLAYWRIGHT_MEMBERS,
]);

/** The fixture of `view` a class stands for: the name some record was provided under, taken at its current record, so an override keeps the class found. */
function findToken(view: FixtureView, token: unknown): FixtureRecord | undefined {
  const found: FixtureRecord[] = [];
  for (const space of [view.app, view.top]) {
    for (const record of space.values()) {
      for (let at: FixtureRecord | undefined = record; at !== undefined; at = at.replaces) {
        if (at.token === token) {
          found.push(record);
          break;
        }
      }
    }
  }
  if (found.length > 1) {
    throw invalid(
      `${(token as { name?: string }).name ?? "A class"} is provided under more than one name here (${found.map((record) => `"${record.name}"`).join(", ")}), so a dep on the class does not say which. ` +
        "Provide it once, or depend on one of them by name: named(node, \"name\")."
    );
  }
  return found[0];
}

const describeDep = (dep: Dep): string => (isNamedToken(dep) ? `named("${dep.name}")` : (dep as Class).name || "an anonymous class");

/**
 * Resolves what a provider lists in `deps` against what its layer sees (D-177): each dep is a fixture of the view (a class is
 * found by the class it was provided from, a named token by its name) or a member of the world. A dep that nothing provides,
 * or that this node declares in the provider's own layer or a later one, is refused here, when the node is declared, with the
 * layer to put it in: it is the same rule as a factory's (D-81), found before any scenario runs.
 */
function wireProvider(
  node: string,
  name: string,
  provider: Provider,
  seen: FixtureView,
  later: ReadonlyMap<string, LaterFixture>,
  entries: readonly Entry[],
  layer: number
): readonly Wired[] {
  const reader = `${provider.label} (the fixture "${name}")`;
  return provider.deps.map((dep, index): Wired => {
    const nth = `dep ${index + 1}`;
    if (isNamedToken(dep)) {
      const record = lookup(seen, dep.name);
      if (record !== undefined) {
        return { from: record.space, name: dep.name, record };
      }
      const hidden = later.get(dep.name);
      if (hidden !== undefined) {
        throw fixtureNotVisible(reader, dep.name, `which this node declares in layer ${hidden.layer + 1}: a provider reads the fixtures its node inherits and those of the layers above its own. Put "${name}" in a later layer: layers({ ... }, { ${name}: ... }).`);
      }
      if (WORLD_DEPS.has(dep.name)) {
        return { from: "world", name: dep.name, record: undefined };
      }
      const known = [...seen.app.keys(), ...seen.top.keys()];
      throw fixtureNotVisible(reader, dep.name, `which is not a fixture "${node}" can see (${nth}). It sees ${known.length === 0 ? "none" : known.join(", ")}, and the world's own ${[...WORLD_DEPS].join(", ")}.`);
    }
    const record = findToken(seen, dep);
    if (record !== undefined) {
      return { from: record.space, name: record.name, record };
    }
    const label = describeDep(dep);
    const own = entries.find((entry) => entry.layer >= layer && providerOf(entry.value)?.token === dep);
    if (own !== undefined) {
      throw fixtureNotVisible(reader, label, `which this node provides as "${own.name}" in layer ${own.layer + 1}: a provider reads the fixtures its node inherits and those of the layers above its own. Put "${name}" in a later layer: layers({ ${own.name}: provide(${label}) }, { ${name}: ... }).`);
    }
    throw fixtureNotVisible(reader, label, `which no fixture of "${node}" provides (${nth}). Provide it with provide(${label}) in this node, in a layer above this one, or in a node above.`);
  });
}

/** The factory of a provider: the deps read from the world it is given (the engine made them ready first), then `build`. */
function providerFactory(provider: Provider, wired: readonly Wired[]): (world: any) => unknown {
  return (world) => {
    const values = wired.map(({ from, name }) => (from === "app" ? world.app[name] : world[name]));
    return provider.build(values, world);
  };
}

/** The fixtures a provider reads that are of a narrower scope than it is: the same warning a factory's text gives (D-99), from what is declared. */
const providerNarrower = (wired: readonly Wired[], scope: RuntimeScope, reader: string): readonly NarrowerRead[] =>
  Object.freeze(
    wired.flatMap(({ record }) =>
      record !== undefined && !wideEnough(record.scope, scope) ? [{ fixture: record.name, fixtureScope: record.scope, readerScope: scope, reader }] : []
    )
  );

/** What the constructor (or `static create`) of a class declares it takes, against what its deps hand in: a count, since the types are the compiler's. */
function refuseArity(node: string, name: string, provider: Provider): void {
  if (provider.entry !== "function" && provider.takes > provider.arity) {
    const takes = provider.takes;
    throw invalid(
      `fixtures on "${node}": "${name}" provides ${provider.label}, whose ${provider.entry} takes ${takes} parameter${takes === 1 ? "" : "s"}, but ${provider.arity} dep${provider.arity === 1 ? " is" : "s are"} listed. ` +
        `List what it takes, in order: static deps = [...] as const, or provide(${provider.label}, { deps: [...] }).`
    );
  }
}

/** What `fixtures(kit)` is given. */
const KIT = Object.freeze({ fixture, packageFixture, override, layers });

/**
 * Reads a node's `fixtures` slot: calls the method with the kit (it only builds closures, nothing is created), checks
 * every entry against what the node inherits, and returns the node's records and the view a step of the node reads.
 */
export function readFixtures(
  slot: unknown,
  parent: { readonly fixtures: FixtureView } | undefined,
  node: string
): { readonly records: readonly FixtureRecord[]; readonly view: FixtureView } {
  const inherited = parent?.fixtures ?? EMPTY_VIEW;
  if (slot === undefined) {
    return { records: [], view: inherited };
  }
  if (typeof slot !== "function") {
    throw invalid(
      `The fixtures slot of "${node}" is a method, not an object: fixtures({ fixture, override }) { return { ... }; }. ` +
        "The method form lets TypeScript type the factories."
    );
  }
  const declared = (slot as (kit: typeof KIT) => unknown).call(undefined, KIT);
  const groups: Record<string, unknown>[] = isLayers(declared) ? [...declared.layers] : [declared as Record<string, unknown>];
  if (!groups.every(isRecord)) {
    throw invalid(`The fixtures method of "${node}" must return an object of fixtures, or layers(...).`);
  }

  const entries = groups.flatMap((layer, index) => entriesOf(layer, index));
  const layerOf = new Map<string, number>();
  const spaceOf = new Map<string, "app" | "top">();
  for (const { name, layer, value } of entries) {
    if (!isIdentifierName(name)) {
      throw fixtureName(
        node,
        name,
        "is not a plain identifier. A step finds the fixtures it reads by the names in its text (app.name), so a name needs letters, digits, _ and $ and cannot start with a digit: write orderService, not 'order-service'."
      );
    }
    const first = layerOf.get(name);
    if (first !== undefined) {
      if (isRecord(value) && value["kind"] === "override" && lookup(inherited, name) === undefined) {
        throw fixtureName(node, name, OVERRIDE_OF_OWN);
      }
      throw fixtureName(node, name, `is declared in layers ${first + 1} and ${layer + 1} of this node: pick another name.`);
    }
    layerOf.set(name, layer);
    spaceOf.set(name, isRecord(value) && value["kind"] === "fixture" && value["space"] === "top" ? "top" : "app");
  }

  const records: FixtureRecord[] = [];
  let seen = inherited;
  for (let index = 0; index < groups.length; index += 1) {
    const layerRecords: FixtureRecord[] = [];
    const later = new Map<string, LaterFixture>();
    for (const [name, layer] of layerOf) {
      if (layer >= index && lookup(seen, name) === undefined) {
        later.set(name, { layer, space: spaceOf.get(name) ?? "app" });
      }
    }
    const inLayer = entries.filter((candidate) => candidate.layer === index);
    const overridden = inLayer.filter(({ value }) => isRecord(value) && value["kind"] === "override").map(({ name }) => name);
    for (const entry of inLayer) {
      const { name } = entry;
      const shadowed: ReadonlySet<string> = new Set(overridden.filter((other) => other !== name));
      if (RESERVED.has(name)) {
        throw fixtureName(node, name, reservedProblem(name));
      }
      const value = normalise(node, entry);
      const replaced = lookup(inherited, name);
      if (value.kind === "override") {
        if (replaced === undefined) {
          throw fixtureName(node, name, OVERRIDE_OF_NOTHING);
        }
        if (value.scope !== "inherit" && !wideEnough(value.scope, replaced.scope)) {
          throw overrideNarrows(node, name, replaced.scope, value.scope);
        }
        const scope = value.scope === "inherit" ? replaced.scope : value.scope;
        layerRecords.push(
          Object.freeze({
            name, space: replaced.space, scope, override: true,
            replaces: replaced, node, layer: index, factory: value.factory as (world: any) => unknown, view: seen, later, shadowed, readsShadowed: mentioned(value.factory, shadowed),
            readsNarrower: narrowerReads(value.factory as (...args: never[]) => unknown, seen, scope, name),
            // What the overridden fixture brought stays: it was brought to the node that declared it, which is above this one.
            brings: undefined,
          })
        );
        continue;
      }
      if (replaced !== undefined) {
        throw fixtureName(node, name, `is inherited from "${replaced.node}". Replace it with override(...), or pick another name.`);
      }
      const provider = value.provider;
      if (provider !== undefined) {
        refuseArity(node, name, provider);
        const wired = wireProvider(node, name, provider, seen, later, entries, index);
        layerRecords.push(
          Object.freeze({
            name, space: value.space, scope: value.scope, override: false, replaces: undefined,
            node, layer: index, factory: providerFactory(provider, wired), view: seen, later, shadowed, readsShadowed: [],
            readsNarrower: providerNarrower(wired, value.scope, name),
            brings: undefined,
            token: provider.token,
            reads: Object.freeze(wired.flatMap(({ record }) => (record === undefined ? [] : [record]))),
          })
        );
        continue;
      }
      layerRecords.push(
        Object.freeze({
          name, space: value.space, scope: value.scope, override: false, replaces: undefined,
          node, layer: index, factory: value.factory as (world: any) => unknown, view: seen, later, shadowed, readsShadowed: mentioned(value.factory, shadowed),
          readsNarrower: narrowerReads(value.factory as (...args: never[]) => unknown, seen, value.scope, name),
          brings: value.brings,
        })
      );
    }
    records.push(...layerRecords);
    seen = extend(seen, layerRecords);
  }
  return { records: Object.freeze(records), view: seen };
}

