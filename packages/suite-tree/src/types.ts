// The types of the suite tree. Nothing here exists at run time: every export is a type.
//
// Layout of this file:
//   1. helpers and scopes
//   2. env (the sketch of env-module-aware.md section 4, with the same rules)
//   3. state slots, fixtures, parameter types, table and doc-string types, assertion matchers
//   4. the spec: what a node is, as one flat record of types, and how a child extends its parent's
//   5. the world at a step, a hook and a fixture factory
//   6. step functions, hooks, step packs
//   7. the node and the registration functions
//   8. what the collector reads from a node (decl), for the project model
import type {
  EnsureChain,
  EnsureEachOptions,
  EnsureEitherChain,
  ElementOf,
  EnsureNegatedChain,
  EnsureOptions,
  EnsureStatics,
  Matcher,
  SoftChain,
  SoftNegatedChain,
  SoftStatics,
  is as baseIs,
} from '@autometa/assertions';
import type { DurationString } from '@autometa/scopes';
import type { MatcherVerdict } from './define';

/**
 * A timeout as text: `'500ms'`, `'30s'`, `'2m'` or `'1h'`. The grammar of config's `test.timeout` and of
 * `ensure.eventually`'s `timeout`.
 */
export type { DurationString };

// ============================================================== 1. helpers and scopes
/** Type equality, for the checks that compare a state slot's type with the inherited one. */
export type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
export type Flat<T> = { [K in keyof T]: T[K] } & {};

/**
 * D-69: a plain factory is per-scenario; `fixture(f, { scope })` sets a wider one. `vu` is one virtual user of a load
 * (PF15), and the worker on every other run. A user outlives a feature file, and a feature file is shared by every user,
 * so neither `vu` nor `feature` is wider than the other.
 */
export type Scope = 'run' | 'worker' | 'vu' | 'feature' | 'scenario';
/** The scopes a fixture of scope S may depend on: the same or a wider one. */
export type AtLeastAsWide = {
  run: 'run';
  worker: 'run' | 'worker';
  vu: 'run' | 'worker' | 'vu';
  feature: 'run' | 'worker' | 'feature';
  scenario: Scope;
};

/** A message in type position: assigning something to it fails with the text in the error. */
export type Msg<Text extends string> = Text;

// ============================================================== 2. env
// The types of a variable, a refinement and a schema live in `@autometa/env`, with the builders that make them (D-31, D-78).
import type {
  AnyDocStringSpec,
  AnyTableSpec,
  ConvertedDocString,
  ConvertedTable,
  DocString,
  DocStringOf,
  DocStringSpec,
  NoValue,
  SimpleStepType,
  TableOf,
  TableSpec,
  TypedTable,
} from "@autometa/gherkin";
export type { DataTable } from "@autometa/gherkin";
import type { EnvDef, EnvSchema, EnvShape, InferEnv, MergeEnv } from "@autometa/env";
export type {
  EnvConflict, EnvDef, EnvLike, EnvOf, EnvSchema, EnvShape, EnvValue, EnvVar, InferEnv, MergeEnv, NoEnvConflicts, ParentHandle, Refined,
} from "@autometa/env";

// ============================================================== 3. slots of a declaration
// ---- state (E2, D-24)
export interface Slot<T> { readonly kind: 'slot'; readonly '~slot': T }
export interface ResponseSlot<T> { readonly kind: 'response'; readonly phrase: string; readonly '~slot': T }
export type SlotLike = Slot<any> | ResponseSlot<any>;
export type StateDecl = Record<string, SlotLike>;
export type StateOut<D> = { [K in keyof D]: D[K] extends SlotLike ? D[K]['~slot'] : never };
export type StateConflict<K extends string> = `state slot ${K} is inherited with another type: use the same type, or pick another name`;
export type NoStateConflicts<P, C> = {
  [K in keyof C]: K extends 'has' ? Msg<'state slot name "has" is reserved: state.has(...) uses it'>
    : K extends keyof P ? (Equal<C[K] extends SlotLike ? C[K]['~slot'] : never, P[K]> extends true ? C[K] : StateConflict<K & string>)
    : C[K];
};

// ---- parameter, table and doc-string types: named conversions registered on a node (D-27, D-41)
/** What a node registers by name: a parameter type, a table type or a doc-string type. */
export interface Named<N extends string = string> { readonly name: N }
/** `defineParameterType(...)`. `~out` is a phantom that carries the type a step receives. */
export interface ParameterType<N extends string = string, Out = unknown> extends Named<N> {
  readonly kind: 'parameterType';
  readonly regexp: readonly RegExp[];
  readonly transformer: (this: unknown, ...groups: string[]) => unknown;
  readonly resolve?: (this: unknown, value: any, world: any) => unknown;
  readonly '~out': Out;
}
/** What `defineTableType(...)` of `@autometa/gherkin` returns, as far as a node needs to know (D-41). */
export interface TableTypeLike<N extends string = string> extends Named<N> { readonly kind: 'tableType' }
/** What `defineDocStringType(...)` of `@autometa/gherkin` returns, as far as a node needs to know (D-41). */
export interface DocStringTypeLike<N extends string = string> extends Named<N> { readonly kind: 'docStringType' }

export type NamedList = readonly Named[];
export type NamedMap<L extends NamedList> = { [E in L[number] as E['name']]: E extends { readonly '~out': infer O } ? O : unknown };
export type NamedConflict<N extends string> = `${N} is already registered on an ancestor: names are unique across the tree`;
export type NoNameConflicts<PMap, L extends NamedList> = {
  [I in keyof L]: L[I] extends Named<infer N> ? (N extends keyof PMap ? NamedConflict<N> : L[I]) : L[I];
};

// ---- assertions (assertions.md AS2): matchers on the chain, facets as namespaces under `ensure`
/**
 * What a matcher proves about its subject when it passes (D-101): extend it and say what the subject becomes.
 * `subject` and `args` are filled in where the matcher is called, so `to` may be written in terms of both:
 *
 * ```ts
 * interface IsDefinedNarrowing extends Narrowing { readonly to: NonNullable<this['subject']> }
 * ```
 */
export interface Narrowing { readonly subject: unknown; readonly args: readonly unknown[]; readonly to: unknown }
/** The type a narrowing `N` gives a subject `T` checked with arguments `A`. */
export type Narrow<N extends Narrowing, T, A> = (N & { readonly subject: T; readonly args: A })['to'];
/**
 * A matcher's definition. `N` is what it proves (see {@link Narrowing}); a definition written with one or two type arguments
 * proves nothing and does not narrow. A list that holds matchers of every kind is `MatcherDef<any, any, any, any>`
 * ({@link AnyMatcherDef}).
 *
 * `Async` records whether `check` is asynchronous, as `defineMatcher` infers it: `true` when it returns a promise (the
 * chain's method then returns a promise of the chain), `false` when it returns the verdict, and `boolean` (the default,
 * for a written type, and a check that may do either) when the type does not say: the chain's method returns the chain.
 */
export interface MatcherDef<S = any, A extends readonly unknown[] = readonly any[], N extends Narrowing = never, Async extends boolean = boolean> {
  readonly kind: 'matcher';
  readonly '~matcher': { readonly subject: S; readonly args: A; readonly narrows: N; readonly async: Async };
  /** The function the matcher was defined with, so another matcher's `check` can call it. */
  check(actual: S, ...args: A): VerdictOf<Async>;
}
/** What `check` returns, by whether it is asynchronous. */
export type VerdictOf<Async extends boolean> = boolean extends Async ? MatcherVerdict | PromiseLike<MatcherVerdict>
  : Async extends true ? PromiseLike<MatcherVerdict> : MatcherVerdict;
/** Any matcher, narrowing or not, asynchronous or not: what a node's or pack's matcher list holds. */
export type AnyMatcherDef = MatcherDef<any, any, any, any>;
export type MatcherDecl = Record<string, AnyMatcherDef>;
export type AssertionName<Key, Inherited, What extends string> = Key extends keyof Inherited ? `${What} ${Key & string} is inherited: pick another name` : never;
export type NoDups<P, C, What extends string> = { [K in keyof C]: K extends keyof P ? AssertionName<K, P, What> : C[K] };

/**
 * A facet: `defineFacet((ctx) => ({ ...methods }))` (D-95 1.7). `M` is what `ensure.<name>` is, and `W` is the world the
 * facet needs of the node it is declared on, as the annotation of its context says (`FacetContext<{ app: {...} }>`). Both
 * are phantoms: the node reads them and nothing at run time does.
 */
export interface FacetDef<M = any, W = any, Ms = any> {
  readonly kind: 'facet';
  readonly '~facet': { readonly methods: M; readonly need: W; readonly matchers: Ms };
}
export type FacetDecl = Record<string, FacetDef>;
export declare const FACET_NEED: unique symbol;
/**
 * What `ensure.<facet>` is when the node that declares the facet does not provide what the facet needs: not the facet, a
 * message, the way a fixture of too narrow a scope is (`ScopeError`). The facet's methods are not on it, so using it is a
 * compile error whose text names the facet and the missing piece.
 */
export interface FacetNeedError<Message extends string> { readonly [FACET_NEED]: Message }
/**
 * What a node's facets are on `ensure`: the methods each `defineFacet` factory returns, or a message naming what the
 * facet needs of the node's world and the node does not provide, as a step pack's need is checked (`CheckPack`). `S` is the
 * node's spec without its facets (they cannot be part of what they are checked against).
 *
 * The check is made where the facet is used, not where it is declared: a check in the declaration is evaluated before a
 * `fixtures() { ... }` method has been inferred, and would refuse a need the node's own fixtures provide.
 */
export type FacetMethods<CA, S extends Spec> = {
  readonly [K in keyof CA]: CA[K] extends FacetDef<infer M, infer W, infer Ms>
    ? [MissingKeys<W, StepWorld<S>>] extends [never]
      ? [MismatchedMatchers<Ms, S['matchers']>] extends [never] ? M
        : FacetNeedError<`facet ${K & string} needs ${Join<`is.${MismatchedMatchers<Ms, S['matchers']>}`>} with the subject, arguments and narrowing its context names, which this node does not provide`>
      : FacetNeedError<`facet ${K & string} needs ${Join<MissingKeys<W, StepWorld<S>>>}, which this node does not provide`>
    : never;
};
/**
 * The matchers a facet's context names that the node has under another signature: one that does not take every subject or
 * every argument list the facet's type lets it pass, or proves less than the facet's matcher says. A name the node lacks
 * altogether is the need's (`MissingKeys`).
 */
type MismatchedMatchers<Wanted, Has> = string extends keyof Wanted ? never : string extends keyof Has ? never : {
  [K in keyof Wanted & keyof Has & string]: Wanted[K] extends MatcherDef<infer Subject, infer Args, infer Narrows, any>
    ? Has[K] extends MatcherDef<infer NodeSubject, infer NodeArgs, infer NodeNarrows, any>
      // Read-only, since a defined matcher's arguments are a read-only tuple and a written type's may not be.
      ? [Subject] extends [NodeSubject] ? [Readonly<Args>] extends [Readonly<NodeArgs>]
        ? ProvesEnough<Narrows, NodeNarrows, Subject, Args> extends true ? never : K : K : K
      : K
    : never;
}[keyof Wanted & keyof Has & string];
/**
 * Whether a node's matcher proves what a facet's says it proves, of the subject and arguments the facet's context names:
 * what passed the node's check is that subject and whatever the node's narrowing gives, and all of it has to be what the
 * facet's narrowing gives. A facet's matcher that proves nothing asks nothing.
 */
