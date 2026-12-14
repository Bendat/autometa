// The types of an env declaration (env-module-aware.md section 4). Nothing here exists at run time: every export is a type.
//
// A variable is `EnvVar<Out, Optional, Secret>`: the parsed type, whether it may be absent, and whether it is secret.
// Whether a key is required and whether it has a default is runtime metadata (D-78): the type a step sees is the same.

/** Type-only brand of a refinement: the handle a child node receives for an inherited key. */
export declare const REFINED: unique symbol;
/** Type-only brand of a schema: the env it was extended from, so wiring a schema made for another node is an error. */
export declare const PARENT: unique symbol;

export type Flat<T> = { [K in keyof T]: T[K] } & {};

/**
 * A value as a step sees it: resolved env values are frozen all the way down, so the type says so. A list is a
 * `readonly` array, an object has `readonly` fields, and `env.LIST.push(x)` is a compile error, not a `TypeError` at run time.
 */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** A declared variable. `~env` is the phantom that carries its type; `meta` is what the collector reads (names and flags, never values). */
export interface EnvVar<Out, Opt extends boolean = false, Sec extends boolean = false> {
  readonly '~env': { readonly out: Out; readonly optional: Opt; readonly secret: Sec };
  readonly meta: { readonly optional: boolean; readonly secret: boolean; readonly hasDefault: boolean };
  /** The key may be absent: the value is `undefined`. */
  optional(): EnvVar<Out, true, Sec>;
  /** What the key is when nothing sets it. A string is parsed like a value from a file (`'30s'` for a duration). */
  default(value: Out | string): EnvVar<Out, false, Sec>;
  /** The key must be set, with no default. */
  required(): EnvVar<Out, false, Sec>;
  /** The value is redacted wherever Autometa prints or serializes. */
  secret(): EnvVar<Out, Opt, true>;
  /** The parsed value must also satisfy a guard, and takes the guard's narrower type. */
  narrow<O2 extends Out>(check: (v: Out) => v is O2): EnvVar<O2, Opt, Sec>;
}

/** What the parent handle returns: a refinement. Nothing here can widen the type or undo `secret()`. */
export interface Refined<Out, Opt extends boolean, Sec extends boolean> {
  readonly [REFINED]: true;
  readonly '~env': { readonly out: Out; readonly optional: Opt; readonly secret: Sec };
  default(value: Out | string): Refined<Out, false, Sec>;
  required(): Refined<Out, false, Sec>;
  secret(): Refined<Out, Opt, true>;
  narrow<O2 extends Out>(check: (v: Out) => v is O2): Refined<O2, Opt, Sec>;
}

export type EnvLike = { readonly '~env': { readonly out: any; readonly optional: boolean; readonly secret: boolean } };
export type EnvShape = Record<string, EnvLike>;

export type EnvValue<V extends EnvLike> = V['~env']['optional'] extends true ? V['~env']['out'] | undefined : V['~env']['out'];
/** The values a step sees: `InferEnv<typeof schema>`'s keys, each parsed. */
export type InferEnv<S> = { readonly [K in keyof S]: S[K] extends EnvLike ? EnvValue<S[K]> : never };

export type ParentHandle<P> = {
  readonly [K in keyof P]: P[K] extends EnvLike
    ? Refined<P[K]['~env']['out'], P[K]['~env']['optional'], P[K]['~env']['secret']> : never;
};
export type EnvConflict<K extends string> =
  `env key ${K} is inherited: refine it with parent.${K}.required(), .default(), .narrow() or .secret()`;
export type NoEnvConflicts<P, C> = {
  [K in keyof C]: K extends keyof P ? (C[K] extends { readonly [REFINED]: true } ? C[K] : EnvConflict<K & string>) : C[K];
};
export type EnvDef<P, C> = (parent: ParentHandle<P>) => C & NoEnvConflicts<P, C>;
export type MergeEnv<P, C> = Flat<Omit<P, keyof C> & C>;

/** A schema value: the root's, a code-first file's, or a generated module (D-31). */
export interface EnvSchema<S extends EnvShape, Parent = unknown> {
  readonly [PARENT]?: Parent;
  readonly shape: S;
  extend<C extends EnvShape = {}>(def: EnvDef<S, C>): EnvSchema<MergeEnv<S, C>, S>;
}

/** The type of the values a schema or a node's env resolves to: `EnvOf<typeof backOfficeEnv>`. */
export type EnvOf<X> = X extends EnvSchema<infer S, any> ? InferEnv<S> : never;

/** A Standard Schema v1, written out so `e.json` and `e.from` take zod, valibot, ArkType and others without depending on them. */
export interface StandardSchemaLike<Out = unknown> {
  readonly '~standard': {
    readonly version: 1;
    readonly validate: (value: unknown) => { readonly value: Out; readonly issues?: undefined } | { readonly issues: ReadonlyArray<{ readonly message: string }> } | Promise<unknown>;
    readonly types?: { readonly input: unknown; readonly output: Out } | undefined;
  };
}
