/**
 * NOT PUBLIC API. `@autometa/executor/internal` exists only so other Autometa packages (the CLI's
 * `verify`) can reuse executor helpers. Nothing exported here carries a semver promise: it may change or
 * disappear in any release, including a patch. Do not import it from your own code.
 */
export { createStepArgumentMatcher } from "./scenario-runner";
export { withStringGroups } from "@autometa/test-builder";
export type { StepArgumentMatcher } from "./scenario-runner";
export { reportProcessHookFailure } from "./hook-failure";
export type { FailedProcessHook } from "./hook-failure";
export { installConsoleCapture, isConsoleCaptured, releaseConsoleCapture } from "./console-capture";
export { runHookScope, stepDeadline } from "./step-scope";
export { currentHostFixtures, runWithHostFixtures } from "./host-fixtures";
export type { HostFixtures } from "./host-fixtures";
export { featureScopeHooks } from "./feature-hooks";
export { relayingHook } from "./relayed-hook";
export type { FeatureScopeHooks } from "./feature-hooks";