type ProvesEnough<Wanted, Has, Subject, Args> = [Wanted] extends [never] ? true
  : [Has] extends [never] ? false
  : Wanted extends Narrowing ? Has extends Narrowing
    ? [Subject & Narrow<Has, Subject, Args>] extends [Narrow<Wanted, Subject, Args>] ? true : false
    : false : false;
/** The names `ensure` has itself, or reserves: a facet cannot take one. */
export type ReservedFacetName = 'soft' | 'all' | 'eventually' | 'not' | 'always' | 'world' | 'http';
export type NoFacetClashes<P, C> = {
  [K in keyof C]: K extends ReservedFacetName ? `facet ${K & string} is reserved by ensure: pick another name`
    : K extends keyof P ? AssertionName<K, P, 'facet'> : C[K];
};
/**
 * The chain a facet's `ensure(subject)` gives (D-103): negated or not, by how the facet is read. The facet is written once
 * for both, so the type says neither: a check that passed proves nothing about the subject (under `ensure.not.<facet>` it
 * passed because it did not hold), no matcher narrows, `.value` is the subject as it was given, and `.not` is another
 * chain of the same kind. A method that returns it is typed truly under `ensure.<facet>` and `ensure.not.<facet>` alike.
 * `M` is for a package that puts its matchers on the chain it returns (`ensure.http.last(...)`).
 */
export type FacetChain<T, M = {}> = Chain<T, M, boolean>;
/**
 * The assertion engine's `ensure` as a facet sees it: the polarity of the facet is already in it, so under `ensure.not.<facet>`
 * `ensure(x)` is `ensure(x).not`, and its chain is a {@link FacetChain}, which narrows nothing. `always` is never negated, so
 * it is the plain chain and narrows: it is for what must hold either way (a precondition), and for a value the facet reads
 * back (`ensure.always(body).toBeDefined().value`). `M` is the domain matchers the facet's context names.
 */
export type FacetEnsure<M = {}> = (<T>(subject: T, options?: EnsureOptions) => FacetChain<T, M>) & {
  readonly always: <T>(subject: T, options?: EnsureOptions) => Chain<T, M>;
};
/**
 * What a facet's factory is given. `world` is the world its `ensure` belongs to (the running step's or hook's), and is typed
 * by what the facet needs of it, written on the annotation: `defineFacet(({ world }: FacetContext<{ app: { lifecycle: string[] } }>) => ...)`.
 * The node the facet is declared on has to provide that, and a node that does not is a compile error naming the facet. With
 * no annotation `world` is `{}`.
 *
 * `Matchers` names the domain matchers the facet's `ensure` and `is` use, `{ toBeOnTheMenu: typeof toBeOnTheMenu }`; the
 * node has to have them, taking every subject and argument list they take. The world's built-ins are on the context itself, so `Need` says only what the suite adds. Not every
 * world has `attach`, `skip`, `scenario`, `feature` or `unique`: a facet read in one that lacks it fails when it uses it
 * (AM2510).
 */
export interface FacetContext<Need = {}, Matchers = {}> {
  /** True under `ensure.not.<facet>`: for a check written by hand, since `ensure` is already negated there. */
  readonly isNot: boolean;
  readonly ensure: FacetEnsure<Matchers>;
  readonly world: Need;
  /** The library's matcher values, and those of `Matchers`. */
  readonly is: Is<Matchers>;
  readonly log: Logger;
  readonly attach: (name: string, data: unknown, options?: AttachOptions) => void;
  readonly skip: (reason: string) => never;
  readonly unique: Unique;
  readonly run: RunInfo;
  readonly cleanup: Cleanup;
  readonly scenario: ScenarioInfo;
  readonly feature: FeatureInfo;
}
/** What a facet's matchers ask of the node: each on its `is`, so a node without one gets the facet's need error. */
export type FacetMatcherNeed<Matchers> = [keyof Matchers] extends [never] ? unknown : { readonly is: Record<keyof Matchers & string, unknown> };

// ---- fixtures (E3, D-30, D-69)
/** Package fixtures sit at the top of the world; your own sit under `app` (D-23). */
export type Space = 'app' | 'top';
export interface Fx<Out = unknown, S extends Scope = Scope> { readonly out: Out; readonly scope: S }

/** What a run fixture's value is made of (D-155): the things a worker can be handed a copy of. */
type RunDataPrimitive = string | number | boolean | bigint | null | undefined;
/**
 * What the type of a `run`-scoped fixture's value must be (D-155). It maps a type to itself, read-only all the way down, when it
 * is data (primitives, `bigint`, `Date`, `Uint8Array`, arrays and plain objects of these), and to a type that nothing is assignable
 * to at the member that is not: a function, a symbol, a promise, a `Map`, a `Set`, or a class with methods (its methods are
 * functions). A class that has fields and no methods looks like a plain object, so the compiler cannot see it: the run-time check
 * (AM2535) refuses it. `any` and `unknown` are left to that check as well.
 */
export type RunData<T> = unknown extends T
  ? T
  : T extends RunDataPrimitive | Date | Uint8Array
    ? T
    : T extends (...args: never[]) => unknown
      ? ['a function cannot be run data']
      : T extends Promise<unknown> | Map<unknown, unknown> | Set<unknown> | WeakMap<object, unknown> | WeakSet<object> | symbol
        ? ['not run data']
        : T extends readonly (infer E)[]
          ? readonly RunData<E>[]
          : T extends object
            ? { readonly [K in keyof T]: RunData<T[K]> }
            : never;

/** The scopes whose fixtures may hold live objects: the general signatures of `fixture`, `packageFixture` and `override` take these, and `run` has its own (D-155). */
export type NotRunScope = Exclude<Scope, 'run'>;

/** What a run fixture's factory returns: the value, or a promise of it, with `T` held to what `RunData` allows. */
export type RunFactoryResult<T> = (T & RunData<Awaited<T>>) | Promise<T & RunData<Awaited<T>>>;

export declare const FX_WORLD: unique symbol;
/** `fixture(factory, { scope })`. `Sp` is the spec its factory's world was typed from (a phantom). */
export interface FixtureDef<Out, S extends Scope, Sp, Sx extends Space = 'app'> {
  readonly kind: 'fixture';
  readonly scope: S;
  readonly space: Sx;
  readonly [FX_WORLD]?: (spec: Sp) => Out;
}
/**
 * What a package fixture brings to the nodes that declare it (D-101): the matchers and the facets of its `assertions` option.
 * `matchers` is the record of `defineMatcher` values as written, and `facets` is the record of `defineFacet` values as written,
 * with what each needs of the node's world: the node that declares the fixture checks it, as it does a facet of its own
 * (`FacetMethods`).
 */
export interface Brings<CM = {}, CA = {}> {
  readonly matchers: CM;
  readonly facets: CA;
}
export declare const FX_BRINGS: unique symbol;
/**
 * A package fixture that brings assertions: `packageFixture(factory, { assertions: { from, matchers, facets } })`. A subtype of the
 * plain package fixture with one more phantom, which the node reads to put the matchers and facets on its chain. `FixtureDef`
 * itself keeps its four parameters, so nothing that reads a fixture changes.
 */
export interface BringingFixtureDef<Out, S extends Scope, Sp, B extends Brings> extends FixtureDef<Out, S, Sp, 'top'> {
  readonly [FX_BRINGS]: B;
}
export type BroughtOf<E> = E extends { readonly [FX_BRINGS]: infer B } ? B : never;
/** What the fixtures of a declaration bring, as a union of `Brings`: `never` when none does. */
export type Brought<F> = BroughtOf<F[keyof F]>;
export type BroughtMatchers<F> = [Brought<F>] extends [never] ? {} : UnionToIntersection<Brought<F> extends { readonly matchers: infer M } ? M : never>;
/** The facet definitions the fixtures bring, by name: `ExtendSpec` turns them into methods, or into a need error, as it does the node's own. */
export type BroughtFacets<F> = [Brought<F>] extends [never] ? {} : UnionToIntersection<Brought<F> extends { readonly facets: infer Fa } ? Fa : never>;
/** `override(factory)` or `override(fixture(factory, { scope }))`. */
export interface OverrideDef<Out, Sp, S extends Scope | 'inherit' = 'inherit'> {
  readonly kind: 'override';
  readonly scope: S;
  readonly [FX_WORLD]?: (spec: Sp) => Out;
}
export type FactoryOf<Sp extends Spec, Out = unknown> = (world: FactoryWorld<Sp, 'scenario'>) => Out | Promise<Out>;


/**
 * The same `fixture` and `override`, already bound to one node's world. `fixtures({ fixture, override }) {...}` takes them
 * from its parameter. A parameter with no annotation makes the method wait until the node's env is known, which a call to
 * the module-level `fixture(...)` cannot (section 4 of the doc).
 *
 * `layers(a, b, ...)` (D-81) is how a fixture reads a sibling declared in the same node: each layer's factories see what
 * the node inherits and every layer before theirs, typed. The helpers take the world from where they are used (a later
 * layer's) and fall back to this node's, through the `Sp2` default; nobody writes it.
 */
export interface FixtureKit<Sp extends Spec> {
  // The first signature takes a call with no options: its scope is `scenario` and nothing is left to infer. With only the
  // second, `S` has no candidate but the return type, where the contextual `FixtureEntry` makes it the union `Scope`.
  fixture<T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, 'scenario'>) => T): FixtureDef<Awaited<T>, 'scenario', Sp2>;
  // A run fixture's value is data (D-155): the factory's type is checked by `RunData`, before the general scoped signature.
  fixture<T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, 'run'>) => RunFactoryResult<T>, options: { scope: 'run' }): FixtureDef<RunData<Awaited<T>>, 'run', Sp2>;
  fixture<S extends NotRunScope = 'scenario', T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, S>) => T, options?: { scope: S }): FixtureDef<Awaited<T>, S, Sp2>;
  packageFixture<T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, 'scenario'>) => T): FixtureDef<Awaited<T>, 'scenario', Sp2, 'top'>;
  // The one that reads `assertions` is before the plain scoped one: options in a variable fit both, and the first would drop what is brought.
  packageFixture<T = unknown, Sp2 extends Spec = Sp, const CM extends MatcherDecl = {}, const CA extends FacetDecl = {}>(
    factory: (world: FactoryWorld<Sp2, 'run'>) => RunFactoryResult<T>,
    options: { scope: 'run'; assertions: { from: string; matchers?: CM; facets?: CA } }
  ): BringingFixtureDef<RunData<Awaited<T>>, 'run', Sp2, Brings<CM, CA>>;
  packageFixture<S extends NotRunScope = 'scenario', T = unknown, Sp2 extends Spec = Sp, const CM extends MatcherDecl = {}, const CA extends FacetDecl = {}>(
    factory: (world: FactoryWorld<Sp2, S>) => T,
    options: { scope?: S; assertions: { from: string; matchers?: CM; facets?: CA } }
  ): BringingFixtureDef<Awaited<T>, S, Sp2, Brings<CM, CA>>;
  packageFixture<T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, 'run'>) => RunFactoryResult<T>, options: { scope: 'run' }): FixtureDef<RunData<Awaited<T>>, 'run', Sp2, 'top'>;
  packageFixture<S extends NotRunScope = 'scenario', T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, S>) => T, options?: { scope: S }): FixtureDef<Awaited<T>, S, Sp2, 'top'>;
  override<T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, 'scenario'>) => T): OverrideDef<Awaited<T>, Sp2, 'inherit'>;
  override<T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, 'run'>) => RunFactoryResult<T>, options: { scope: 'run' }): OverrideDef<RunData<Awaited<T>>, Sp2, 'run'>;
  override<S extends NotRunScope, T = unknown, Sp2 extends Spec = Sp>(factory: (world: FactoryWorld<Sp2, S>) => T, options: { scope: S }): OverrideDef<Awaited<T>, Sp2, S>;
  layers<A extends FixtureDecl<InLayer<Sp, 1>>>(a: A): Layered<[A]>;
  layers<A extends FixtureDecl<InLayer<Sp, 1>>, B extends FixtureDecl<InLayer<SpecWith<Sp, A>, 2>>>(a: A, b: B): Layered<[A, B]>;
  layers<A extends FixtureDecl<InLayer<Sp, 1>>, B extends FixtureDecl<InLayer<SpecWith<Sp, A>, 2>>,
    C extends FixtureDecl<InLayer<SpecWith<SpecWith<Sp, A>, B>, 3>>>(a: A, b: B, c: C): Layered<[A, B, C]>;
  layers<A extends FixtureDecl<InLayer<Sp, 1>>, B extends FixtureDecl<InLayer<SpecWith<Sp, A>, 2>>,
    C extends FixtureDecl<InLayer<SpecWith<SpecWith<Sp, A>, B>, 3>>,
    D extends FixtureDecl<InLayer<SpecWith<SpecWith<SpecWith<Sp, A>, B>, C>, 4>>>(a: A, b: B, c: C, d: D): Layered<[A, B, C, D]>;
}

