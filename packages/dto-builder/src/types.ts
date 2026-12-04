import type { ArrayElement, Constructor } from "@autometa/types";

export type { ArrayElement } from "@autometa/types";

export type DefaultSupplier<T> = () => T;

export type DefaultsRecord<T> = Partial<{
  [K in keyof T]: DefaultSupplier<T[K]>;
}>;

export type DefaultDefinition<T> = T | DefaultSupplier<T>;

export type DefaultsInput<T> = Partial<{
  [K in keyof T]: DefaultDefinition<T[K]>;
}>;

export type Validator<T> = (value: T) => void | Promise<void>;

export interface BuildOptions {
  skipValidation?: boolean;
}

export type MaybePromise<T> = T | Promise<T>;

export interface InterfaceBuilderOptions<T> {
  defaults?: DefaultsInput<T>;
  validator?: Validator<T>;
}

export type ClassBuilderOptions<T> = InterfaceBuilderOptions<T>;

export type ClassConstructor<T> = Constructor<T>;

export type ArrayKeys<T> = {
  [K in keyof T]-?: NonNullable<T[K]> extends Array<unknown> ? K : never;
}[keyof T];

export type ObjectKeys<T> = {
  [K in keyof T]-?: IsPlainObjectType<NonNullable<T[K]>> extends true ? K : never;
}[keyof T];

type IsPlainObjectType<T> = T extends object
  ? T extends Array<unknown>
    ? false
    : T extends (...args: never[]) => unknown
    ? false
    : true
  : false;

export interface ArrayEditor<T> {
  append(value: T): ArrayEditor<T>;
  prepend(value: T): ArrayEditor<T>;
  insert(index: number, value: T): ArrayEditor<T>;
  set(index: number, value: T): ArrayEditor<T>;
  update(index: number, updater: (value: T) => T): ArrayEditor<T>;
  remove(predicate: (value: T, index: number, array: T[]) => boolean): ArrayEditor<T>;
  replace(values: T[]): ArrayEditor<T>;
  clear(): ArrayEditor<T>;
  map(mapper: (value: T, index: number, array: T[]) => T): ArrayEditor<T>;
  sort(compareFn?: (a: T, b: T) => number): ArrayEditor<T>;
  toArray(): T[];
}

export type ArrayEditorCallback<T> = (editor: ArrayEditor<T>) => void;

export type NestedBuilderCallback<T> = (builder: BuilderInstance<T>) => BuilderInstance<T> | void;

type ObjectCallbackParam<T, K extends keyof T> = IsPlainObjectType<NonNullable<T[K]>> extends true
  ? NestedBuilderCallback<NonNullable<T[K]>>
  : never;

type ArrayCallbackParam<T, K extends keyof T> = NonNullable<T[K]> extends Array<infer Element>
  ? ArrayEditorCallback<Element>
  : never;

type CallbackSetterOverloads<T, K extends keyof T, Methods> = (ArrayCallbackParam<T, K> extends never
  ? unknown
  : (configure: ArrayCallbackParam<T, K>) => BuilderInstance<T, Methods>) &
  (ObjectCallbackParam<T, K> extends never
    ? unknown
    : (configure: ObjectCallbackParam<T, K>) => BuilderInstance<T, Methods>);

type FluentSetter<T, K extends keyof T, Methods> = ((
  value: T[K]
) => BuilderInstance<T, Methods>) &
  CallbackSetterOverloads<T, K, Methods>;

export interface BaseBuilderInstance<T, Self> {
  set<K extends keyof T>(key: K, value: T[K]): Self;
  update<K extends keyof T>(key: K, updater: (value: T[K] | undefined) => T[K]): Self;
  append<K extends ArrayKeys<T>>(key: K, value: ArrayElement<T[K]>): Self;
  append(key: string, value: unknown): Self;
  merge<K extends ObjectKeys<T>>(key: K, value: Partial<T[K]>): Self;
  assign<K extends keyof T>(key: K, value: T[K]): Self;
  assign(key: string, value: unknown): Self;
  attach<K extends keyof T>(key: K, subProperty: string, value: unknown): Self;
  attach(key: string, subProperty: string, value: unknown): Self;
  get<K extends keyof T>(key: K): T[K] | undefined;
  derive(): Self;
  /**
   * Builds the object. Returns a promise when a validator is asynchronous, so
   * the result must be awaited unless the builder is known to be synchronous
   * (see {@link BaseBuilderInstance.buildSync}).
   */
  build(options?: BuildOptions): MaybePromise<T>;
  /**
   * Synchronous counterpart of `build`. Returns `T` directly and throws a
   * `TypeError` when a default factory or validator turns out to be
   * asynchronous (it returned a promise), instead of silently returning one.
   */
  buildSync(options?: BuildOptions): T;
}

/**
 * `Methods` is the record of custom methods added through `extend({ methods })`.
 * It is threaded through every fluent return type so chained calls keep those
 * methods available without casts.
 */
export type FluentProperty<T, K extends keyof T, Methods = unknown> = FluentSetter<T, K, Methods> &
  (() => T[K]) & { readonly value: T[K] | undefined };

/**
 * Custom methods that return a builder (for example `return this.name(...)`)
 * are retyped to return the full builder, so the chain keeps every custom method.
 */
type ChainableMethods<T, Methods> = {
  [K in keyof Methods]: Methods[K] extends (...args: infer Args) => infer Result
    ? [Result] extends [BaseBuilderInstance<T, unknown>]
      ? (...args: Args) => BuilderInstance<T, Methods>
      : Methods[K]
    : Methods[K];
};

export type BuilderInstance<T, Methods = unknown> = BaseBuilderInstance<
  T,
  BuilderInstance<T, Methods>
> & {
  [K in keyof T]-?: FluentProperty<T, K, Methods>;
} & ([Methods] extends [EmptyMethods] ? unknown : ChainableMethods<T, Methods>);

export type BuilderFactoryMethods = Record<PropertyKey, unknown>;

type EmptyMethods = Record<PropertyKey, never>;

export type MergeMethods<A, B> = [B] extends [EmptyMethods]
  ? A
  : [A] extends [EmptyMethods]
    ? B
    : A & B;

export type ExtendBuilderFactoryOptions<
  T,
  Methods extends BuilderFactoryMethods = EmptyMethods,
  ExistingMethods = unknown
> = InterfaceBuilderOptions<T> & {
  /**
   * Custom builder methods. Inside a method, `this` is the builder including
   * any methods registered by earlier `extend()` calls.
   */
  readonly methods?: Methods & ThisType<BuilderInstance<T, ExistingMethods>>;
};

export interface BuilderFactory<T, Methods extends BuilderFactoryMethods = EmptyMethods> {
  create(initial?: Partial<T>): BuilderInstance<T, Methods>;
  fromRaw(raw: Partial<T>): BuilderInstance<T, Methods>;
  default(options?: BuildOptions): MaybePromise<T>;
  /**
   * Synchronous counterpart of `default`. Throws if a default factory or
   * validator is asynchronous.
   */
  defaultSync(options?: BuildOptions): T;
  extend(
    options?: InterfaceBuilderOptions<T> & { readonly methods?: undefined }
  ): BuilderFactory<T, Methods>;
  extend<MoreMethods extends BuilderFactoryMethods>(
    options: ExtendBuilderFactoryOptions<T, MoreMethods, Methods> & {
      readonly methods: MoreMethods;
    }
  ): BuilderFactory<T, MergeMethods<Methods, MoreMethods>>;
}
