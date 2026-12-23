/**
 * Core container implementation for dependency injection
 */

import {
  IContainer,
  Identifier,
  Constructor,
  Token,
  Binding,
  ClassBinding,
  ValueBinding,
  FactoryBinding,
  TokenBinding,
  Scope,
  RegistrationOptions,
  PropertyDep,
  PropertyInjectionDescriptor,
  PropertyInjectionMap,
  ResolutionContext,
  CircularDependencyError,
  UnregisteredDependencyError,
} from "./types";

/**
 * A dependency injection container. Constructor dependencies are declared as a `deps` list, resolved in order and
 * passed to `new`; no reflection or decorators are needed. A child falls back to its parent for registrations. A
 * singleton lives in the container it is registered on; other cached scopes are kept by the resolving container.
 *
 * @example
 * ```ts
 * import { Container, Scope } from "@autometa/injection";
 *
 * class Till {}
 * class Barista {
 *   constructor(readonly till: Till) {}
 * }
 *
 * const container = new Container();
 * container.registerClass(Till, { scope: Scope.SINGLETON });
 * container.registerClass(Barista, { deps: [Till] });
 * const barista = container.resolve(Barista);
 * ```
 */
export class Container implements IContainer {
  private readonly bindings = new Map<Identifier, Binding>();
  private readonly instances = new Map<Identifier, unknown>();
  private readonly scopedInstances = new Map<
    string,
    Map<Identifier, unknown>
  >();
  private readonly children = new Set<Container>();
  /** The container this one is a child of. Default: none. */
  public readonly parent?: IContainer;

  constructor(parent?: IContainer) {
    if (parent !== undefined) {
      this.parent = parent;
    }
  }

  // Registration methods
  /**
   * Registers a binding as given, replacing any for the identifier. Default scope: transient, with no tags.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.register("menu", { type: "value", value: ["flat white"] });
   * ```
   */
  register<T>(
    identifier: Identifier<T>,
    binding: Partial<Binding<T>>
  ): IContainer {
    const fullBinding: Binding<T> = {
      scope: Scope.TRANSIENT,
      tags: [],
      ...binding,
    } as Binding<T>;

    this.bindings.set(identifier as Identifier, fullBinding as Binding);
    return this;
  }

  /**
   * Registers a class under itself. `deps` are resolved in order and passed to the constructor; `props` are set
   * afterwards. Transient unless `scope` says otherwise.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * class Till {}
   * class Barista {
   *   constructor(readonly till: Till) {}
   * }
   * container.registerClass(Till).registerClass(Barista, { deps: [Till] });
   * ```
   */
  registerClass<T>(
    target: Constructor<T>,
    options: RegistrationOptions = {}
  ): IContainer {
    const propertyDeps = this.normalizePropertyOptions(options.props);
    const binding: ClassBinding<T> = {
      type: "class",
      target,
      scope: options.scope || Scope.TRANSIENT,
      tags: options.tags || [],
      deps: options.deps || [],
      ...(propertyDeps.length > 0 ? { props: propertyDeps } : {}),
    };

    this.bindings.set(target as Identifier, binding as Binding);
    return this;
  }

  /**
   * Registers a value that every resolve returns.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.registerValue("currency", "EUR", { tags: ["settings"] });
   * ```
   */
  registerValue<T>(
    identifier: Identifier<T>,
    value: T,
    options: RegistrationOptions = {}
  ): IContainer {
    const binding: ValueBinding<T> = {
      type: "value",
      value,
      scope: options.scope || Scope.SINGLETON,
      tags: options.tags || [],
    };

    this.bindings.set(identifier as Identifier, binding as Binding);
    return this;
  }

  /**
   * Registers a function that makes the instance. Transient unless `scope` says otherwise. Resolve dependencies
   * from the container it is given, so cycles are detected.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.registerValue("price", 3);
   * container.registerFactory("total", (within) => within.resolve<number>("price") * 2);
   * ```
   */
  registerFactory<T>(
    identifier: Identifier<T>,
    factory: (container: IContainer) => T,
    options: RegistrationOptions = {}
  ): IContainer {
    const binding: FactoryBinding<T> = {
      type: "factory",
      factory,
      scope: options.scope || Scope.TRANSIENT,
      tags: options.tags || [],
    };

    this.bindings.set(identifier as Identifier, binding as Binding);
    return this;
  }