export type FixtureEntry<Sp extends Spec> =
  | ((world: FactoryWorld<Sp, 'scenario'>) => unknown)
  | FixtureDef<unknown, Scope, Sp, Space>
  | OverrideDef<unknown, Sp, Scope | 'inherit'>;
export type FixtureDecl<Sp extends Spec> = Record<string, FixtureEntry<Sp>>;
declare const fixturesPending: unique symbol;
/**
 * What `F` stands at until TypeScript has inferred it from a node's `fixtures` method: the fixture declaration the
 * factories are typed from, with a brand no type a user writes can carry. The brand is required, not optional: an
 * index-signature type is assignable to an optional symbol property, so a dictionary a method returns would pass for
 * the default. {@link PackUse} tells the two apart by it.
 */
export type FixturesPending<Sp extends Spec> = FixtureDecl<Sp> & { readonly [fixturesPending]: true };
/** What a `fixtures` method may return: `F` itself, or, while `F` is still the pending default, the declaration without the brand. */
export type Unpending<F> = F extends { readonly [fixturesPending]: true } ? Omit<F, typeof fixturesPending> : F;

// ---- layers (D-81)
declare const LAYERED: unique symbol;
/** What `layers(...)` returns: the layers, in order. At run time an array of objects. */
export interface Layered<T extends readonly object[]> { readonly [LAYERED]: T }
/** The spec a later layer sees: the earlier spec with the earlier layers' fixtures merged in (overrides in place). */
export type SpecWith<Sp extends Spec, F> =
  Flat<Omit<Sp, 'app' | 'top'> & { readonly app: MergeFx<Sp, F, 'app'>; readonly top: MergeFx<Sp, F, 'top'> }> & Spec;
type MergeLayers<T extends readonly unknown[]> = T extends readonly [infer H, ...infer R] ? H & MergeLayers<R> : {};
type DupKeys<T, Seen = never> = T extends readonly [infer H, ...infer R] ? (keyof H & Seen) | DupKeys<R, Seen | keyof H> : never;
type IsAny<T> = 0 extends 1 & T ? true : false;
/** The fixtures of the layers that return a message instead of a value: they read what their layer cannot see. */
type HiddenReads<T> = T extends readonly [infer H, ...infer R]
  ? { [K in keyof H]: IsAny<EntryOut<H[K]>> extends true ? never : [Exclude<EntryOut<H[K]>, undefined>] extends [never] ? never : [Exclude<EntryOut<H[K]>, undefined>] extends [NotVisible<any>] ? K : never }[keyof H] | HiddenReads<R>
  : never;
/**
 * What is wrong across a node's layers, reported the way FixtureChecks reports, as a property named for the advice: a
 * name in two layers (the merge would silently keep one), and a fixture handed on unchanged that its layer could not
 * read (using the value is an error in the factory itself; returning it unchanged is not, and this catches that).
 */
export type LayerChecks<F> = F extends Layered<infer T>
  ? ([DupKeys<T>] extends [never] ? {} : { readonly [Text in `fixture ${DupKeys<T> & string} is declared in two layers of this node: pick another name`]: true })
    & ([HiddenReads<T>] extends [never] ? {} : { readonly [Text in `fixture ${HiddenReads<T> & string} reads a fixture that its layer cannot see: a layer reads the fixtures the node inherits and those of the layers above it`]: true })
  : {};
/** One object, or the layers merged: what the checks and the spec read. */
export type Unlayered<F> = F extends Layered<infer T> ? Flat<MergeLayers<T>> : F;

/** Which layer a factory is written in, as a phantom on the spec its world is typed from. */
export type LayerNumber = 1 | 2 | 3 | 4;
export type InLayer<Sp extends Spec, N extends LayerNumber> = Sp & { readonly '~layer': N };
export type LayerSees = {
  1: 'the fixtures the node inherits';
  2: 'the fixtures the node inherits and those of layer 1';
  3: 'the fixtures the node inherits and those of layers 1 and 2';
  4: 'the fixtures the node inherits and those of layers 1 to 3';
};
export declare const NOT_VISIBLE: unique symbol;
/**
 * What a fixture that a layer cannot read looks like: not a value, a message (the same technique as `ScopeError`). A
 * name read in a layer that the inherited fixtures and the earlier layers do not have is declared in this layer or a
 * later one, or is a typo; either way the layer's own text names what it sees.
 */
export interface NotVisible<Message extends string> { readonly [NOT_VISIBLE]: Message }
export type LayerGuard<S> = S extends { readonly '~layer': infer N extends LayerNumber }
  ? { readonly app: { readonly [name: string]: NotVisible<`this is layer ${N} of the node, and it reads only ${LayerSees[N]}: a fixture declared in this layer or a later one cannot be read here`> } }
  : {};

/** Names the world already uses (E1): a fixture with one of them is a compile error. */
export type Reserved =
  | 'env' | 'app' | 'state' | 'attach' | 'log' | 'skip' | 'signal' | 'cleanup' | 'ensure' | 'is'
  | 'table' | 'docString' | 'feature' | 'rule' | 'scenario' | 'step' | 'ready' | 'run' | 'unique'
  | PlaywrightMember;
/** Playwright's fixtures on the world: reserved on every host, so a suite can move to Playwright (D-191). */
export type PlaywrightMember = 'page' | 'context' | 'request' | 'browserName';
export type ReservedText<K> = K extends PlaywrightMember
  ? "is one of Playwright's fixtures on the world (page, context, request, browserName), reserved on every host: pick another name"
  : 'is a built-in name of the world: pick another name';

export type EntryOut<E> = E extends { readonly [FX_WORLD]?: (spec: any) => infer O } ? O
  : E extends (...a: any) => infer R ? Awaited<R> : never;
export type EntryScope<E, Inherited extends Scope> =
  E extends FixtureDef<any, infer S, any, any> ? S
  : E extends OverrideDef<any, any, infer S> ? (S extends 'inherit' ? Inherited : S)
  : 'scenario';
export type IsOverride<E> = E extends OverrideDef<any, any, any> ? true : false;
export type IsTop<E> = E extends FixtureDef<any, any, any, 'top'> ? true : false;

/** The keys a node's env value adds or changes: a schema-valued env lists every key it inherits too, so compare to the parent's. */
export type SameEnv<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type ChangedEnvKeys<PE, CE> = {
  [K in keyof CE & string]: K extends keyof PE
    ? (SameEnv<CE[K] extends { '~env': infer X } ? X : never, PE[K] extends { '~env': infer Y } ? Y : never> extends true ? never : K)
    : K;
}[keyof CE & string];
export type OverrideKeys<F> = { [K in keyof F]: IsOverride<F[K]> extends true ? K : never }[keyof F] & string;
export type InheritedFx<P extends Spec> = P['app'] & P['top'];
export type FxMsg<K extends string, Text extends string> = `fixture ${K} ${Text}`;
export type InheritedOut<P extends Spec, K> = K extends keyof InheritedFx<P> ? (InheritedFx<P>[K] extends Fx<infer O, any> ? O : never) : never;
/** The text of what is wrong with one entry, or `never` when nothing is. */
export type Violation<P extends Spec, F, K extends keyof F> =
  K extends Reserved ? FxMsg<K & string, ReservedText<K>>
  : IsOverride<F[K]> extends true
    ? (K extends keyof InheritedFx<P>
        ? ([EntryOut<F[K]>] extends [InheritedOut<P, K>] ? never
            : FxMsg<K & string, 'is overridden with a value that is not assignable to the inherited one'>)
        : FxMsg<K & string, 'marks override(...) but nothing is inherited under that name'>)
    : K extends keyof InheritedFx<P> ? FxMsg<K & string, 'is inherited: wrap the replacement in override(...)'>
    : never;
/**
 * Only the offending keys, so a good entry keeps its contextual type. An intersection with a mapped type that
 * mentions every key (`F & Checks<F>`) stops TypeScript typing `override(...)` and `fixture(...)` calls inside.
 */
export type CompatOK<P extends Spec, E, K> = [EntryOut<E>] extends [InheritedOut<P, K>] ? true : false;
/** True when `S` is a scope narrower than `Inherited`: an override may widen a scope, never narrow it (D-73). */
export type Narrows<Inherited, S> = [Inherited] extends [Scope] ? ([S] extends [AtLeastAsWide[Inherited]] ? false : true) : false;
export type NarrowsInherited<P extends Spec, F, K extends keyof F> =
  F[K] extends OverrideDef<any, any, infer S> ? (S extends 'inherit' ? false : Narrows<InheritedScope<P, K>, S>) : false;
export type Violates<P extends Spec, F, K extends keyof F> =
  K extends Reserved ? true
  : IsOverride<F[K]> extends true
    ? (K extends keyof InheritedFx<P> ? (NarrowsInherited<P, F, K> extends true ? true : CompatOK<P, F[K], K> extends true ? false : true) : true)
    : K extends keyof InheritedFx<P> ? true : false;
export type FxMessage<P extends Spec, F, K extends keyof F> =
  K extends Reserved ? `fixture ${K & string} ${ReservedText<K>}`
  : K extends keyof InheritedFx<P>
    ? (NarrowsInherited<P, F, K> extends true
        ? `fixture ${K & string} is ${InheritedScope<P, K> & string}-scoped: override(...) may widen the scope, never narrow it`
        : `fixture ${K & string} is inherited: replace it with override(...), returning a value assignable to the inherited one`)
    : `fixture ${K & string} marks override(...) but nothing is inherited under that name`;
