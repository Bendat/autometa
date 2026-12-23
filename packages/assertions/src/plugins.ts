import type { EnsureChain, EnsureOptions, EnsureStatics } from "./ensure";
import { ensure as baseEnsure } from "./ensure";

/** The type of the built-in `ensure`. */
export type EnsureInvoker = typeof baseEnsure;

/** Calling `ensure` with a subject, without its statics. */
export type EnsureInvoke = <T>(value: T, options?: EnsureOptions) => EnsureChain<T>;

/**
 * An ensure invoker that also exposes a stable, non-negated invoker.
 *
 * This exists to support plugin-level negation (`ensure.not.<plugin>.*`) without
 * forcing plugin authors to manually import the base ensure.
 *
 * Use `ensure.always(...)` for required-value extraction/preconditions that must
 * not be inverted by `.not`.
 */
export type EnsureInvokeWithAlways = EnsureInvoke & {
  /** The same call, never negated by plugin-level `.not`. Use it for preconditions and required values. */
  readonly always: EnsureInvoke;
};

/**
 * The `ensure` a factory builds for one world: callable, with `soft`, `all` and `eventually`, one property per plugin,
 * `world`, and `not`.
 */
export type EnsureFacade<World, Facets extends Record<string, unknown>> = EnsureInvoke &
  EnsureStatics &
  Facets & {
    /** The world the facets were built with. */
    readonly world: World;
    /** The plugin facets with `isNot` set. Calling `ensure` itself is negated with `ensure(value).not`. */
    readonly not: Facets;
  };

/** Builds the `ensure` facade for a world. */
export type EnsureFactory<World, Facets extends Record<string, unknown>> = (
  world: World
) => EnsureFacade<World, Facets>;

/** What a plugin is given when the factory is created. */
export interface AssertionPluginContext {
  /** The `ensure` the facet should assert with; under `ensure.not.<facet>` its chains are already negated. */
  readonly ensure: EnsureInvokeWithAlways;

  /**
   * True when this plugin facet is being invoked via plugin-level negation
   * (e.g. `ensure.not.<facet>.*`).
   *
   * Mirrors Jest's `this.isNot` matcher context flag.
   */
  readonly isNot: boolean;
}

/** A plugin: given the context, it returns a function that builds its assertions for a world. */
export type AssertionPlugin<World, Facet> = (
  context: AssertionPluginContext
) => (world: World) => Facet;

type PluginFacetResult<World, Plugin> = Plugin extends AssertionPlugin<World, infer Facet>
  ? Facet
  : never;
type PluginFacets<World, Plugins extends Record<string, AssertionPlugin<World, unknown>>> = {
  readonly [Key in keyof Plugins]: PluginFacetResult<World, Plugins[Key]>;
};

/** The facet each plugin builds, under the plugin's own key. */
export type EnsurePluginFacets<
  World,
  Plugins extends Record<string, AssertionPlugin<World, unknown>>
> = PluginFacets<World, Plugins>;

/**
 * Builds a factory of world-aware `ensure` facades. Each plugin's assertions are attached under its key, and again under
 * `.not`. `soft`, `all` and `eventually` are the built-in ones, not `ensureFn`'s; a plugin with one of those names
 * replaces it. Adds an `always` property to `ensureFn`.
 *
 * @example
 * ```ts
 * import { createEnsureFactory, ensure, type AssertionPlugin } from "@autometa/assertions";
 *
 * interface CafeWorld {
 *   readonly queue: readonly string[];
 * }
 *
 * const queue: AssertionPlugin<CafeWorld, { isEmpty(): void }> =
 *   ({ ensure }) =>
 *   (world) => ({ isEmpty: () => void ensure(world.queue).toBeEmpty() });
 *
 * const factory = createEnsureFactory<CafeWorld, { queue: typeof queue }>(ensure, { queue });
 * factory({ queue: [] }).queue.isEmpty();
 * factory({ queue: ["Latte"] }).not.queue.isEmpty();
 * ```
 */
export function createEnsureFactory<
  World,
  Plugins extends Record<string, AssertionPlugin<World, unknown>>
>(
  ensureFn: EnsureInvoke,
  plugins: Plugins
): EnsureFactory<World, PluginFacets<World, Plugins>> {
  const withAlways = (
    invoker: EnsureInvoke,
    always: EnsureInvoke
  ): EnsureInvokeWithAlways => {
    Object.defineProperty(invoker, "always", {
      value: always,
      enumerable: false,
      configurable: false,
      writable: false,
    });
    return invoker as EnsureInvokeWithAlways;
  };

  const positiveEnsure = withAlways(ensureFn, ensureFn);
  const pluginEntries = (Object.keys(plugins) as Array<keyof Plugins>).map((key) => {
    const plugin = plugins[key];
    if (!plugin) {
      throw new Error(`Assertion plugin "${String(key)}" is not defined.`);
    }
    const factory = plugin({ ensure: positiveEnsure, isNot: false });
    return [key, factory] as const;
  });

  const negatedEnsureFn: EnsureInvoke = <T>(value: T, options?: EnsureOptions) => {
    return ensureFn(value, options).not as unknown as EnsureChain<T>;
  };

  const negativeEnsure = withAlways(negatedEnsureFn, ensureFn);

  const negativePluginEntries = (Object.keys(plugins) as Array<keyof Plugins>).map((key) => {
    const plugin = plugins[key];
    if (!plugin) {
      throw new Error(`Assertion plugin "${String(key)}" is not defined.`);
    }
    const factory = plugin({ ensure: negativeEnsure, isNot: true });
    return [key, factory] as const;
  });

  return (world) => {
    const facade = ((value: unknown, options?: EnsureOptions) => ensureFn(value, options)) as EnsureFacade<
      World,
      PluginFacets<World, Plugins>
    >;

    Object.defineProperty(facade, "world", {
      value: world,
      enumerable: false,
      configurable: false,
      writable: false,
    });

    // ensure.soft / ensure.all / ensure.eventually are not world-aware, but belong on the facade
    // so `world.ensure.soft(...)` works. A plugin that already uses one of those names keeps it.
    for (const name of ["soft", "all", "eventually"] as const) {
      if (!(name in plugins)) {
        Object.defineProperty(facade, name, {
          value: baseEnsure[name],
          enumerable: false,
          configurable: false,
          writable: false,
        });
      }
    }

    for (const [key, buildFacet] of pluginEntries) {
      const facet = buildFacet(world);
      Object.defineProperty(facade, key, {
        value: facet,
        enumerable: true,
        configurable: false,
        writable: false,
      });
    }

    const notFacade = {};
    for (const [key, buildFacet] of negativePluginEntries) {
      const facet = buildFacet(world);
      Object.defineProperty(notFacade, key, {
        value: facet,
        enumerable: true,
        configurable: false,
        writable: false,
      });
    }

    Object.defineProperty(facade, "not", {
      value: notFacade,
      enumerable: true,
      configurable: false,
      writable: false,
    });

    return facade;
  };
}

/**
 * A factory with no plugins: the built-in `ensure` behind the factory shape.
 *
 * @example
 * ```ts
 * import { createDefaultEnsureFactory } from "@autometa/assertions";
 *
 * const factory = createDefaultEnsureFactory<{ readonly drink: string }>();
 * const cafe = factory({ drink: "Latte" });
 * cafe("Latte").toBe("Latte");
 * ```
 */
export function createDefaultEnsureFactory<World>(): EnsureFactory<World, Record<string, never>> {
  return createEnsureFactory<World, Record<string, never>>(baseEnsure, {});
}
