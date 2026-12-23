import type { HookDefinition } from "@autometa/scopes";

import { collectScopeTags } from "./execute-plan";
import { hostStepsOf } from "./host-steps";
import { ScopeLifecycle } from "./scope-lifecycle";
import type { ExecuteFeatureOptions } from "./execute-plan";
import type { HookHandler } from "./types";

/** The hooks of a feature's own scope, in the two halves a host runs them in: around its scenarios. */
export interface FeatureScopeHooks {
  /** Runs the feature's Before hooks. Rejects with what the first to fail threw. */
  before(): Promise<void>;
  /** Runs the feature's After hooks, when the Before half ran. */
  after(): Promise<void>;
}

/**
 * The hooks of a feature's scope that `accepts` picks, run without the feature: no scenario is registered, no feature
 * event is raised, and each hook runs as a host runs it (order, tags, time limit, attachments and hook events). The
 * standalone runtime's command process runs the run's hooks this way, for a feature whose scenarios run on workers.
 */
export function featureScopeHooks<World>(
  options: ExecuteFeatureOptions<World>,
  accepts: (hook: HookDefinition<unknown>) => boolean
): FeatureScopeHooks {
  const befores: HookHandler[] = [];
  const afters: HookHandler[] = [];
  const lifecycle = new ScopeLifecycle(options.adapter, {
    hostSteps: hostStepsOf(options.runtime),
    scopeTags: collectScopeTags(options.plan.feature),
    accepts,
  });
  lifecycle.configurePersistentScope(options.plan.feature.scope, {
    ...options.runtime,
    beforeAll: (handler: HookHandler) => void befores.push(handler),
    afterAll: (handler: HookHandler) => void afters.push(handler),
  });
  const all = async (handlers: readonly HookHandler[]): Promise<void> => {
    for (const handler of handlers) {
      // eslint-disable-next-line no-await-in-loop
      await handler();
    }
  };
  return { before: () => all(befores), after: () => all(afters) };
}