export type ViolatingKeys<P extends Spec, F> = { [K in keyof F]: Violates<P, F, K> extends true ? K : never }[keyof F];
/**
 * Checks the entries after inference, as a second type the `fixtures` slot must also have when something is wrong. That
 * type is the message itself, so the compiler reports it on the `fixtures` key and ends on "Type '...' is not assignable
 * to type '"fixture db is inherited: replace it with override(...), ..."'", not on a property the declaration is
 * missing, with the whole declaration's type spelled out twice around it. `WithFixtures` is `NonNullable<unknown>` (`{}`) and not `object` so
 * that the slot's type and the message can be intersected (`object & "text"` is `never`, and `never` has no message).
 * Any check written on the `fixtures` slot's own type in the node (`F & Checks<F>`) makes TypeScript give up typing
 * `fixture(...)` and `override(...)` inside it (section 4 of the doc); a check beside the slot, in the intersection
 * that follows inference, does not.
 */
export type FixtureChecks<P extends Spec, F> =
  [ViolatingKeys<P, F>] extends [never] ? {} : { readonly fixtures: FxMessage<P, F, ViolatingKeys<P, F> & keyof F> };

/** The merged fixtures of a node: its parent's, with its own added and its overrides in place. */
export type OverriddenSpace<P extends Spec, K> = K extends keyof P['top'] ? 'top' : 'app';
export type SpaceOf<P extends Spec, F, K extends keyof F> =
  IsOverride<F[K]> extends true ? OverriddenSpace<P, K> : IsTop<F[K]> extends true ? 'top' : 'app';
export type InheritedScope<P extends Spec, K> =
  K extends keyof P['app'] ? (P['app'][K] extends Fx<any, infer S> ? S : never)
  : K extends keyof P['top'] ? (P['top'][K] extends Fx<any, infer S> ? S : never) : 'scenario';
export type FxIn<P extends Spec, F, Sx extends Space> = {
  [K in keyof F as SpaceOf<P, F, K> extends Sx ? K : never]:
    Fx<EntryOut<F[K]>, EntryScope<F[K], InheritedScope<P, K> & Scope>>;
};
export type MergeFx<P extends Spec, F, Sx extends Space> = Flat<Omit<P[Sx], keyof F> & FxIn<P, F, Sx>>;

// ============================================================== 4. the spec
/** What a node is, as types. Every node's spec is already merged with its parent's, so a step never walks a chain. */
export interface Spec {
  readonly env: object;
  readonly state: object;
  readonly app: object;
  readonly top: object;
  readonly params: object;
  readonly tables: object;
  readonly docs: object;
  readonly matchers: object;
  readonly facets: object;
  /** Only what this node declares itself: keys, for the collector (project-model's `own`). */
  readonly own: {
    readonly env: string; readonly state: string; readonly fixtures: string;
    readonly parameterTypes: string; readonly tableTypes: string; readonly docStringTypes: string;
    readonly matchers: string; readonly facets: string; readonly packs: string; readonly overrides: string;
  };
}
export interface EmptySpec extends Spec {
  readonly env: {}; readonly state: {}; readonly app: {}; readonly top: {}; readonly params: {};
  readonly tables: {}; readonly docs: {}; readonly matchers: {}; readonly facets: {};
  readonly own: {
    readonly env: never; readonly state: never; readonly fixtures: never; readonly parameterTypes: never;
    readonly tableTypes: never; readonly docStringTypes: never; readonly matchers: never; readonly facets: never; readonly packs: never; readonly overrides: never;
  };
}

/** The node's own declaration, one generic per slot (a function-valued slot cannot share one with another). */
/** F defaults to its own constraint (an index signature) so TypeScript types the factories from it; no fixtures means that default. */
export type Declared<F> = F extends Layered<any> ? Unlayered<F> : F extends { readonly [fixturesPending]: true } ? {} : string extends keyof F ? NamedKeysOnly<F> : F;
/**
 * `F` without its index signatures. A `fixtures` method may return a dictionary type: its named keys are what the node
 * provides, and the index signature provides nothing the checks can name. Left in, it would stand for every key, and
 * the merge into the parent's fixtures (`Omit<..., keyof F>`) would drop everything the node inherits.
 */
export type NamedKeysOnly<F> = { [K in keyof F as string extends K ? never : number extends K ? never : symbol extends K ? never : K]: F[K] };
export type ExtendSpec<P extends Spec, CE, CS, CP extends NamedList, CT extends NamedList, CD extends NamedList, CM, CA, F0, U extends readonly AnyPack[], F = Declared<F0>> = {
  readonly env: MergeEnv<P['env'], CE>;
  readonly state: Flat<Omit<P['state'], keyof CS> & StateOut<CS>>;
  readonly app: MergeFx<P, F, 'app'>;
  readonly top: MergeFx<P, F, 'top'>;
  readonly params: Flat<P['params'] & NamedMap<CP>>;
  readonly tables: Flat<P['tables'] & NamedMap<CT>>;
  readonly docs: Flat<P['docs'] & NamedMap<CD>>;
  readonly matchers: Flat<P['matchers'] & CM & BroughtMatchers<F>>;
  readonly facets: Flat<P['facets'] & FacetMethods<CA & BroughtFacets<F>, ExtendSpec<P, CE, CS, CP, CT, CD, CM, {}, F0, []>>>;
  readonly own: {
    readonly env: ChangedEnvKeys<P['env'], CE>; readonly state: keyof CS & string; readonly fixtures: keyof F & string;
    readonly parameterTypes: CP[number]['name']; readonly tableTypes: CT[number]['name']; readonly docStringTypes: CD[number]['name'];
    readonly matchers: (keyof CM | keyof BroughtMatchers<F>) & string; readonly facets: (keyof CA | keyof BroughtFacets<F>) & string; readonly packs: U[number]['name'];
    readonly overrides: OverrideKeys<F>;
  };
};

// ============================================================== 5. the world
/**
 * `log` on the world: console-shaped. `log(...values)` writes an `info` entry of the step or hook that is running; `debug`,
 * `info`, `warn` and `error` take the same arguments at their own level. Values are formatted as the console formats them
 * and masked as every written value is, so a call with one string writes that string.
 */
export interface Logger {
  (...values: unknown[]): void;
  debug(...values: unknown[]): void;
  info(...values: unknown[]): void;
  warn(...values: unknown[]): void;
  error(...values: unknown[]): void;
}
export interface Cleanup { add(label: string, fn: () => unknown): void }
export interface Signal { readonly aborted: boolean }
/**
 * How a step or scenario ended, in a hook that is told (`AfterStep`, `After`). Compare with `'passed'`: the union grows
 * as the product grows, so a `switch` that lists every member will meet a new one.
 */
export type Outcome = 'passed' | 'failed' | 'skipped' | 'pending';
/** The feature file a world belongs to. `uri` is relative to the project root, with `/` separators on every platform. */
export interface FeatureInfo { readonly name: string; readonly tags: readonly string[]; readonly uri: string }
/** The `Rule:` a `BeforeRule` or `AfterRule` hook runs for. `tags` are the rule's effective tags: its own and its feature's. */
export interface RuleInfo { readonly name: string; readonly tags: readonly string[] }
/** The Examples row a scenario of an outline came from. `index` counts from 0 in its Examples table; `values` are the cells by header, as written. */
export interface ExampleInfo { readonly index: number; readonly values: Readonly<Record<string, string>> }
export interface ScenarioInfo {
  readonly name: string;
  readonly tags: readonly string[];
  /**
   * When the scenario began: when its first `Before` hook, or its first step, started. Nothing the scenario did is older,
   * so a check can be bounded by it: `ensure(record.createdAt).not.toBeBefore(scenario.startedAt)`.
   */
  readonly startedAt: Date;
  /** Only a scenario that is a row of an outline has one. */
  readonly example?: ExampleInfo;
}
/**
 * How a scenario ended, in an `After` hook: an {@link Outcome}, or one of the three that say "no verdict" and are not
 * `'passed'` either: `'inconclusive'` (the evidence did not decide), `'judge-error'` (the grader failed, not the subject) and
 * `'budget-exceeded'` (a budget ran out). A step that calls `endScenario` ends the scenario with one of them.
 */
export type ScenarioResultStatus = Outcome | 'inconclusive' | 'judge-error' | 'budget-exceeded';
/** `scenario` in an `After` hook: how the scenario's Before hooks and steps went. */
export interface ScenarioResultInfo extends ScenarioInfo {
  readonly status: ScenarioResultStatus;
  /**
   * What was thrown, as it was thrown. Present when `status` is `'failed'`, `'inconclusive'`, `'judge-error'` or
   * `'budget-exceeded'`. It is not redacted: anything you write out with it is.
   */
  readonly error?: unknown;
}
/**
 * What a step is, whatever word it is written with: `context` for Given, `action` for When, `outcome` for Then. And and But
 * take the type of the step before them; `*` is `unknown`.
 */
export type StepType = SimpleStepType;
/**
 * `text` is the step's text without its keyword; `keyword` is the word as written in the feature file (`"Given"`, `"And"`, `"*"`),
 * `type` is what the step is, and `line` is its 1-based line.
 */
export interface StepInfo { readonly text: string; readonly keyword: string; readonly type: StepType; readonly line: number }
/** `step` in an `AfterStep` hook: how the step went. */
export interface StepResultInfo extends StepInfo {
  readonly status: Outcome;
  /** What the step threw, as it was thrown. Present when `status` is `'failed'`. It is not redacted: anything you write out with it is. */
  readonly error?: unknown;
}

/**
 * The node's matchers as methods of a chain: each takes the matcher's arguments and returns the chain, so a check can be
 * followed by another. A matcher is on the chain only where the whole subject fits (assertions AS2): a union is checked
 * as one, not member by member. A node typed `any` (the constraint of `AnyNode`) has no particular matchers.
 *
 * An asynchronous matcher's method leaves the chain pending: it and every later link can be awaited, which waits for the
 * verdicts and rejects there with the first that failed. It never narrows.
 */
type NodeMatchers<T, M, Negated extends boolean, Soft extends boolean, Pending extends boolean> = string extends keyof M ? {} : {
  readonly [K in keyof M as M[K] extends MatcherDef<infer Sub, any, any, any> ? ([T] extends [Sub] ? K : never) : never]: M[K] extends MatcherDef<any, infer A, infer N, infer Async>
    ? ([N] extends [never] ? (...args: A) => Chain<T, M, Negated, Soft, [Async] extends [true] ? true : Pending>
      : <const A2 extends A>(...args: A2) => Chain<Proved<N, T, A2, Negated, Soft>, M, Negated, Soft, Pending>) : never;
};
/** What the chain's subject is after a narrowing matcher passed: narrowed on a positive `ensure(...)` chain, also where its failure is collected (a soft node, `ensure.all`): there a failed check ends the chain and `.value` throws the failure. As it was under `.not`, on an `ensure.soft` chain, which runs every check and so proves nothing, and on a facet's chain (`FacetChain`, D-103), which is negated or not by how the facet is read. */
type Proved<N extends Narrowing, T, A, Negated extends boolean, Soft extends boolean> = Soft extends true ? T : [Negated] extends [false] ? Narrow<N, T, A> : T;
type Toggle<Negated extends boolean> = Negated extends true ? false : true;
/** The chain of `@autometa/assertions` for a subject: hard or soft (`ensure.soft`); negated, not, or either (`boolean`: a facet's chain). */
type EngineChain<T, Negated extends boolean, Soft extends boolean, Pending extends boolean> = Soft extends true
  ? (Negated extends true ? SoftNegatedChain<T, Pending> : SoftChain<T, Pending>)
  : (boolean extends Negated ? EnsureEitherChain<T, Pending> : Negated extends true ? EnsureNegatedChain<T, Pending> : EnsureChain<T, Pending>);
