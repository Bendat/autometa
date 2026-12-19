// What a host does in the process that starts its workers, before it starts them: gives the run an id they inherit (U1).
export { shareRunId } from "./share-run-id";
export { IntrospectionGuardError, guardIntrospection, isIntrospecting } from "../introspect-guard";
export { MANIFEST_ENV_VAR } from "../manifest";
export { fromProject, projectRoot } from "../project-root";
export type { ProjectModel } from "../pure/core";
export { bind, type BindOptions, type BoundSteps, type LiveStep } from "./bind";
export { featureEntry, featureEntrySync, type FeatureEntry, type FeatureEntryOptions, type RootKind } from "./feature-entry";
export type { FeatureHost } from "../tree/types";
export { clearProjectCache, getProject, getProjectSync, type GetProjectOptions, type ProjectHandle } from "./get-project";
export type { RecordedBindings, RunEnvironment, RunHook, RunPlan, RunScope, RunSourceRef, RunStep } from "../run";
