import "reflect-metadata";
import { Scope } from "./types";
import type { Identifier, PropertyDep, IContainer } from "./types";

// Define unique keys for storing metadata via reflect-metadata
const INJECT_PARAM_KEY = "autometa:inject_param";
const INJECT_PROP_KEY = "autometa:inject_prop";

/** The options of the `Injectable` decorator. */
export interface InjectableOptions {
  /**
   * How long an instance is kept.
   * @defaultValue `Scope.TRANSIENT`
   */
  scope?: Scope;
  /**
   * Constructor dependencies, in order.
   * @defaultValue `[]`
   */
  deps?: Identifier[];
}

type InjectableTarget = new (...args: unknown[]) => object;

function ensureInjectableTarget(value: unknown, decorator: string): asserts value is InjectableTarget {
  if (typeof value !== "function") {
    throw new TypeError(
      `[${decorator}] can only be used on classes. Received ${typeof value}.`
    );
  }
}

/**
 * Decorators that register classes with `container`. They are TypeScript's legacy decorators: the project needs
 * `experimentalDecorators`.
 *
 * `Injectable` registers the class, with its `deps` option as the constructor dependencies. `Inject` and
 * `LazyInject` set a property (`LazyInject` on first read). `Inject` on a constructor parameter has no effect on
 * resolution: list constructor dependencies in `deps`.
 *
 * @example
 * ```ts
 * import { createContainer, createDecorators } from "@autometa/injection";
 *
 * const container = createContainer();
 * const { Injectable, Inject } = createDecorators(container);
 *
 * class Till {}
 * class Barista {
 *   menu: string[] = [];
 *   constructor(readonly till: Till) {}
 * }
 *
 * // Written as calls here; as decorators, above the class and the property, they do the same.
 * Injectable()(Till);
 * Inject("menu")(Barista.prototype, "menu");
 * Injectable({ deps: [Till] })(Barista);
 *
 * container.registerValue("menu", ["flat white"]);
 * const barista = container.resolve(Barista);
 * ```
 */
export function createDecorators(container: IContainer) {
  function registerPropertyDependency(
    target: object,
    propertyKey: string | symbol,
    token: Identifier,
    lazy: boolean
  ): void {
    const existing =
      (Reflect.getMetadata(INJECT_PROP_KEY, target) as PropertyDep[] | undefined) || [];
    const filtered = existing.filter((dep) => dep.property !== propertyKey);
    filtered.push({ property: propertyKey, token, lazy });
    Reflect.defineMetadata(INJECT_PROP_KEY, filtered, target);
  }

  /**
   * A class decorator that registers the class with the container, with `options.deps` as its constructor
   * dependencies and the properties its `@Inject` and `@LazyInject` decorators name.
   */
  function Injectable(options: InjectableOptions = {}): ClassDecorator {
    return (target) => {
      ensureInjectableTarget(target, "Injectable");
      const ctor = target;
      // --- Constructor Injection ---
      const deps = options.deps || [];

      // --- Property Injection ---
      const props =
        (Reflect.getMetadata(INJECT_PROP_KEY, ctor.prototype) as PropertyDep[] | undefined) || [];

      // --- Registration ---
      // The container's `register` method expects an identifier and a binding object.
      const identifier = ctor as unknown as Identifier;
      const binding = {
        type: "class" as const,
        target: ctor,
        scope: options.scope || Scope.TRANSIENT,
        tags: [],
        deps,
        props,
      };

      container.register(identifier, binding);
    };
  }

  /**
   * A property decorator that names what to resolve into the property. On a constructor parameter it records
   * the token, which resolution does not read.
   * @param token The token representing the dependency to inject.
   */
  function Inject(token: Identifier): PropertyDecorator & ParameterDecorator {
    return ((...args: [object, string | symbol, number?]) => {
      const [target, propertyKey, parameterIndex] = args;

      if (typeof parameterIndex === "number") {
        ensureInjectableTarget(target, "Inject parameter");
        const ctor = target;
        const paramTokens =
          (Reflect.getMetadata(INJECT_PARAM_KEY, ctor) as Map<number, Identifier> | undefined) ||
          new Map<number, Identifier>();
        paramTokens.set(parameterIndex, token);
        Reflect.defineMetadata(INJECT_PARAM_KEY, paramTokens, ctor);
        return;
      }

      registerPropertyDependency(target, propertyKey, token, false);
    }) as PropertyDecorator & ParameterDecorator;
  }

  function LazyInject(token: Identifier): PropertyDecorator {
    return (target, propertyKey) => {
      registerPropertyDependency(target, propertyKey, token, true);
    };
  }

  return { Injectable, Inject, LazyInject };
}