/**
 * The chain's members that move to another subject or hand one to a callback, typed to keep the node's matchers. They are
 * listed before the engine's, so theirs are the signatures the compiler tries first. Each reads the subject from `this`,
 * through a type-only member, so that one instantiation serves every subject of a node. A node with no matchers adds
 * nothing.
 */
type NodeWalks<T, M, Negated extends boolean, Soft extends boolean, Pending extends boolean> = string extends keyof M ? {}
  : [keyof M] extends [never] ? {}
  : 0 extends 1 & T ? {}
  : Subject<T> & NodeMoves<M, Negated, Soft, Pending>;
declare const SUBJECT: unique symbol;
/** Type only: no chain has this member at run time. */
interface Subject<T> { readonly [SUBJECT]: T }
interface NodeMoves<M, Negated extends boolean, Soft extends boolean, Pending extends boolean> {
  as<T>(this: Subject<T>, label: string): Chain<T, M, Negated, Soft, Pending>;
  prop<T extends object, K extends keyof T>(this: Subject<T>, key: K, options?: EnsureOptions): Chain<T[K], M, Negated, Soft, Pending>;
  map<E, U>(this: Subject<readonly E[]>, selector: (value: E, index: number, array: readonly E[]) => U, options?: EnsureOptions): Chain<U[], M, Negated, Soft, Pending>;
  pluck<E extends object, K extends keyof E>(this: Subject<readonly E[]>, key: K, options?: EnsureOptions): Chain<Array<E[K]>, M, Negated, Soft, Pending>;
  each<T extends readonly unknown[]>(this: Subject<T>, fn: (value: Chain<T[number], M, Negated, Soft>, index: number) => void, options?: EnsureEachOptions<T[number]>): Chain<T, M, Negated, Soft, Pending>;
  /** The element's chain is always hard and not negated, as the engine's is. A matcher value is the engine's signature. */
  toSatisfyAll<T>(this: Subject<T>, check: (element: Chain<ElementOf<T>, M>, index: number) => unknown): Chain<Walked<T, Negated, Soft>, M, Negated, Soft, Pending>;
  toSatisfyAny<T>(this: Subject<T>, check: (element: Chain<ElementOf<T>, M>, index: number) => unknown): Chain<Walked<T, Negated, Soft>, M, Negated, Soft, Pending>;
}
/** What `toSatisfyAll` and `toSatisfyAny` leave the chain over: a hard positive chain has proved the subject is there. */
type Walked<T, Negated extends boolean, Soft extends boolean> = Soft extends true ? T
  : [Negated] extends [false] ? ([Extract<T, readonly unknown[]>] extends [never] ? readonly unknown[] : Extract<T, readonly unknown[]>)
  : T;
/**
 * The chain `world.ensure(subject)` returns: the one of `@autometa/assertions` (every built-in matcher, `.not`, `resolves`,
 * `rejects`, `.each`) with the node's matchers added to it, also after `.not`, after `as`, `map`, `pluck` and `prop`, and
 * on the chains `each`, `toSatisfyAll` and `toSatisfyAny` give their callbacks. A matcher the node declared comes first in
 * a chain: after a built-in matcher that compares, the chain is the assertions package's own.
 *
 * `Pending` is a chain an asynchronous matcher came before: it can be awaited, as can every link after it.
 */
export type Chain<T, M, Negated extends boolean = false, Soft extends boolean = false, Pending extends boolean = false> =
  [Pending] extends [true] ? Links<T, M, Negated, Soft, true> & PromiseLike<Links<T, M, Negated, Soft, false>> : Links<T, M, Negated, Soft, false>;
// `not` is listed first so that the node's signatures come first on the negated chain too.
type Links<T, M, Negated extends boolean, Soft extends boolean, Pending extends boolean> =
  { readonly not: Chain<T, M, Toggle<Negated>, Soft, Pending> } & NodeWalks<T, M, Negated, Soft, Pending> & EngineChain<T, Negated, Soft, Pending> & NodeMatchers<T, M, Negated, Soft, Pending>;
/**
 * The world's `ensure`: the assertions package's, with the node's matchers on its chains and its facets beside `soft`,
 * `all` and `eventually`.
 */
export type Ensure<M, Fa> = (<T>(subject: T, options?: EnsureOptions) => Chain<T, M>) & {
  readonly soft: (<T>(subject: T, options?: EnsureOptions) => Chain<T, M, false, true>) & { readonly eventually: SoftStatics['eventually'] };
  readonly all: EnsureStatics['all'];
  readonly eventually: EnsureStatics['eventually'];
  /**
   * The same facets, negated: `ensure.not.response.hasStatus(404)` passes when the status is not 404. They have the types of
   * the positive ones, and truly: a chain a facet's `ensure` gives says neither polarity ({@link FacetChain}), so a method
   * that returns one proves nothing either way.
   */
  readonly not: { readonly [K in keyof Fa]: Fa[K] };
} & Fa;
/** The world's `is`: the matcher values of `@autometa/assertions`, and the node's own, each typed by the subject it accepts. */
export type Is<M> = typeof baseIs & (string extends keyof M ? {} : {
  readonly [K in keyof M]: M[K] extends MatcherDef<infer Sub, infer A, any, any> ? (...args: A) => Matcher<Sub> : never;
});

/** The state as a step reads and writes it: property syntax (D-24). */
export type StateOf<St> = { -readonly [K in keyof St]: St[K] } & { has(key: keyof St & string): boolean };

/** In words, for the error text (a union inside a template literal would print one message per member). */
export type ScopeText = { run: 'run'; worker: 'run or worker'; vu: 'run, worker or vu'; feature: 'run, worker or feature'; scenario: 'any' };
export declare const SCOPE_ERROR: unique symbol;
/** What a fixture of a narrower scope looks like to a wider one: not a value, a message. The message is the type's
 *  own argument, so TypeScript prints it in every error that mentions the type. */
export interface ScopeError<Message extends string> { readonly [SCOPE_ERROR]: Message }
export type FxValues<M, Sc extends Scope> = {
  readonly [K in keyof M]: M[K] extends Fx<infer O, infer Own> ? (Own extends AtLeastAsWide[Sc] ? O
    : ScopeError<`fixture ${K & string} is ${Own}-scoped: a ${Sc}-scoped fixture can only use ${ScopeText[Sc]} fixtures`>) : never;
};

/** What exists at every scope: env, fixtures of that scope or wider, `log` and the shared built-ins. */
export type BaseWorld<S extends Spec, Sc extends Scope> = {
  readonly env: InferEnv<S['env']>;
  readonly app: FxValues<S['app'], Sc>;
  readonly log: Logger;
  readonly signal: Signal;
  readonly cleanup: Cleanup;
  /** The run's identity: its id and this process's worker number. Read-only. On every world, run setup included. */
  readonly run: RunInfo;
  readonly ensure: Ensure<S['matchers'], S['facets']>;
  readonly is: Is<S['matchers']>;
  /**
   * The fixture, awaited (D-106): `await ready('db')`. It creates the fixture if nothing has, waits for an asynchronous
   * factory, and resolves with the value `app.db` (or `world.http`, for a package fixture) reads. It works wherever the
   * world is, so a helper that calls `current()` and a handler behind a wrapper use it instead of the plain read.
   *
   * Written here, as a signature over an indexed access, and not as a generic alias or a conditional type: a child's
   * world must stay assignable to its parent's (a helper typed by the root's world takes a module's), and TypeScript
   * relates `Child[K]` to `Parent[K]`, where an alias is compared by its arguments and a conditional not at all.
   */
  readonly ready: <K extends keyof (FxValues<S['app'], Sc> & FxValues<S['top'], Sc>) & string>(name: K) => Promise<(FxValues<S['app'], Sc> & FxValues<S['top'], Sc>)[K]>;
} & FxValues<S['top'], Sc>;
/**
 * The options of the world's `attach(name, data, options?)`. `mediaType` is the media type the attachment is stored as;
 * when it is not given, a text or bytes attachment takes the one its name's extension gives (`shot.png` is `image/png`), and
 * `fileName` is the name a reporter saves the attachment under.
 */
export interface AttachOptions {
  readonly mediaType?: string;
  readonly fileName?: string;
}
/**
 * The run's identity, as the world's `run` has it. Read-only and frozen.
 */
export interface RunInfo {
  /**
   * The run's id: a random id (at least 64 bits) that every process of one run shares and no other run has, the same one the
   * Messages stream's `testRunStarted` carries. Lower-case letters and digits, safe in a URL and a database key.
   */
  readonly id: string;
  /** This process's worker number, from 0: `0` when the run has no workers. A worker that replaces one that ended has a number of its own, so it can be higher than the number of workers. */
  readonly worker: number;
}
/**
 * `unique`: values no other call of the run makes, in any worker. Without a name every call makes a new value; with one the
 * first call makes it and every later call of the same scope (the scenario, rule, feature or worker the world is for), in a
 * step, a hook or a fixture, reads it. Scopes do not share names.
 */
export interface Unique {
  /** An integer from 1 to 2^31 - 1. A name makes the integer for that name (`unique.int("order")` is one integer as long as the scope lasts). */
  int(name?: string): number;
  /**
   * A text, `<run>-<worker>-<proc>-<count>`, safe in a URL and a database key: the run's id, the worker's number in decimal (as `run.worker`), five random
   * characters chosen once for the process and a count. It never collides with another id. A name makes the id for that name.
   */
  id(name?: string): string;
}
/** On every world of feature scope or narrower: a feature fixture's, `BeforeFeature`'s, a scenario's, a step's. */
export type FeatureMembers = { readonly feature: FeatureInfo };
/**
 * What a host adds to a scenario's world. Empty here: `import "@autometa/playwright-loader/world"`, once, in the suite's
 * root adds Playwright's `page`, `context`, `request` and `browserName` (D-192). The augmentation holds for the whole
 * TypeScript program, so a suite that also runs on another host is type-checked with a tsconfig of its own.
 */
export interface HostWorld {}
/**
 * What a node can ask Playwright for. `page` brings `context` with it, and `request` and `browserName` are always there,
 * so they are not asked for.
 */
export type PlaywrightFixtureName = 'page' | 'context';
/** On the world of `BeforeRule` and `AfterRule` only: scenario and step worlds do not carry the rule they belong to. */
export type RuleMembers = { readonly rule: RuleInfo };
/** On every world of worker scope or narrower: a worker's, a virtual user's, a feature's, a rule's, a scenario's, a step's. Not the run's. */
export type UniqueMembers = {
  /** Integers and ids that no other worker of the run makes, and that a name holds for as long as the world's scope lasts. */
  readonly unique: Unique;
};
export type ScenarioMembers<S extends Spec, Sc extends ScenarioInfo = ScenarioInfo> = HostWorld & UniqueMembers & {
  readonly state: StateOf<S['state']>;
  readonly scenario: Sc;
  readonly attach: (name: string, data: unknown, options?: AttachOptions) => void;
  readonly skip: (reason: string) => never;
};
/**
 * What the step's `table` and `docString` are where the step has not declared them (data-tables DT4): messages, not
 * values. Reading anything off one is a compile error that says what to add: `Property 'hashes' does not exist on type
 * '"This step declares no table: ..."'`. A feature that gives such a step a table or a doc string fails with `AM2302`
 * or `AM2309` when the step starts.
 */
export type NoTable = 'This step declares no table: add { table: tableOf(...) } to its options';
export type NoDocString = 'This step declares no doc string: add { docString: docStringOf() } to its options';
export type StepMembers<St extends StepInfo = StepInfo> = {
  readonly step: St;
};