  /**
   * Binds a token to a class or a factory. A function with a `prototype` is treated as a class (which then needs
   * its own `registerClass`), so write a factory as an arrow function.
   *
   * @example
   * ```ts
   * import { Container, createToken } from "@autometa/injection";
   *
   * const container = new Container();
   * const Greeting = createToken<string>("greeting");
   * container.registerToken(Greeting, () => "good morning");
   * ```
   */
  registerToken<T>(
    token: Token<T>,
    target: Constructor<T> | ((container: IContainer) => T),
    options: RegistrationOptions = {}
  ): IContainer {
    const binding: TokenBinding<T> = {
      type: "token",
      token,
      target,
      scope: options.scope || Scope.TRANSIENT,
      tags: options.tags || [],
    };

    this.bindings.set(token as Identifier, binding as Binding);
    return this;
  }

  // Resolution methods
  /**
   * The instance for an identifier, from this container's registration or a parent's. A parent's singleton is the
   * parent's instance, built from what the parent can see. Throws `UnregisteredDependencyError` when there is no
   * registration and `CircularDependencyError` when it depends on itself.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.registerValue("currency", "EUR");
   * const currency = container.resolve<string>("currency");
   * ```
   */
  resolve<T>(identifier: Identifier<T>): T {
    const context: ResolutionContext = {
      path: new Set(),
      depth: 0,
      maxDepth: 50,
    };

    return this.resolveWithContext(identifier as Identifier, context) as T;
  }

  /**
   * The instances of this identifier's registration and, for a string, of every registration tagged with it, then
   * the parent's. One that fails to resolve is left out.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.registerValue("flat white", 3, { tags: ["price"] });
   * const prices = container.resolveAll<number>("price");
   * ```
   */
  resolveAll<T>(identifier: Identifier<T>): T[] {
    const results: T[] = [];

    // Collect from this container
    for (const [key, binding] of this.bindings.entries()) {
      if (
        this.identifierMatches(key, identifier as Identifier) ||
        this.bindingHasMatchingTag(binding, identifier as Identifier)
      ) {
        try {
          const instance = this.resolve(key as Identifier<T>);
          results.push(instance);
        } catch {
          // Skip failed resolutions
        }
      }
    }

    // Collect from parent
    if (this.parent) {
      results.push(...this.parent.resolveAll(identifier));
    }

    return results;
  }

  /**
   * Like `resolve`, but any failure, a circular dependency included, gives `undefined`.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * const till = container.tryResolve<string>("till");
   * ```
   */
  tryResolve<T>(identifier: Identifier<T>): T | undefined {
    try {
      return this.resolve(identifier);
    } catch {
      return undefined;
    }
  }

  // Introspection
  /**
   * Whether this container or a parent has a registration for the identifier.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.isRegistered("till"); // false
   * ```
   */
  isRegistered<T>(identifier: Identifier<T>): boolean {
    return (
      this.bindings.has(identifier as Identifier) ||
      (this.parent?.isRegistered(identifier) ?? false)
    );
  }

  /**
   * The registration for the identifier, from this container or a parent.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * const scope = container.getBinding("till")?.scope;
   * ```
   */
  getBinding<T>(identifier: Identifier<T>): Binding<T> | undefined {
    const binding = this.bindings.get(identifier as Identifier) as
      | Binding<T>
      | undefined;
    return binding || this.parent?.getBinding(identifier);
  }

  // Container hierarchy
  /**
   * A new container that falls back to this one for registrations, and is disposed with it. A singleton registered
   * here or above is shared with the child: it is built by, and from the registrations of, the container that
   * registers it, so what the child registers does not reach into it. The child keeps its own instances of the
   * other cached scopes and of its own singletons.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * const perScenario = container.createChild();
   * ```
   */
  createChild(): IContainer {
    const child = new Container(this);
    this.children.add(child);
    return child;
  }

  // Tagged resolution
  /**
   * The instances of every registration carrying the tag, this container's first, then the parent's. One that
   * fails to resolve is left out.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * container.registerValue("flat white", 3, { tags: ["price"] });
   * const prices = container.resolveByTag<number>("price");
   * ```
   */
  resolveByTag<T>(tag: string): T[] {
    const results: T[] = [];

    for (const [identifier, binding] of this.bindings.entries()) {
      if (binding.tags.includes(tag)) {
        try {
          const instance = this.resolve(identifier as Identifier<T>);
          results.push(instance);
        } catch {
          // Skip failed resolutions
        }
      }
    }

    if (this.parent) {
      results.push(...this.parent.resolveByTag<T>(tag));
    }

    return results;
  }

