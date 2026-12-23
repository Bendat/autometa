/**
 * Core types for the dependency injection framework
 */

// Constructor type for classes
/** A class: something `new` makes a `T` from. */
export interface Constructor<T = object> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- constructors often declare specific dependency types; we need a permissive arg signature
  new (...args: any[]): T;
  /** The class's name, used in error messages. */
  name?: string;
  /** The class's prototype. */
  prototype?: T;
}

// Token type for symbolic references
/** A symbol that stands for a `T`. Make one with {@link createToken}. */
export type Token<T = object> = symbol & { __type?: T };

// Identifier can be a constructor, token, or string
/** What a registration is found by: a class, a token or a string. Bare `Identifier` is any of them, for any type. */
export type Identifier<T = unknown> = Constructor<T> | Token<T> | string;

// Scope definitions
/**
 * How long a resolved instance is kept, and by which container: a singleton by the one it is registered on, the
 * other cached scopes by the one that resolves it.
 */
export enum Scope {
  /** One instance per registration, shared with child containers, kept until its own container's `dispose()`. */
  SINGLETON = "singleton",
  /** A new instance on every resolve. */
  TRANSIENT = "transient",
  /**
   * One instance per resolving container until `dispose()`. Nothing ends a request by itself: use a child container per request.
   */
  REQUEST = "request",
  /** One instance per resolving container until `dispose()`. Use a child container per session. */
  SESSION = "session",
  /** One instance per resolving container until `dispose()`. Use a child container per scenario. */
  SCENARIO = "scenario",
}

// Registration options
/** What to set on a property: an identifier, or one with `lazy` to resolve it on first read. */
export type PropertyInjectionDescriptor =
  | Identifier
  | {
      readonly token: Identifier;
      readonly lazy?: boolean;
    };

/** The properties to set on a new instance, by property name. */
export type PropertyInjectionMap = {
  readonly [Key in string | number | symbol]?: PropertyInjectionDescriptor;
};

/** The options of a registration. */
export interface RegistrationOptions {
  /**
   * How long an instance is kept.
   * @defaultValue `Scope.TRANSIENT`; `Scope.SINGLETON` for `registerValue`
   */
  scope?: Scope;
  /**
   * Names `resolveByTag` finds the registration by.
   * @defaultValue `[]`
   */
  tags?: string[];
  /** Not read by the container: use `registerFactory` to register a factory. Default: unset. */
  factory?: boolean;
  /**
   * What to resolve and pass to the constructor, in order. Read by `registerClass` only.
   * @defaultValue `[]`
   */
  deps?: Identifier[];
  /** What to set on the new instance after constructing it. Read by `registerClass` only. Default: none. */
  props?: PropertyDep[] | PropertyInjectionMap;
}

// Binding types
/** A registered class. */
export interface ClassBinding<T = object> {
  /** Which kind of binding this is. */
  type: "class";
  /** The class to construct. */
  target: Constructor<T>;
  /** How long an instance is kept. */
  scope: Scope;
  /** Names `resolveByTag` finds it by. */
  tags: string[];
  /** Constructor arguments, in order. Default: none. */
  deps?: Identifier[];
  /** Properties set after construction. Default: none. */
  props?: PropertyDep[];
}

/** A registered value. */
export interface ValueBinding<T = object> {
  /** Which kind of binding this is. */
  type: "value";
  /** The value every resolve returns. */
  value: T;
  /** How long an instance is kept. */
  scope: Scope;
  /** Names `resolveByTag` finds it by. */
  tags: string[];
}

/** A registered factory. */
export interface FactoryBinding<T = object> {
  /** Which kind of binding this is. */
  type: "factory";
  /** Makes the instance; resolve its dependencies from the container it is given, so cycles are detected. */
  factory: (container: IContainer) => T;
  /** How long an instance is kept. */
  scope: Scope;
  /** Names `resolveByTag` finds it by. */
  tags: string[];
}

/** A token bound to a class or a factory. */
export interface TokenBinding<T = object> {
  /** Which kind of binding this is. */
  type: "token";
  /** The token. */
  token: Token<T>;
  /** A class to construct, or a function (one without a `prototype`, such as an arrow function) to call. */
  target: Constructor<T> | ((container: IContainer) => T);
  /** How long an instance is kept. */
  scope: Scope;
  /** Names `resolveByTag` finds it by. */
  tags: string[];
}

/** One registration of a container. */
export type Binding<T = object> =
  | ClassBinding<T>
  | ValueBinding<T>
  | FactoryBinding<T>
  | TokenBinding<T>;

// Resolution context for circular dependency detection
/** The state of one `resolve` call, carried by the errors it throws. */
export interface ResolutionContext {
  /** The identifiers being resolved, outermost first. */
  path: Set<Identifier>;
  /** How many are being resolved. */
  depth: number;
  /** The depth at which resolution gives up (50). */
  maxDepth: number;
}

