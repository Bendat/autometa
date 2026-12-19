import type { LoadedProject, ProjectModel, ProjectPlan } from "@autometa/project";

import type { ImportGraph } from "../compiler/import-graph";
import { affectedWithGraph, type Consumers } from "../verify/changed";

import type { WatchRequest } from "./protocol";

/** What the preflight resolved: the model, the plan and the loaded project the request is placed with. */
export interface WatchContext {
  readonly model: ProjectModel;
  readonly plan: ProjectPlan;
  readonly loaded: LoadedProject;
}

/** Which features a rerun covers. */
export interface WatchSelection {
  /** The feature files to run, from the project root. `undefined`: the command's whole selection. */
  readonly features?: readonly string[] | undefined;
  /** The request reached no feature in the selection. */
  readonly nothing?: true | undefined;
  /** One line for the person watching, when there is something to say. */
  readonly line?: string | undefined;
}

/**
 * Decides which features a rerun covers, in the run's own process, with the plan the preflight built anyway (D-153 item 2).
 *
 * - `all`, or a request with nothing in it, covers the whole selection.
 * - `features` are run as they are, as far as the selection holds them.
 * - `changed` files go through `affectedFeatures`: a feature file is itself, a step file reaches the features bound to its
 *   definitions, a support, event, config, quarantine or env file reaches everything, and any other code file is placed by the
 *   import graph of the bundle.
 *
 * `previous` is what each file affected in the run before (see `./consumers`): a changed file reaches those features too, so a hook
 * removed from it or narrowed reruns what it used to apply to. Without it a step file that now registers nothing and that nothing
 * imports reruns the whole selection.
 *
 * `previousImports` is what each module imported in that run, as an import graph: a changed file that imported a helper then and
 * does not now also reruns what the helper affected, because the file's change may be what disconnected it.
 *
 * `graph` is the import graph of the project as it is now, when the caller has built it; without it one is built when a changed
 * code file needs placing.
 *
 * Without a plan (`--no-preflight`, `--dry-run`, a project the preflight could not check) a change cannot be placed, and the
 * whole selection runs, with a line that says so.
 */
export async function selectForWatch(
  request: WatchRequest,
  context: WatchContext | undefined,
  previous?: Consumers | undefined,
  previousImports?: Pick<ImportGraph, "importsOf"> | undefined,
  graph?: ImportGraph | undefined
): Promise<WatchSelection> {
  const changed = request.changed;
  if (request.all === true || (changed === undefined && request.features === undefined)) {
    return {};
  }
  if (context === undefined) {
    return changed === undefined
      ? { features: request.features }
      : { line: "The project could not be checked first, so every feature in the selection runs." };
  }

  const covered = new Set(context.plan.scenarios.map((scenario) => scenario.uri));
  const chosen = new Set((request.features ?? []).filter((feature) => covered.has(feature)));
  let everything = false;
  if (changed !== undefined && changed.files.length > 0) {
    const affected = await affectedWithGraph(
      { since: "watch", changed: changed.files, deleted: changed.deleted },
      context.model,
      context.plan,
      context.loaded,
      { envFiles: true, previous, previousImports, graph }
    );
    // The whole selection is what `affectedFeatures` returns for a file that applies everywhere.
    everything = covered.size > 0 && affected.features.length === covered.size;
    for (const feature of affected.features) {
      chosen.add(feature);
    }
    // A file nothing could place (the graph could not be built) may reach any feature: the whole selection runs.
    if (affected.unplaced.length > 0) {
      return {
        line: `${affected.unplaced.join(", ")} could not be placed, so every feature in the selection runs.`,
      };
    }
  }

  if (chosen.size === 0) {
    const files = changed?.files ?? [];
    const named = files.slice(0, 3).join(", ") + (files.length > 3 ? ` and ${files.length - 3} more` : "");
    return {
      nothing: true,
      line:
        files.length > 0
          ? `Nothing to rerun: ${named} reach${files.length === 1 ? "es" : ""} no feature in the selection.`
          : "Nothing to rerun: none of those features is in the selection.",
    };
  }
  return everything ? {} : { features: Array.from(chosen).sort() };
}
