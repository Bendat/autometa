import { CucumberRunner } from "@autometa/core/runner";

import {
  sharedAssertionPlugins,
  sharedParameterTypes,
  type LifecycleWorld,
  type SharedExpressionTypes,
} from "./lifecycle";
import { platformCompositionRoot } from "./platform";

/**
 * Base world shared across all derived/group environments.
 *
 * Keep this minimal: common steps should depend on capabilities here.
 */
export interface BaseWorld extends LifecycleWorld {
  readonly state: Record<string, unknown>;
}

export const baseWorldDefaults: BaseWorld = {
  state: {},
  lifecycle: [],
};

/**
 * Base runner builder.
 *
 * - Derived/group runners originate from this instance (`baseRunner.group(...)`).
 * - Common runner configuration belongs here: world, app, assertion plugins and
 *   parameter types. A group copies them when it is first created, so configure
 *   them before any `group(...)` call.
 * - Steps and hooks registered on `baseRunner.steps()` are inherited by every
 *   group environment (see `common.steps.ts`).
 *
 * `.expressionMap<SharedExpressionTypes>()` types the arguments of the shared
 * parameter types (`{trail}` is a `string[]`) in root and group steps alike.
 *
 * Order matters: `.app(...)` replaces the world type and resets assertion
 * facets, so `.assertionPlugins(...)` comes after it.
 */
export const baseRunner = CucumberRunner.builder<BaseWorld>()
  .expressionMap<SharedExpressionTypes>()
  .withWorld<BaseWorld>(baseWorldDefaults)
  .app(platformCompositionRoot)
  .assertionPlugins(sharedAssertionPlugins)
  .parameterTypes(sharedParameterTypes)
  .derivable();