  // Lifecycle
  /**
   * Disposes the children, calls `dispose()` on this container's own cached singletons that have one, then drops
   * every instance and registration. A parent's singletons are left to the parent, and other scoped instances are
   * dropped without being disposed.
   *
   * @example
   * ```ts
   * import { Container } from "@autometa/injection";
   *
   * const container = new Container();
   * await container.dispose();
   * ```
   */
  async dispose(): Promise<void> {
    // Dispose children first
    await Promise.all([...this.children].map((child) => child.dispose()));
    this.children.clear();

    // Dispose instances that implement disposal
    for (const instance of this.instances.values()) {
      if (instance && typeof instance === "object" && "dispose" in instance) {
        const disposable = instance as { dispose(): Promise<void> | void };
        await disposable.dispose();
      }
    }

    // Clear all caches
    this.instances.clear();
    this.scopedInstances.clear();
    this.bindings.clear();
  }

  // Private resolution implementation
  private resolveWithContext<T>(
    identifier: Identifier,
    context: ResolutionContext
  ): T {
    // Check for circular dependencies
    if (context.path.has(identifier)) {
      throw new CircularDependencyError(identifier, context);
    }

    if (context.depth >= context.maxDepth) {
      throw new Error(
        `Maximum resolution depth exceeded (${context.maxDepth})`
      );
    }

    // Get binding first to check scope
    const owner = this.findOwner(identifier);
    const binding = owner?.bindings.get(identifier);
    if (!owner || !binding) {
      throw new UnregisteredDependencyError(identifier);
    }

    // A singleton is resolved where it is registered. That container only looks upwards, so nothing on this path
    // can be part of a cycle there, even an identifier registered again below it: the path starts afresh.
    if (binding.scope === Scope.SINGLETON && owner !== this) {
      return owner.resolveWithContext<T>(identifier, {
        ...context,
        path: new Set(),
      });
    }

    // Check for cached instances based on scope
    if (binding.scope === Scope.SINGLETON && this.instances.has(identifier)) {
      return this.instances.get(identifier) as T;
    }

    // Check scoped cache for other scopes
    const scopedCache = this.getScopedCache(binding.scope);
    if (scopedCache?.has(identifier)) {
      return scopedCache.get(identifier) as T;
    }

    // Add to resolution path
    context.path.add(identifier);
    context.depth++;

    try {
      // Create instance
      const instance = this.createInstance(binding, context) as T;

      // Cache based on scope
      if (binding.scope === Scope.SINGLETON) {
        this.instances.set(identifier, instance);
      } else if (scopedCache) {
        scopedCache.set(identifier, instance);
      }

      return instance;
    } finally {
      // Clean up resolution path
      context.path.delete(identifier);
      context.depth--;
    }
  }

  private getBindingInternal<T>(
    identifier: Identifier<T>
  ): Binding<T> | undefined {
    const binding = this.bindings.get(identifier as Identifier);
    return (binding ||
      (this.parent as Container)?.getBindingInternal?.(identifier)) as
      | Binding<T>
      | undefined;
  }

  /** This container or the nearest ancestor that registers the identifier. */
  private findOwner(identifier: Identifier): Container | undefined {
    return this.bindings.has(identifier)
      ? this
      : (this.parent as Container | undefined)?.findOwner?.(identifier);
  }

  private createInstance<T>(
    binding: Binding<T>,
    context: ResolutionContext
  ): T {
    switch (binding.type) {
      case "value":
        return binding.value;

      case "factory": {
        // Create a context-aware container for factories
        const contextAwareContainer = this.createContextAwareContainer(context);
        return binding.factory(contextAwareContainer);
      }

      case "class":
        return this.instantiateClass(
          binding.target as unknown as Constructor<T & object>,
          context
        ) as T;

      case "token": {
        if (typeof binding.target === "function") {
          if (this.isConstructor(binding.target)) {
            return this.instantiateClass(
              binding.target as Constructor<T & object>,
              context
            );
          } else {
            // Create a context-aware container for token factories
            const contextAwareContainer =
              this.createContextAwareContainer(context);
            return (binding.target as (container: IContainer) => T)(
              contextAwareContainer
            );
          }
        }
        throw new Error(
          `Invalid token binding target for ${binding.token.toString()}`
        );
      }

      default:
        throw new Error(`Unknown binding type: ${(binding as Binding).type}`);
    }
  }