/** The world a fixture factory receives (E1): the same world, minus the per-step members. Narrower scopes lose `state`. */
export type FactoryWorld<S extends Spec, Sc extends Scope, ScInfo extends ScenarioInfo = ScenarioInfo> =
  Flat<BaseWorld<S, Sc> & (Sc extends 'worker' | 'vu' | 'feature' ? UniqueMembers : {}) & (Sc extends 'scenario' | 'feature' ? FeatureMembers : {}) & (Sc extends 'scenario' ? ScenarioMembers<S, ScInfo> : {}) & LayerGuard<S>>;
/** The world a step handler receives, and `this` in a `function` handler (E1, D-23). */
export type WorldOf<N extends AnyNode> = StepWorld<N['~spec']>;
export type StepWorld<S extends Spec, St extends StepInfo = StepInfo> = Flat<BaseWorld<S, 'scenario'> & FeatureMembers & ScenarioMembers<S> & StepMembers<St>>;
export type HookWorld<S extends Spec, H extends HookKind> = H extends 'BeforeRun' | 'AfterRun' ? FactoryWorld<S, 'run'>
  : H extends 'BeforeAll' | 'AfterAll' ? FactoryWorld<S, 'worker'>
  : H extends 'BeforeFeature' | 'AfterFeature' ? FactoryWorld<S, 'feature'>
  : H extends 'BeforeRule' | 'AfterRule' ? Flat<FactoryWorld<S, 'feature'> & RuleMembers>
  : H extends 'BeforeStep' ? StepWorld<S>
  : H extends 'AfterStep' ? StepWorld<S, StepResultInfo>
  : H extends 'After' ? FactoryWorld<S, 'scenario', ScenarioResultInfo>
  : FactoryWorld<S, 'scenario'>;

// ============================================================== 6. steps, hooks, packs
export type BuiltIns = {
  int: number; float: number; number: number; double: number; byte: number; short: number; long: number;
  bigdecimal: string; biginteger: bigint; word: string; string: string; '': string;
};
/** Names inside `{...}` in a Cucumber expression, in reading order (`\{` is literal text). */
export type Names<E extends string> =
  E extends `${infer Pre}{${infer Name}}${infer Rest}`
    ? Pre extends `${string}\\` ? Names<Rest> : [Name, ...Names<Rest>]
    : [];
export type MapNames<N extends string[], M> = N extends [infer H extends string, ...infer T extends string[]]
  ? [H extends keyof M ? M[H] : never, ...MapNames<T, M>] : [];
export type ArgsOf<E extends string, M> = MapNames<Names<E>, M>;
export type UnknownNames<E extends string, M> = Exclude<Names<E>[number], keyof M>;
/** Not `E & Check<E>`: the intersection collapses to `never` and loses the text. A conditional keeps both. */
export type CheckExpr<E extends string, M> = [UnknownNames<E, M>] extends [never] ? E : `Unknown parameter type {${UnknownNames<E, M>}}`;

export type ParamMap<S extends Spec> = BuiltIns & S['params'];
export type Handler<Args extends unknown[], W> = (this: W, ...args: [...Args, W]) => unknown;
/**
 * What a step takes (D-98, data-tables DT4, DT8, D-100 1.1): a `timeout`, and the declarations of the table and the doc
 * string it reads. A step is in the group or module it belongs to, so it takes no `tags`. The timeout is milliseconds or
 * a duration string (`'30s'`, D-100 6.5); `{ duration, unit }` is not a form.
 *
 * - `table`: `tableOf({ ... })`, `tableOf()` for a table of strings, or a type registered on the node
 *   (`defineTableType(...)`). `.optional()` lets the step run without a table. Without it the step has none: its
 *   `table` is a message type, and a feature that gives it a table fails with `AM2302` when the step starts.
 * - `transpose`: reads a vertical (key and value) table: the table is transposed before it is checked or converted.
 * - `docString`: `docStringOf()`, `docStringOf.json(Schema)` or a type registered on the node
 *   (`defineDocStringType(...)`), with `.optional()` as for a table (`AM2309`).
 */
export interface StepOptions {
  readonly timeout?: number | DurationString;
  readonly table?: AnyTableSpec;
  readonly transpose?: boolean;
  readonly docString?: AnyDocStringSpec;
  /**
   * `"setup"`: in a load (`autometa perf`), the step runs in every iteration and counts its failures and the iteration's
   * time, but is listed quietly under its scenario and its HTTP calls are not tabled as operations (D-201). Every other
   * step is timed. Ordinary runs ignore it.
   */
  readonly perf?: "setup";
}

/** The world's `table` for a declaration: the typed table, `undefined` too when the declaration is `.optional()`. */
export type TableMember<S> = S extends TableSpec<infer R, infer V, infer Opt>
  ? ([V] extends [NoValue] ? TypedTable<R> : ConvertedTable<R, V>) | (Opt extends true ? undefined : never)
  : never;
/** The world's `docString` for a declaration: `content` and `contentType`, and `value` when the declaration converts it. */
export type DocStringMember<S> = S extends DocStringSpec<infer V, infer Opt>
  ? ([V] extends [NoValue] ? DocString : ConvertedDocString<V>) | (Opt extends true ? undefined : never)
  : never;
/**
 * The world a step's handler receives: the node's world, plus `table` and `docString` typed by what the options `O` declare.
 * An option left out gives the message type (`NoTable`, `NoDocString`), so reading it is a compile error that says what to
 * add. The node's own world (`World`, `WorldOf<N>`, `StepWorld<S>`) has neither member, so it is a supertype of every
 * step's world: a helper typed with it takes the world of a step that declares a table, a doc string, both or neither.
 */
export type WithStepData<W, O> = Flat<W & {
  readonly table: O extends { readonly table: infer S } ? TableMember<S> : NoTable;
  readonly docString: O extends { readonly docString: infer S } ? DocStringMember<S> : NoDocString;
}>;
/**
 * The world a step's handler receives, for the options `O` the step declares: the node's world `W`, with `table` and
 * `docString` typed by those options. It is what `WithStepData` gives, under the name a handler annotates with.
 *
 * A RegExp step's overloads do not type its handler (one per group count, so the groups have no contextual type), so the
 * handler annotates its world. Pass the options as a `const` and use its type, so the annotation is the world the step gets:
 *
 * ```ts
 * const body = { docString: docStringOf() };
 * When(/^I send (\d+) cups$/, body, (cups: string, world: StepHandlerWorld<World, typeof body>) => {
 *   world.docString.content; // the declared doc string's content: string
 * });
 * ```
 *
 * - `O` is the options' own type (`typeof body`). Do not annotate the options with `StepOptions`: its `table` and
 *   `docString` are optional, so the world would say the step declares neither.
 * - `as const` is not needed for `table` or `docString`: their values (`tableOf(...)`, `docStringOf()`) are typed by their
 *   own generics. It is needed for a `timeout` written as a duration string, which would otherwise widen to `string`:
 *   `{ timeout: '5s' } as const`, or `satisfies StepOptions`. A `transpose: true` needs neither: `boolean` is its type.
 * - A handler whose annotation claims a table or doc string the options do not declare is an error at the step.
 * - With no options, or with `{}`, the world's `table` and `docString` are the `NoTable` and `NoDocString` messages.
 */
export type StepHandlerWorld<W, O> = WithStepData<W, O>;

/**
 * A table type or a doc-string type must be registered on the step's node or an ancestor (D-41 5): `tableTypes: [orderLine]`.
 * Any other is an error at the step that says so. `Names` is the registered names; a pack's steps are not checked.
 */
export type CheckRegistered<S, Kind extends string, Names extends string> =
  S extends { readonly kind: Kind; readonly name: infer N extends string }
    ? ([N] extends [Names] ? S : `${Kind} '${N}' is not registered on this node or its ancestors`)
    : S;
/**
 * Checks a step's options after inference, key by key, so a good option keeps its type: a registered type that is not
 * registered, `transpose` with no `table`, and any key that is not a step option (`tags`, a typo) are errors.
 */
export type CheckStepOptions<O, TableNames extends string, DocNames extends string> = {
  [K in keyof O]: K extends 'timeout' ? O[K]
    : K extends 'table' ? CheckRegistered<O[K], 'tableType', TableNames>
    : K extends 'docString' ? CheckRegistered<O[K], 'docStringType', DocNames>
    : K extends 'transpose' ? ('table' extends keyof O ? O[K] : { readonly error: 'transpose needs a table option' })
    : K extends 'perf' ? "setup"
    : { readonly error: `'${K & string}' is not a step option: the options are timeout, table, transpose, docString and perf` };
};

/**
 * `Given`, `When`, `Then`: arguments first, the world last, `this` bound to it (E1). Options sit in the middle (D-27), and
 * the table and doc string they declare type the world's `table` and `docString` (data-tables DT4). `TableNames` and
 * `DocNames` are the registered table and doc-string type names the options may select.
 *
 * A `RegExp` step (D-100 1.2) takes the same options. Its capture groups arrive as strings, and an optional group that did
 * not take part is `undefined`; no parameter type converts them. A RegExp's type does not say how many groups it has, so
 * there is one overload per group count, 0 to 9, each typed with the groups as `string`. The handler is then written with
 * its groups annotated: `(card: string, stamps: string, world: World) => ...`. A handler with ten or more groups falls to
 * the last overload, which takes them as a rest parameter: `(...args: [...string[], World])`. With several overloads
 * TypeScript does not type an unannotated handler parameter, so a fixed-arity handler annotates its groups.
 * The `g` and `y` flags are refused when it is registered. The RegExp overloads come first, so a step written as text still
 * reports its errors against the text overloads.
 */
export interface StepFn<PM, W, TableNames extends string = string, DocNames extends string = string> {
  (pattern: RegExp, handler: Handler<[], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string, string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string, string, string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string, string, string, string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string, string, string, string, string, string], WithStepData<W, {}>>): void;
  (pattern: RegExp, handler: Handler<[string, string, string, string, string, string, string, string, string], WithStepData<W, {}>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string, string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string, string, string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string, string, string, string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string, string, string, string, string, string], WithStepData<W, O>>): void;
  <const O extends StepOptions>(pattern: RegExp, options: O & CheckStepOptions<O, TableNames, DocNames>, handler: Handler<[string, string, string, string, string, string, string, string, string], WithStepData<W, O>>): void;
  (pattern: RegExp, handler: Handler<string[], WithStepData<W, {}>>): void;
  <const O extends StepOptions>(
    pattern: RegExp,
    options: O & CheckStepOptions<O, TableNames, DocNames>,
    handler: Handler<string[], WithStepData<W, O>>
  ): void;
  <const E extends string>(expression: CheckExpr<E, PM>, handler: Handler<ArgsOf<E, PM>, WithStepData<W, {}>>): void;
  <const E extends string, const O extends StepOptions>(
    expression: CheckExpr<E, PM>,
    options: O & CheckStepOptions<O, TableNames, DocNames>,
    handler: Handler<ArgsOf<E, PM>, WithStepData<W, O>>
  ): void;
}
export type HookKind =
  | 'BeforeRun' | 'AfterRun' | 'BeforeAll' | 'AfterAll' | 'BeforeFeature' | 'AfterFeature' | 'BeforeRule' | 'AfterRule'
  | 'Before' | 'After' | 'BeforeStep' | 'AfterStep';
