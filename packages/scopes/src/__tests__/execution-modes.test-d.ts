import { createScopes } from "../index";

// Type-level tests: checked by `pnpm type-check` (this file is not executed). The failing mode is gone (D-130), so
// no DSL node has a `failing` variant; `skip`, `only` and `concurrent` are still there.

interface TestWorld {
  readonly user?: string;
}

const scopes = createScopes<TestWorld>();

scopes.feature.skip("a feature", () => undefined);
scopes.scenario.only("a scenario", () => undefined);
scopes.given.concurrent("a step", () => undefined);

// @ts-expect-error the failing mode is removed: a feature has no failing variant
scopes.feature.failing("a feature", () => undefined);

// @ts-expect-error the failing mode is removed: Scenario.failing does not exist
scopes.scenario.failing("a scenario", () => undefined);

// @ts-expect-error the failing mode is removed: a step has no failing variant
scopes.given.failing("a step", () => undefined);

// @ts-expect-error the failing mode is removed: a hook has no failing variant
scopes.beforeScenario.failing(() => undefined);
