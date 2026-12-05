export {
  STEPS_ENVIRONMENT_META,
  classifyEnvironment,
  collectDefinitions,
  collectStepsEnvironments,
  indexEnvironments,
  isStepsEnvironment,
  scopeIndexFor,
  selectEnvironment,
  toProjectPath,
  type EnvironmentEntry,
  type EnvironmentKind,
  type LiveDefinitions,
} from "./collect";
export { createFeatureScopePlan, orderHooksByRank, withStableIds, type StableIds } from "./plan";
export type { RcEnvironment, RcHook, RcPlan, RcScope, RcSourceRef, RcStep } from "./types";