/**
 * What a hook takes (D-100 6.2, 6.3). The name is an option, never a first argument: `Before({ name: "warm cache" }, fn)`.
 */
export interface HookOptions {
  /** Names the hook in failures, timeouts, hook events, the Messages stream's `hook.name` and the report. Not empty. */
  readonly name?: string;
  readonly tags?: string;
  readonly order?: number;
  /**
   * How long the hook may run: milliseconds, or a duration string such as `'5s'`. A hook that overruns fails as one that
   * threw, and its `signal` aborts. Without it the hook has no limit of its own.
   */
  readonly timeout?: number | DurationString;
}
/**
 * Checks a hook's options key by key after inference, as `CheckStepOptions` does a step's (D-104): a key that is not a
 * hook option is an error that names the four, in a literal and in a variable or a spread too.
 */
export type CheckHookOptions<O> = {
  [K in keyof O]: K extends keyof HookOptions ? O[K] : { readonly error: `'${K & string}' is not a hook option: the options are name, tags, order and timeout` };
};
export interface HookFn<W> {
  (handler: (this: W, world: W) => unknown): void;
  <const O extends HookOptions>(options: O & CheckHookOptions<O>, handler: (this: W, world: W) => unknown): void;
}

// ---- step packs (E8, D-75, D-83)
/** What a distributed pack needs from the node it is attached to: a partial world, and parameter types by value. */
export interface Requires {
  readonly world?: object;
  readonly parameterTypes?: readonly ParameterType[];
}
export declare const NEED: unique symbol;
export interface Need<T> { readonly [NEED]: T }

/**
 * A pack: steps plus what they need. `W` and `PM` are what the pack needs of a node (the check reads them); `H` is the
 * pack's private state as handles (D-83). The state is not part of what a node is: attaching a pack adds nothing to a
 * node's world, its fixtures or its parameter types.
 */
export interface StepPack<N extends string = string, W = unknown, PM = unknown, H = {}> {
  readonly kind: 'stepPack';
  readonly name: N;
  readonly '~needs': { readonly world: W; readonly params: PM };
  /**
   * The pack's slots, read-only: `orderSteps.state.order.get()` and `.has()`. Only a step or hook that has the pack on
   * its chain can use them. Writing is for the pack's own steps, through `state` in the register callback.
   */
  readonly state: ReadOnlyHandles<H>;
}
/** A pack's handles without `set`: what code outside the pack holds. */
export type ReadOnlyHandles<H> = { readonly [K in keyof H]: H[K] extends StateHandle<infer T> ? ReadHandle<T> : never };
export interface ReadHandle<T> { get(): T; has(): boolean }
export type AnyPack = StepPack<string, any, any, any>;
export interface PackSteps<W, PM, H = {}, TableNames extends string = string, DocNames extends string = string> {
  readonly Given: StepFn<PM, W, TableNames, DocNames>;
  readonly When: StepFn<PM, W, TableNames, DocNames>;
  readonly Then: StepFn<PM, W, TableNames, DocNames>;
  /** The pack's private slots: the same handles as on the pack, for its own steps. */
  readonly state: H;
}

/** The need as the pack's own type: `need<{ http: HttpClient }>()` is `{ http: HttpClient }`. */
export type PackNeedOf<R extends Requires> = R['world'] extends Need<infer T> ? T : {};
/** What a pack's handlers see: what it asked for, and the built-ins that every world has. `state` is not one of them. */
export type PackWorldOf<R extends Requires> = PackNeedOf<R> & PackBuiltIns & { readonly ready: PackReady<PackNeedOf<R>> };
/** The fixtures a pack asked for, by name: those at the top of its need and those under `app`. */
export type PackFixtures<N> = Omit<N, Reserved> & (N extends { readonly app: infer A } ? A : {});
/** `ready(name)` in a pack's step: the awaited read (D-106) of a fixture the pack asked for. */
export type PackReady<N> = <K extends keyof PackFixtures<N> & string>(name: K) => Promise<PackFixtures<N>[K]>;
export type PackBuiltIns = {
  readonly log: Logger;
  readonly signal: Signal;
  readonly cleanup: Cleanup;
  readonly ensure: Ensure<{}, {}>;
  readonly is: Is<{}>;
  readonly feature: FeatureInfo;
  readonly scenario: ScenarioInfo;
  readonly attach: (name: string, data: unknown, options?: AttachOptions) => void;
  readonly skip: (reason: string) => never;
  readonly step: StepInfo;
};
export type PackParamsOf<R extends Requires> = BuiltIns & (R['parameterTypes'] extends readonly ParameterType[] ? NamedMap<R['parameterTypes']> : {});
/** `state: { order: slot<Order>() }` of a pack, as the handles a step reads and writes (E2's handles). */
export type PackStateOf<S> = { readonly [K in keyof S]: StateHandle<S[K] extends SlotLike ? S[K]['~slot'] : never> };

/** Which of the pack's needs the node cannot provide, as text. Empty when it can provide them all. */
export type MissingKeys<Need, Have, Prefix extends string = ''> = {
  [K in keyof Need & string]: K extends keyof Have
    ? ([Have[K]] extends [Need[K]] ? never
        : Need[K] extends object ? (Have[K] extends object ? MissingKeys<Need[K], Have[K], `${Prefix}${K}.`> | never : `${Prefix}${K}`) : `${Prefix}${K}`)
    : `${Prefix}${K}`;
}[keyof Need & string];
export type MissingParams<Need, Have> = { [K in keyof Need & string]: K extends keyof Have ? ([Have[K]] extends [Need[K]] ? never : K) : K }[keyof Need & string];
export type PackNeeds<Pk> = Pk extends StepPack<any, infer W, infer PM, any> ? [W, PM] : never;
export type UnionToIntersection<U> = (U extends unknown ? (k: U) => void : never) extends (k: infer I) => void ? I : never;
export type LastOf<U> = UnionToIntersection<U extends unknown ? () => U : never> extends () => infer R ? R : never;
/** A union of names as one string, 'a, b, c' (the order is the compiler's), so the message names every missing piece at once. */
export type Join<U, L = LastOf<U>> = [U] extends [never] ? '' : [Exclude<U, L>] extends [never] ? `${L & string}` : `${Join<Exclude<U, L>>}, ${L & string}`;
/**
 * What an anchored pack needs of a node below its anchor: the anchor's world without `ensure` and `is`. Matchers and facets
 * are only ever added down a branch, so a node below has every one its anchor has; `ensure` and `is` are compared member
 * by member at every attachment and cost most of the type budget. The pack's handlers still see the anchor's whole world.
 */
export type AnchorNeed<S extends Spec> = { [K in keyof StepWorld<S> as K extends 'ensure' | 'is' | 'ready' ? never : K]: StepWorld<S>[K] };
export type CheckPack<S extends Spec, Pk> =
  Pk extends StepPack<infer N, infer W, infer PM, any>
    ? [MissingKeys<W, StepWorld<S>> | MissingParams<Omit<PM, keyof BuiltIns>, ParamMap<S>>] extends [never]
      ? Pk
      : `step pack ${N} needs ${Join<MissingKeys<W, StepWorld<S>> | MissingParams<Omit<PM, keyof BuiltIns>, ParamMap<S>>>}, which this node does not provide`
    : never;
export type CheckPacks<S extends Spec, U extends readonly unknown[]> = { [I in keyof U]: CheckPack<S, U[I]> };
// ============================================================== 7. nodes
export type NodeKind = 'root' | 'group' | 'module';

export interface NodeBase<K extends NodeKind, S extends Spec> {
  readonly kind: K;
  readonly name: string;
  /** 'root', 'back-office' or 'back-office/refunds': the node id of project-model.md. */
  readonly path: string;
  readonly '~spec': S;
  readonly decl: NodeDecl<K, S>;
  // E6: step files import these from their node's alias; destructuring them is the intended use.
  readonly Given: StepFn<ParamMap<S>, StepWorld<S>, keyof S['tables'] & string, keyof S['docs'] & string>;
  readonly When: StepFn<ParamMap<S>, StepWorld<S>, keyof S['tables'] & string, keyof S['docs'] & string>;
  readonly Then: StepFn<ParamMap<S>, StepWorld<S>, keyof S['tables'] & string, keyof S['docs'] & string>;
  /**
   * Declares a table for a step's `table` option (data-tables DT5): `tableOf({ drink: 'string', size: 'drinkSize', shots: 'int' })`.
   * A column's type is a parameter type of this node, by name, so a misspelt name is an error at the spec. A spec made
   * on an ancestor works in every descendant. `tableOf()` is a table of strings; `tableOf.schema(S)` validates each row.
   */
  readonly tableOf: TableOf<ParamMap<S>>;
  /** Declares a doc string for a step's `docString` option: `docStringOf()`, `docStringOf.json()`, `docStringOf.json(Schema)`. */
  readonly docStringOf: DocStringOf;
  readonly Before: HookFn<HookWorld<S, 'Before'>>;
  readonly After: HookFn<HookWorld<S, 'After'>>;
  readonly BeforeStep: HookFn<HookWorld<S, 'BeforeStep'>>;
  readonly AfterStep: HookFn<HookWorld<S, 'AfterStep'>>;
  readonly BeforeAll: HookFn<HookWorld<S, 'BeforeAll'>>;
  readonly AfterAll: HookFn<HookWorld<S, 'AfterAll'>>;
  readonly BeforeFeature: HookFn<HookWorld<S, 'BeforeFeature'>>;
  readonly AfterFeature: HookFn<HookWorld<S, 'AfterFeature'>>;
  readonly BeforeRule: HookFn<HookWorld<S, 'BeforeRule'>>;
  readonly AfterRule: HookFn<HookWorld<S, 'AfterRule'>>;
  readonly BeforeRun: HookFn<HookWorld<S, 'BeforeRun'>>;
  readonly AfterRun: HookFn<HookWorld<S, 'AfterRun'>>;
  /** E4, the D-15 experiment: the running step's world, for helpers. Throws outside a step. */
  readonly current: () => StepWorld<S>;
  /** E2: imported handles, with `.get()` and `.set()` (D-24). */
  readonly state: { readonly [K in keyof S['state']]: StateHandle<S['state'][K]> };
}
export interface StateHandle<T> { get(): T; set(value: T): void; has(): boolean }

export interface RootNode<S extends Spec> extends NodeBase<'root', S> { readonly group: NodeFn<S, 'group'> }
export interface GroupNode<S extends Spec> extends NodeBase<'group', S> { readonly module: NodeFn<S, 'module'> }
export interface ModuleNode<S extends Spec> extends NodeBase<'module', S> { readonly module: NodeFn<S, 'module'> }
export type AnyNode = NodeBase<NodeKind, any>;

export type NodeOf<Kd extends 'group' | 'module', S extends Spec> = Kd extends 'group' ? GroupNode<S> : ModuleNode<S>;

/**
 * What a fixture factory's world is typed from: the parent's spec plus this node's own env and its own state slots.
 * TypeScript infers a `fixture(...)` or `override(...)` call from the contextual type of the whole `fixtures` slot, and
 * can only do that for type parameters it already has a candidate for. `env` and `state` are plain values (`defineEnv`,
 * `slot<T>()`), so they are known before the `fixtures` method is typed; the other slots are not read here. A node without
 * its own env takes the second signature below (section 4 of the doc).
 *
 * A node that declares no `state` has no candidate for `CS`, and TypeScript stands in `never` for it while it infers the
 * `fixture(...)` calls. That `never` would make the whole spec non-inferrable (those calls would then be typed from the
 * bare `Spec`), so `Ctx` is a conditional: it turns that `never` into a node with no slots. It has to be a conditional
 * and not an argument, since an alias instantiated with that `never` is itself non-inferrable.
 */
