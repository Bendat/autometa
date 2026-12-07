import { AM1010, ProjectError } from "../diagnostics";
import { toPosix, type NodeId, type ProjectModel, type StepId } from "../pure/core";
import { expandStepFilesSync } from "../roots";

/** One step definition the running process registered, identified by its derived id. */
export interface LiveStep<Definition> {
  readonly id: StepId;
  /** The node whose folder the step's file is in. */
  readonly node: NodeId;
  /** The step's file, relative to the project root with forward slashes; `undefined` when it has none. */
  readonly file?: string | undefined;
  readonly definition: Definition;
}

export interface BindOptions {
  /**
   * The files this process imported, relative to the project root. Only steps registered by these
   * files are compared: a worker imports the files its feature's node can see, not every file.
   * Omit it when the process imported them all.
   */
  readonly loadedFiles?: ReadonlySet<string> | undefined;
  /** The manifest the model was read from, named in the error. */
  readonly manifestPath?: string | undefined;
  /**
   * The project root. With it, a definitions manifest that recorded its step roots' globs
   * (`files.stepGlobs`) is checked against the files those globs match now: a step file that was
   * added or removed since the manifest was written is AM1010. Without it the glob check is skipped.
   */
  readonly root?: string | undefined;
}

/** The live definitions, looked up by the ids the model uses. */
export interface BoundSteps<Definition> {
  readonly get: (id: StepId) => Definition | undefined;
  readonly ids: readonly StepId[];
}

const unique = <T>(values: Iterable<T>): T[] => Array.from(new Set(values));

/** What the step roots' globs matched the first time a process looked, by model: one glob per process, not per feature. */
const expansions = new WeakMap<ProjectModel, { readonly root: string; readonly files: readonly string[] }>();

/**
 * The step files the globs a manifest recorded match now, compared with the files it lists. Returns
 * the files only one side has: `added` matched and are not listed, `removed` are listed and no longer match.
 */
const stepFileChanges = (
  model: ProjectModel,
  root: string
): { readonly added: readonly string[]; readonly removed: readonly string[] } => {
  const globs = model.files?.stepGlobs;
  if (!globs) {
    return { added: [], removed: [] };
  }
  let seen = expansions.get(model);
  if (!seen || seen.root !== root) {
    seen = { root, files: expandStepFilesSync(globs, root) };
    expansions.set(model, seen);
  }
  const listed = new Set(model.files?.steps ?? []);
  const now = new Set(seen.files);
  return {
    added: seen.files.filter((file) => !listed.has(file)),
    removed: Array.from(listed).filter((file) => !now.has(file)),
  };
};

/**
 * Joins the live half of the project to the model: after a process imports a node's files and
 * collects what they register, `bind` checks that it registered the same step definitions the
 * model lists for the files it imported, and returns them keyed by id.
 *
 * The check is the staleness test (AM1010). It needs no hash of the step files: a file that changed
 * since the manifest was written changes a step's node, keyword or expression, and so its id, and the
 * set of ids stops matching. Moving a step within a file changes nothing that matters to a run and is
 * not reported. A model written without definitions (a static load) has nothing to compare, so `bind`
 * only builds the lookup.
 *
 * @throws ProjectError AM1010 (exit code 3), naming the files whose definitions differ.
 */
export const bind = <Definition>(
  model: ProjectModel,
  live: readonly LiveStep<Definition>[],
  options: BindOptions = {}
): BoundSteps<Definition> => {
  const byId = new Map<StepId, Definition>();
  for (const step of live) {
    if (!byId.has(step.id)) {
      byId.set(step.id, step.definition);
    }
  }

  if (model.definitions === true) {
    const loaded = options.loadedFiles;
    const inScope = (file: string | undefined): file is string =>
      file !== undefined && (loaded === undefined || loaded.has(file));

    // A step a pack brought is registered where the pack is attached, not where its file is: a worker that loads the
    // pack's file (it can sit under the step roots) does not import every node that attaches it. Its id carries the
    // node, the keyword and the expression like any other, but the file says nothing about whether it should be there.
    const isPackStep = (id: StepId): boolean => model.steps[id]?.pack !== undefined;
    const expected = new Map<StepId, string>();
    for (const [id, step] of Object.entries(model.steps)) {
      if (!isPackStep(id) && inScope(step.source.file)) {
        expected.set(id, step.source.file);
      }
    }
    const registered = new Map<StepId, string>();
    for (const step of live) {
      if (!isPackStep(step.id) && inScope(step.file)) {
        registered.set(step.id, step.file);
      }
    }

    const missing = Array.from(expected.keys()).filter((id) => !registered.has(id));
    const extra = Array.from(registered.keys()).filter((id) => !expected.has(id));
    const changes = options.root ? stepFileChanges(model, options.root) : { added: [], removed: [] };
    if (missing.length > 0 || extra.length > 0 || changes.added.length > 0 || changes.removed.length > 0) {
      const files = unique([
        ...missing.map((id) => expected.get(id) as string),
        ...extra.map((id) => registered.get(id) as string),
        ...changes.added,
        ...changes.removed,
      ]).sort();
      const where = options.manifestPath ? `The manifest at "${toPosix(options.manifestPath)}"` : "The manifest";
      const reasons: string[] = [];
      if (missing.length > 0 || extra.length > 0) {
        reasons.push(
          `${missing.length} step definition${missing.length === 1 ? "" : "s"} it lists ` +
            `${missing.length === 1 ? "was" : "were"} not registered, and ${extra.length} registered that it does not list`
        );
      }
      if (changes.added.length > 0) {
        reasons.push(
          `${changes.added.length} step file${changes.added.length === 1 ? "" : "s"} matched by the step roots ` +
            `${changes.added.length === 1 ? "was" : "were"} added since it was written`
        );
      }
      if (changes.removed.length > 0) {
        reasons.push(
          `${changes.removed.length} step file${changes.removed.length === 1 ? "" : "s"} it lists ` +
            `${changes.removed.length === 1 ? "is" : "are"} gone`
        );
      }
      throw new ProjectError([
        {
          code: AM1010,
          severity: "error",
          message:
            `${where} is stale: ${reasons.join("; ")}. ` +
            `These files changed since it was written: ${files.join(", ")}. ` +
            `Run the command through \`autometa run\` again to write a new manifest.`,
          files,
          ...(options.manifestPath ? { manifestPath: toPosix(options.manifestPath) } : {}),
        },
      ]);
    }
  }

  return { get: (id) => byId.get(id), ids: Array.from(byId.keys()) };
};