// Container interface
/** What a container does; {@link Container} implements it. */
export interface IContainer {
  // Registration methods
  /** Registers a binding as given. */
  register<T>(
    identifier: Identifier<T>,
    binding: Partial<Binding<T>>
  ): IContainer;
  /** Registers a class under itself. */
  registerClass<T>(
    target: Constructor<T>,
    options?: RegistrationOptions
  ): IContainer;
  /** Registers a value. */
  registerValue<T>(
    identifier: Identifier<T>,
    value: T,
    options?: RegistrationOptions
  ): IContainer;
  /** Registers a function that makes the instance. */
  registerFactory<T>(
    identifier: Identifier<T>,
    factory: (container: IContainer) => T,
    options?: RegistrationOptions
  ): IContainer;
  /** Binds a token to a class or a factory. */
  registerToken<T>(
    token: Token<T>,
    target: Constructor<T> | ((container: IContainer) => T),
    options?: RegistrationOptions
  ): IContainer;

  // Resolution methods
  /** The instance for an identifier; throws when it cannot be made. */
  resolve<T>(identifier: Identifier<T>): T;
  /** Every instance registered under an identifier or tag, this container's first. */
  resolveAll<T>(identifier: Identifier<T>): T[];
  /** Like `resolve`, but `undefined` instead of throwing. */
  tryResolve<T>(identifier: Identifier<T>): T | undefined;

  // Introspection
  /** Whether this container or a parent has a registration. */
  isRegistered<T>(identifier: Identifier<T>): boolean;
  /** The registration, from this container or a parent. */
  getBinding<T>(identifier: Identifier<T>): Binding<T> | undefined;

  // Container hierarchy
  /** A container that falls back to this one for registrations. */
  createChild(): IContainer;
  /** The container this one is a child of. Default: none. */
  parent?: IContainer;

  // Lifecycle
  /** Disposes the children and the singletons, then drops every registration. */
  dispose(): Promise<void>;

  // Tagged resolution
  /** Every instance whose registration carries the tag, this container's first. */
  resolveByTag<T>(tag: string): T[];
}

// Dependency injection errors
/** The base of the container's own errors. */
export class DependencyInjectionError extends Error {
  constructor(
    message: string,
    /** The identifier that failed, when the error is about one. Default: absent. */
    public readonly identifier?: Identifier,
    /** The resolution in progress, on a circular dependency. Default: absent. */
    public readonly context?: ResolutionContext
  ) {
    super(message);
    this.name = "DependencyInjectionError";
  }
}

/** Thrown when an identifier depends on itself; the message shows the path. */
export class CircularDependencyError extends DependencyInjectionError {
  constructor(identifier: Identifier, context: ResolutionContext) {
    const identifierName = getIdentifierName(identifier);
    const pathNames = [...context.path].map(getIdentifierName);
    const path = pathNames.join(" -> ");

    super(
      `Circular dependency detected: ${path} -> ${identifierName}`,
      identifier,
      context
    );
    this.name = "CircularDependencyError";
  }
}

/** Thrown when nothing is registered for an identifier. */
export class UnregisteredDependencyError extends DependencyInjectionError {
  constructor(identifier: Identifier) {
    const name = getIdentifierName(identifier);

    super(`No registration found for identifier: ${name}`, identifier);
    this.name = "UnregisteredDependencyError";
  }
}

// Helper function to get identifier name
/**
 * The name of an identifier as error messages write it.
 *
 * @example
 * ```ts
 * import { getIdentifierName } from "@autometa/injection";
 *
 * class Till {}
 * getIdentifierName(Till); // "Till"
 * ```
 */
export function getIdentifierName(identifier: Identifier): string {
  if (typeof identifier === "string") {
    return identifier;
  }
  if (typeof identifier === "symbol") {
    return identifier.toString();
  }
  return identifier.name || "anonymous";
}

// Helper to create tokens
/**
 * A new, unique token. `description` shows in error messages.
 *
 * @example
 * ```ts
 * import { createContainer, createToken } from "@autometa/injection";
 *
 * const Currency = createToken<string>("currency");
 * const container = createContainer().registerValue(Currency, "EUR");
 * const currency: string = container.resolve(Currency);
 * ```
 */
export function createToken<T>(description?: string): Token<T> {
  return Symbol(description) as Token<T>;
}

/** One property to set on a new instance. */
export interface PropertyDep {
  /** The property's name. */
  property: string | symbol;
  /** What to resolve for it. */
  token: Identifier;
  /** Resolve on first read instead of at construction. Default: false. */
  lazy?: boolean;
}