export type Ctx<P extends Spec, CE, CS = {}> = [CS] extends [never] ? ExtendSpec<P, CE, {}, [], [], [], {}, {}, {}, []> : ExtendSpec<P, CE, CS, [], [], [], {}, {}, {}, []>;

/** Everything a node can declare. Every slot has its final type from day one (D-66). */
export interface NodeDef<P extends Spec, CE, CS, CP extends NamedList, CT extends NamedList, CD extends NamedList, CM, CA, F, U extends readonly AnyPack[]> {
  readonly state?: CS & NoStateConflicts<P['state'], CS>;
  readonly parameterTypes?: CP & NoNameConflicts<P['params'], CP>;
  readonly tableTypes?: CT & NoNameConflicts<P['tables'], CT>;
  readonly docStringTypes?: CD & NoNameConflicts<P['docs'], CD>;
  readonly assertions?: {
    readonly matchers?: CM & NoDups<P['matchers'], CM, 'matcher'>;
    readonly facets?: CA & NoFacetClashes<P['facets'], CA>;
    readonly mode?: 'hard' | 'soft';
  };
  /** D-31: a named requirement set from config, or keys of this node's env that must all be present. */
  readonly requires?: string | readonly (keyof MergeEnv<P['env'], CE> & string)[];
  /**
   * On Playwright, which of `page` and `context` the scenarios of this node and of the nodes below it are given (D-192);
   * `page` gives both. Playwright sets a test's fixtures up before it starts, so a node says what it needs. Ignored on other hosts.
   */
  readonly playwright?: readonly PlaywrightFixtureName[];
  /**
   * Write a method, `fixtures() { return {...}; }`. A function is checked after the node's env is inferred, and an
   * object literal is not: TypeScript resolves `override(...)` inside an object before it knows the env.
   */
  readonly fixtures?: (this: void, kit: FixtureKit<Ctx<P, CE, CS>>) => Unpending<F>;
  /** The packs. Their needs are checked by the `use` of {@link PackAndFixtureChecks}, which is intersected with this one. */
  readonly use?: U;
}

/**
 * The packs of `use` against a node's spec (D-75): each pack that needs what the node lacks becomes the message naming
 * every missing piece. The compiler reports it on the node's declaration, not the `use` line, because it does not
 * elaborate an error into the union {@link PackAndFixtureChecks} is.
 *
 * It cannot always be written there. A node with a `fixtures` method is checked twice. TypeScript first checks the call
 * without the method, which it can type only once the node's env is known, and `F` still stands at its default: the
 * node would look as if it provided no fixtures, and the pack's need would be reported missing before `F` is inferred
 * from the method (D-71). So while `F` is that default (the branded {@link FixturesPending}) the check says nothing, and the
 * check that counts is the second one. A `fixtures` method that returns a dictionary type (`Record<string, ...>`) is
 * not that default, however much its keys look like it, and its packs are checked against what it declares: nothing
 * but the keys it names. A node with no `fixtures` at all has no second check, and is checked at once.
 */
export type PackUse<P extends Spec, CE, CS, CP extends NamedList, CT extends NamedList, CD extends NamedList, CM, CA, F, U extends readonly AnyPack[]> =
  F extends { readonly [fixturesPending]: true } ? U : CheckPacks<ExtendSpec<P, CE, CS, CP, CT, CD, CM, CA, F, []>, U>;
/**
 * What a node says besides its slots, as a union of the two ways to declare fixtures: a `fixtures` method, checked
 * after `F` is inferred from it, or none, checked at once. It is a union, and not two signatures, because TypeScript
 * names only the last of more than three failing overloads, which would hide the message.
 */
export type PackAndFixtureChecks<P extends Spec, CE, CS, CP extends NamedList, CT extends NamedList, CD extends NamedList, CM, CA, F, U extends readonly AnyPack[]> =
  | (WithFixtures & FixtureChecks<P, Unlayered<F>> & LayerChecks<F> & { readonly use?: PackUse<P, CE, CS, CP, CT, CD, CM, CA, F, U> })
  | (WithoutFixtures & { readonly use?: CheckPacks<ExtendSpec<P, CE, CS, CP, CT, CD, CM, CA, {}, []>, U> });
/** A node that declares `fixtures` (a method), and so is checked once `F` is inferred from it. */
export type WithFixtures = { readonly fixtures: NonNullable<unknown> };
/** A node that declares none. */
export type WithoutFixtures = { readonly fixtures?: undefined };

/**
 * The message a node's `env` carries when it is a schema that was not extended from the parent's (a `defineEnv(...)`
 * of its own): the same advice as AM2521, which the same mistake is at load. It sits in the parent slot of the schema
 * the node accepts, `EnvSchema<..., P['env'] | EnvNotFromParent>`, because that is where such a schema differs from a
 * good one (its parent is `unknown`), so the compiler's last line says it: "Type 'unknown' is not assignable to type
 * '"AM2521: ..." | {...}'". A schema that was extended from the parent's still fits: its parent is `P['env']`.
 */
export type EnvNotFromParent = 'AM2521: this env is not built from its parent: write env: (parent) => ({ ... }), or extend the parent schema with parentEnv.extend((parent) => ({ ... }))';

export interface NodeFn<P extends Spec, Kd extends 'group' | 'module'> {
  /** A node with its own env. */
  <const N extends string, CE extends EnvShape, CS extends StateDecl = {}, const CP extends NamedList = [], const CT extends NamedList = [],
    const CD extends NamedList = [], CM extends MatcherDecl = {}, CA extends FacetDecl = {},
    F extends FixtureDecl<Ctx<P, CE, CS>> | Layered<any> = FixturesPending<Ctx<P, CE, CS>>, const U extends readonly AnyPack[] = []>(
    name: N,
    /** `env`: inline `(parent) => ({...})`, or a schema value extended from the parent's (env-module-aware 3.2, 3.3). */
    def: NodeDef<P, CE, CS, CP, CT, CD, CM, CA, F, U> & PackAndFixtureChecks<P, CE, CS, CP, CT, CD, CM, CA, F, U> & { readonly env: EnvDef<P['env'], CE> | EnvSchema<CE & EnvShape, P['env'] | EnvNotFromParent> }
  ): NodeOf<Kd, ExtendSpec<P, CE, CS, CP, CT, CD, CM, CA, F, U>>;
  /** A node that adds no env keys: it keeps every inherited one. */
  <const N extends string, CS extends StateDecl = {}, const CP extends NamedList = [], const CT extends NamedList = [],
    const CD extends NamedList = [], CM extends MatcherDecl = {}, CA extends FacetDecl = {},
    F extends FixtureDecl<Ctx<P, {}, CS>> | Layered<any> = FixturesPending<Ctx<P, {}, CS>>, const U extends readonly AnyPack[] = []>(
    name: N,
    def?: NodeDef<P, {}, CS, CP, CT, CD, CM, CA, F, U> & PackAndFixtureChecks<P, {}, CS, CP, CT, CD, CM, CA, F, U>
  ): NodeOf<Kd, ExtendSpec<P, {}, CS, CP, CT, CD, CM, CA, F, U>>;
}

/** The root: `defineSuite({...})` (T2). Its env is a schema value, since it extends nothing. */
export interface DefineSuite {
  <CE extends EnvShape, CS extends StateDecl = {}, const CP extends NamedList = [], const CT extends NamedList = [],
    const CD extends NamedList = [], CM extends MatcherDecl = {}, CA extends FacetDecl = {},
    F extends FixtureDecl<Ctx<EmptySpec, CE, CS>> | Layered<any> = FixturesPending<Ctx<EmptySpec, CE, CS>>, const U extends readonly AnyPack[] = []>(
    def: NodeDef<EmptySpec, CE, CS, CP, CT, CD, CM, CA, F, U> & PackAndFixtureChecks<EmptySpec, CE, CS, CP, CT, CD, CM, CA, F, U> & { readonly env: EnvSchema<CE> }
  ): RootNode<ExtendSpec<EmptySpec, CE, CS, CP, CT, CD, CM, CA, F, U>>;
  <CS extends StateDecl = {}, const CP extends NamedList = [], const CT extends NamedList = [],
    const CD extends NamedList = [], CM extends MatcherDecl = {}, CA extends FacetDecl = {},
    F extends FixtureDecl<Ctx<EmptySpec, {}, CS>> | Layered<any> = FixturesPending<Ctx<EmptySpec, {}, CS>>, const U extends readonly AnyPack[] = []>(
    def?: NodeDef<EmptySpec, {}, CS, CP, CT, CD, CM, CA, F, U> & PackAndFixtureChecks<EmptySpec, {}, CS, CP, CT, CD, CM, CA, F, U>
  ): RootNode<ExtendSpec<EmptySpec, {}, CS, CP, CT, CD, CM, CA, F, U>>;
}

// ============================================================== 8. what the collector reads (project-model.md 3.5)
/** Run-time record of a node's own declaration. Names and flags only: no values, no functions (3.3). */
export type ScopeOfFx<X> = X extends Fx<any, infer Sc> ? Sc : never;
export interface NodeDecl<K extends NodeKind, S extends Spec> {
  readonly kind: K;
  readonly name: string;
  readonly parent?: string;
  /** Every key the node sees (inherited and own): names and flags, never values (T7). `hasDefault` is runtime-only. */
  readonly env: { readonly [K in keyof S['env'] & string]: {
    /** No default and not optional: the type knows `optional` but not `default`, so this is runtime data. */
    readonly required: boolean;
    readonly secret: S['env'][K] extends { readonly '~env': { readonly secret: infer Sc } } ? Sc : never;
    readonly hasDefault: boolean;
  } };
  readonly own: {
    readonly env: readonly S['own']['env'][];
    readonly fixtures: { readonly [Key in S['own']['fixtures']]: {
      readonly space: Key extends keyof S['top'] ? 'top' : 'app';
      readonly scope: Key extends keyof S['top'] ? ScopeOfFx<S['top'][Key]> : Key extends keyof S['app'] ? ScopeOfFx<S['app'][Key]> : never;
      readonly override: Key extends S['own']['overrides'] ? true : false;
      /** Which layer of the node's `layers(...)` declares it, from 0; a node with one plain object has only layer 0 (D-81). */
      readonly layer: number;
    } };
    readonly state: { readonly [Key in S['own']['state']]: { readonly kind: 'slot' | 'response'; readonly phrase?: string } };
    readonly parameterTypes: readonly S['own']['parameterTypes'][];
    readonly tableTypes: readonly S['own']['tableTypes'][];
    readonly docStringTypes: readonly S['own']['docStringTypes'][];
    /** Every matcher the node has of its own: those it declares and those its package fixtures bring. */
    readonly matchers: readonly S['own']['matchers'][];
    readonly facets: readonly S['own']['facets'][];
    /**
     * What the node's package fixtures brought (D-101), by the fixture's key: the package, and the names added to `matchers` and
     * `facets` above. A fixture that added nothing, because the name was already there, is not listed.
     */
    readonly brought: { readonly [Fixture in string]?: { readonly from: string; readonly matchers: readonly string[]; readonly facets: readonly string[] } };
    readonly packs: readonly S['own']['packs'][];
    readonly requires?: string | readonly string[];
    readonly assertionMode: 'hard' | 'soft';
  };
}
