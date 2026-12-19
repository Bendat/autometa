import { resolve } from "node:path";

import { DiagnosticError, sharedState, type SharedState } from "@autometa/errors";

/** What is kept in {@link projectRootState}. */
export interface ProjectRootState {
  /** The project's folder: where the config is, and what paths in a message are shown from. */
  readonly root: string;
  /**
   * The config's `openapi.specs` (D-175): each spec's name and its `source`, relative to {@link root}. An HTTP client given
   * `spec: "back-office"` reads the name from here, on every host, because every host records the root through
   * {@link recordProjectRoot}. Absent when the config has no `openapi` section.
   */
  readonly openapiSpecs?: Readonly<Record<string, { readonly source: string; readonly validate?: "error" | "warn" | undefined }>> | undefined;
}

/**
 * The root of the project this process is loading, as shared state (D-114), so a package that cannot depend on this one
 * can show a path from it. A host imports a project's step files before the tree knows the project (`registry.envContext`
 * is installed when the feature's entry is finished), and a diagnostic raised by one of those imports needs the root
 * by then. The state is replaced by the next load and stays after it, as a process runs one project.
 */
// Annotated, so the declaration names the type from `@autometa/errors` rather than a path into its source.
export const projectRootState: SharedState<ProjectRootState> = sharedState<ProjectRootState>("@autometa/project/root", 2, "@autometa/project");

/**
 * Records the root, and the config's `openapi.specs` with it, before the project's step files are imported. Every host does
 * this once for each feature it loads (standalone, Vitest, Jest and Playwright), so a client built in a step file or a fixture
 * can resolve a spec by its name in the config.
 */
export const recordProjectRoot = (root: string, openapiSpecs?: ProjectRootState["openapiSpecs"]): void => {
  projectRootState.set({ root, ...(openapiSpecs && Object.keys(openapiSpecs).length > 0 ? { openapiSpecs } : {}) });
};

/** What a call made before the root is recorded throws: a diagnostic, so a suite can match `AM1111`. */
const outsideRun = (name: string): DiagnosticError =>
  new DiagnosticError(
    "AM1111",
    `${name}() needs the project's folder, which Autometa records when a run starts, and it was called before that. ` +
      "Call it from a step, a hook or a file the project loads, during a run, and not from a script or a module that runs on its own."
  );

/**
 * The project's folder: the one that holds `autometa.config.*`, as an absolute path, whatever folder the command was run
 * from. Autometa records it before it imports the project's step files, on every host (standalone, Vitest, Jest and
 * Playwright), so a step file can call it while it loads and a step can call it while it runs. `__dirname` is not
 * defined on Playwright, `import.meta.url` does not parse under Jest's CommonJS, and `process.cwd()` is where the
 * command started: none of them is the project.
 *
 * Throws AM1111 when it is called before the root is recorded, outside a run.
 */
export const projectRoot = (): string => {
  const state = projectRootState.read();
  if (state === undefined) {
    throw outsideRun("projectRoot");
  }
  return state.root;
};

/**
 * A path inside the project: the segments resolved against {@link projectRoot} with `path.resolve`, so
 * `fromProject("data", "x.json")` and `fromProject("data/x.json")` are the same absolute path on every platform, and
 * an absolute segment is taken as it is. With no segments it is the project's folder.
 *
 * Throws AM1111 when it is called before the root is recorded, outside a run.
 */
export const fromProject = (...segments: string[]): string => {
  const state = projectRootState.read();
  if (state === undefined) {
    throw outsideRun("fromProject");
  }
  return resolve(state.root, ...segments);
};
