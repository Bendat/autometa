import { sharedState, type SharedState } from "@autometa/errors";

/** What is kept in {@link projectRootState}. */
export interface ProjectRootState {
  /** The project's folder: where the config is, and what paths in a message are shown from. */
  readonly root: string;
}

/**
 * The root of the project this process is loading, as shared state (D-114), so a package that cannot depend on this one
 * can show a path from it. A host imports a project's step files before the tree knows the project (`registry.envContext`
 * is installed when the feature's entry is finished), and a diagnostic raised by one of those imports needs the root
 * by then. The state is replaced by the next load and stays after it, as a process runs one project.
 */
// Annotated, so the declaration names the type from `@autometa/errors` rather than a path into its source.
export const projectRootState: SharedState<ProjectRootState> = sharedState<ProjectRootState>("@autometa/project/root", 1, "@autometa/project");

/** Records the root before the project's step files are imported. */
export const recordProjectRoot = (root: string): void => {
  projectRootState.set({ root });
};
