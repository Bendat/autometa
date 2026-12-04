import type { AssertionPlugin } from "@autometa/core/assert";
import type { ParameterTypeDefinition } from "@autometa/core";

/**
 * Shared world capability: an ordered record of what ran in this scenario.
 *
 * Hooks append to it (and print it, so a test harness can check the order of
 * `After*` hooks, which run after the last step could look). Steps assert on it.
 */
export interface LifecycleWorld {
  readonly lifecycle: string[];
}

export interface LifecycleHookContext {
  readonly world: unknown;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Appends `entry` to the scenario's lifecycle and prints
 * `[lifecycle] <scenario name> :: <entry>`.
 */
export function recordLifecycle(context: LifecycleHookContext, entry: string): void {
  const world = context.world as LifecycleWorld;
  const scenario = (context.metadata?.scenario as { name?: string } | undefined)?.name;
  world.lifecycle.push(entry);
  // eslint-disable-next-line no-console -- the trace is part of the example's output
  console.log(`[lifecycle] ${scenario ?? "<unknown scenario>"} :: ${entry}`);
}

/**
 * `{trail}` parameter type: "a > b > c" becomes ["a", "b", "c"].
 *
 * Registered on the base runner with `.parameterTypes(...)`, so it is available
 * to root steps and to steps registered in every group environment.
 */
export const sharedParameterTypes: ParameterTypeDefinition<LifecycleWorld>[] = [
  {
    name: "trail",
    pattern: /[\w:-]+(?: > [\w:-]+)*/,
    transform: (value: unknown): string[] => String(value).split(" > "),
  },
];

/** Step-argument typing for the shared parameter types (`.expressionMap<...>()`). */
export interface SharedExpressionTypes extends Record<string, unknown> {
  readonly trail: string[];
}

export interface LifecycleAssertions {
  /** The scenario's lifecycle so far is exactly `expected`, in order. */
  is(expected: readonly string[]): void;
}

const lifecyclePlugin: AssertionPlugin<LifecycleWorld, LifecycleAssertions> =
  ({ ensure }) =>
  (world) => ({
    is(expected) {
      ensure([...world.lifecycle], { label: "scenario lifecycle" }).toStrictEqual([
        ...expected,
      ]);
    },
  });

/**
 * Assertion plugins configured once on the base runner. Group builders keep
 * them through `.extendWorld(...)` / `.extendApp(...)`, so `ensure.lifecycle`
 * is typed and available in group steps without calling `.assertionPlugins()`
 * again.
 */
export const sharedAssertionPlugins = {
  lifecycle: lifecyclePlugin,
} as const;