  private instantiateClass<T extends object>(
    constructor: Constructor<T>,
    context: ResolutionContext
  ): T {
    const binding = this.getBindingInternal(constructor) as ClassBinding<T>;
    if (!binding || binding.type !== "class") {
      throw new Error(
        `No class binding found for constructor: ${constructor.name}`
      );
    }

    // Resolve constructor dependencies from the 'deps' array
    const constructorArgs = (binding.deps || []).map((dep) => {
      return this.resolveWithContext(dep, context);
    });

    // Create the instance
    const instance = new constructor(...constructorArgs);

    // Resolve and set property dependencies from the 'props' array
    if (binding.props) {
      for (const prop of binding.props) {
        if (prop.lazy) {
          Object.defineProperty(instance, prop.property, {
            configurable: true,
            enumerable: true,
            get: () => {
              const resolved = this.resolveWithContext(prop.token, context);
              Object.defineProperty(instance, prop.property, {
                configurable: true,
                enumerable: true,
                writable: true,
                value: resolved,
              });
              return resolved;
            },
          });
          continue;
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (instance as any)[prop.property] = this.resolveWithContext(
          prop.token,
          context
        );
      }
    }

    return instance;
  }

  private isConstructor(fn: unknown): fn is Constructor {
    return typeof fn === "function" && fn.prototype !== undefined;
  }

  private createContextAwareContainer(context: ResolutionContext): IContainer {
    return {
      register: <T>(identifier: Identifier<T>, binding: Partial<Binding<T>>) =>
        this.register(identifier, binding),
      registerClass: <T>(
        target: Constructor<T>,
        options?: RegistrationOptions
      ) => this.registerClass(target, options),
      registerValue: <T>(
        identifier: Identifier<T>,
        value: T,
        options?: RegistrationOptions
      ) => this.registerValue(identifier, value, options),
      registerFactory: <T>(
        identifier: Identifier<T>,
        factory: (container: IContainer) => T,
        options?: RegistrationOptions
      ) => this.registerFactory(identifier, factory, options),
      registerToken: <T>(
        token: Token<T>,
        target: Constructor<T> | ((container: IContainer) => T),
        options?: RegistrationOptions
      ) => this.registerToken(token, target, options),

      resolve: <T>(identifier: Identifier<T>): T => {
        return this.resolveWithContext(identifier as Identifier, context) as T;
      },

      resolveAll: <T>(identifier: Identifier<T>) => this.resolveAll(identifier),
      tryResolve: <T>(identifier: Identifier<T>) => this.tryResolve(identifier),
      isRegistered: <T>(identifier: Identifier<T>) =>
        this.isRegistered(identifier),
      getBinding: <T>(identifier: Identifier<T>) => this.getBinding(identifier),
      createChild: () => this.createChild(),
      resolveByTag: <T>(tag: string) => this.resolveByTag<T>(tag),
      dispose: () => this.dispose(),
    };
  }

  private getScopedCache(scope: Scope): Map<Identifier, unknown> | undefined {
    if (scope === Scope.SINGLETON || scope === Scope.TRANSIENT) {
      return undefined; // Singletons use global cache, transients are never cached
    }

    if (!this.scopedInstances.has(scope)) {
      this.scopedInstances.set(scope, new Map());
    }

    return this.scopedInstances.get(scope);
  }

  private identifierMatches(a: Identifier, b: Identifier): boolean {
    return a === b;
  }

  private bindingHasMatchingTag(
    binding: Binding,
    identifier: Identifier
  ): boolean {
    if (typeof identifier !== "string") {
      return false;
    }
    return binding.tags.includes(identifier);
  }

  private normalizePropertyOptions(
    props?: RegistrationOptions["props"]
  ): PropertyDep[] {
    if (!props) {
      return [];
    }

    if (Array.isArray(props)) {
      return props.map((prop) => ({ ...prop }));
    }

    const map = props as PropertyInjectionMap;
    const normalized: PropertyDep[] = [];
    const descriptorMap = map as Record<PropertyKey, PropertyInjectionDescriptor>;

    for (const key of Reflect.ownKeys(descriptorMap)) {
      const descriptor = descriptorMap[key as PropertyKey];
      if (!descriptor) {
        continue;
      }

      if (!this.isPropertyInjectionObject(descriptor)) {
        normalized.push({
          property: key,
          token: descriptor as Identifier,
        });
        continue;
      }

      normalized.push({
        property: key,
        token: descriptor.token,
        ...(descriptor.lazy ? { lazy: descriptor.lazy } : {}),
      });
    }

    return normalized;
  }

  private isPropertyInjectionObject(
    descriptor: PropertyInjectionDescriptor
  ): descriptor is { token: Identifier; lazy?: boolean } {
    return typeof descriptor === "object" && descriptor !== null && "token" in descriptor;
  }
}

// Export convenience functions
/**
 * A new, empty container.
 *
 * @example
 * ```ts
 * import { createContainer } from "@autometa/injection";
 *
 * const container = createContainer();
 * ```
 */
export function createContainer(): IContainer {
  return new Container();
}

/**
 * `parent.createChild()`.
 *
 * @example
 * ```ts
 * import { createChildContainer, createContainer } from "@autometa/injection";
 *
 * const child = createChildContainer(createContainer());
 * ```
 */
export function createChildContainer(parent: IContainer): IContainer {
  return parent.createChild();
}