import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

import { DiagnosticError } from "@autometa/errors";
import { hookMatchesTags } from "@autometa/executor";
import type { LoadedProject } from "@autometa/project";
import { nodeIdOf, nodeForFile } from "@autometa/project";
import { QUARANTINE_FILE, toPosix, type HookDef, type ProjectModel, type ProjectPlan, type StepId } from "@autometa/project/pure";

import { buildImportGraph, type ImportGraph } from "../compiler/import-graph";
import { feeds } from "../preflight";

import { rankOf } from "./nodes";
import type { VerifyChanged } from "./types";

const run = promisify(execFile);

/** The code for a `--changed` or `--since` that git could not answer. See the error-code registry. */
export const AM1017 = "AM1017";

/** Thrown when git cannot say what changed. Exit code 2: it is a usage problem, not a finding. */
export class ChangedError extends DiagnosticError {
  readonly code = AM1017;
  readonly exitCode = 2;

  constructor(message: string) {
    super(AM1017, message, { exitCode: 2 });
    this.name = "ChangedError";
  }
}

const git = async (cwd: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<string> => {
  try {
    const { stdout } = await run("git", [...args], { cwd, env, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" });
    return stdout;
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    const detail = typeof stderr === "string" && stderr.trim().length > 0 ? stderr.trim() : (error as Error).message;
    throw new ChangedError(`git ${args.join(" ")} failed in "${toPosix(cwd)}": ${toPosix(detail)}`);
  }
};

/** The changed files of a project, from git: what differs from `ref` in the working tree, and the untracked files. */
export interface GitChanges {
  readonly since: string;
  /** Relative to the project root, forward slashes; files outside the root are left out. */
  readonly changed: readonly string[];
  /** The subset of `changed` that no longer exists. */
  readonly deleted: readonly string[];
}

const splitNul = (text: string): string[] => text.split("\0").filter((entry) => entry.length > 0);

/**
 * The files changed since `since` (default `HEAD`), as `git diff` sees them against the merge base of `since` and
 * `HEAD` (so a branch is compared with where it left `since`), plus untracked files that are not ignored. Renames are reported as a delete and an add, so the old step file is known to be gone.
 * Paths are made relative to `root`, the config's folder.
 *
 * @throws ChangedError (AM1017) when `root` is not in a git work tree, the ref does not exist, or the
 *   repository has no commits and no ref was given.
 */
export const gitChanges = async (root: string, since: string | undefined, env: NodeJS.ProcessEnv): Promise<GitChanges> => {
  const ref = since?.trim() ? since.trim() : "HEAD";
  if (ref.startsWith("-")) {
    throw new ChangedError(`"${ref}" is not a git ref; --since takes a branch, tag or commit.`);
  }
  // Both sides as the file system names them: a temp folder may sit behind a symlink (macOS) or a short name (Windows).
  const top = await realpath(resolve((await git(root, ["rev-parse", "--show-toplevel"], env)).trim()));
  const base = await realpath(root);
  try {
    await git(top, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], env);
  } catch {
    throw new ChangedError(
      since?.trim()
        ? `"${ref}" is not a commit in this repository, so --since cannot compare against it.`
        : "This repository has no commits yet, so there is no HEAD to compare against. Pass --since <ref>, or verify without --changed."
    );
  }

  // What changed on this branch, not what the ref gained since the branch left it: compare with the merge base
  // (for `HEAD` that is `HEAD`). Unrelated histories have none, and then the ref itself is the base.
  const mergeBase = (await git(top, ["merge-base", ref, "HEAD"], env).catch(() => ref)).trim() || ref;
  const status = splitNul(await git(top, ["diff", "--name-status", "--no-renames", "-z", mergeBase, "--"], env));
  const untracked = splitNul(await git(top, ["ls-files", "--others", "--exclude-standard", "-z"], env));

  const changed = new Map<string, boolean>();
  for (let index = 0; index + 1 < status.length; index += 2) {
    const code = (status[index] as string).charAt(0);
    changed.set(status[index + 1] as string, code === "D");
  }
  for (const file of untracked) {
    changed.set(file, false);
  }

  const inside = (file: string): string | undefined => {
    const path = relative(base, join(top, file));
    return path.length > 0 && !path.startsWith("..") && !isAbsolute(path) ? toPosix(path) : undefined;
  };
  const files: string[] = [];
  const deleted: string[] = [];
  for (const [file, isDeleted] of changed) {
    const project = inside(file);
    if (project !== undefined) {
      files.push(project);
      if (isDeleted) {
        deleted.push(project);
      }
    }
  }
  return { since: ref, changed: files.sort(), deleted: deleted.sort() };
};

/** Hooks that belong to the whole run or to a worker process: the tags of a scenario do not select them. */
const RUN_LEVEL_HOOKS: ReadonlySet<string> = new Set(["BeforeRun", "AfterRun", "BeforeAll", "AfterAll"]);
/** Hooks that run once for a feature: their `tags` are matched against the feature's tags. */
const FEATURE_HOOKS: ReadonlySet<string> = new Set(["BeforeFeature", "AfterFeature"]);
/** Hooks that run for a rule: their `tags` are matched against the rule's, which the model keeps with the scenarios'. */
const RULE_HOOKS: ReadonlySet<string> = new Set(["BeforeRule", "AfterRule"]);

const CODE_FILE = /\.(?:[cm]?[jt]sx?)$/u;

/** A `.env` file or one of its variants (`.env.local`, `.env.test`). */
export const ENV_FILE = /(?:^|\/)\.env(?:\..+)?$/u;

/** What each file affected by what it registers, as {@link consumersByFile} lists it. */
export type Consumers = Readonly<Record<string, readonly string[]>>;

/**
 * The features the hooks apply to: a hook is a consumer as a step is. A run-level hook (`BeforeAll`, `AfterRun`) and a hook with
 * no `tags` reach every feature its node feeds; one limited by a tag expression reaches the features with a scenario (or, for a
 * feature hook, the feature itself) whose tags the expression selects. An expression that cannot be read is not guessed at:
 * every feature runs. Only features in `covered` are returned.
 */
const hookFeatures = (hooks: readonly HookDef[], model: ProjectModel, covered: ReadonlySet<string>): Set<string> => {
  const reached = new Set<string>();
  for (const hook of hooks) {
    // The runtime's own rule (`hookMatchesTags`): the hook's entries are joined with `or`, each one a tag expression. An entry
    // that cannot be read is not guessed at: the hook is taken to apply, so the feature reruns.
    let selects: (tags: readonly string[]) => boolean = () => true;
    if (!RUN_LEVEL_HOOKS.has(hook.kind)) {
      const registered = { options: { tags: hook.tags } };
      selects = (tags) => {
        try {
          return hookMatchesTags(registered, tags);
        } catch {
          return true;
        }
      };
    }
    for (const feature of model.features) {
      if (!covered.has(feature.uri) || reached.has(feature.uri)) {
        continue;
      }
      if (!RUN_LEVEL_HOOKS.has(hook.kind) && !feeds(hook.node, feature.node, model)) {
        continue;
      }
      const scenarioTags = feature.scenarios.map((scenario) => scenario.tags);
      const tagSets = FEATURE_HOOKS.has(hook.kind)
        ? [feature.tags]
        : RULE_HOOKS.has(hook.kind)
          ? [feature.tags, ...scenarioTags]
          : scenarioTags.length > 0
            ? scenarioTags
            : [feature.tags];
      if (tagSets.some((tags) => selects(tags))) {
        reached.add(feature.uri);
      }
    }
  }
  return reached;
};

/**
 * The features each file affects by what it registers: the features whose scenarios use one of its step definitions, and the
 * features its hooks apply to. Keyed by the file, relative to the project root. A file that registers something but affects no
 * feature in the plan is there with an empty list, so "affected nothing" is told from "not known".
 *
 * A watch keeps this from one run to the next: when a hook is removed or narrowed the new model no longer has it, and what it used
 * to affect is the only record of what its removal changes.
 */
export const consumersByFile = (model: ProjectModel, plan: ProjectPlan): Consumers => {
  const covered = new Set(plan.scenarios.map((scenario) => scenario.uri));
  const byFile = new Map<string, Set<string>>();
  const entry = (file: string): Set<string> => {
    let found = byFile.get(file);
    if (found === undefined) {
      found = new Set();
      byFile.set(file, found);
    }
    return found;
  };
  for (const step of Object.values(model.steps)) {
    if (step.source.file !== undefined) {
      entry(step.source.file);
    }
  }
  for (const scenario of plan.scenarios) {
    for (const step of scenario.steps) {
      const used = [step.step, ...(step.steps ?? []), ...(step.shadows ?? []), ...(step.candidates ?? [])];
      for (const id of used) {
        const file = id === undefined ? undefined : model.steps[id]?.source.file;
        if (file !== undefined) {
          entry(file).add(scenario.uri);
        }
      }
    }
  }
  const hooksByFile = new Map<string, HookDef[]>();
  for (const hook of Object.values(model.hooks ?? {})) {
    if (hook.source.file !== undefined) {
      hooksByFile.set(hook.source.file, [...(hooksByFile.get(hook.source.file) ?? []), hook]);
    }
  }
  for (const [file, hooks] of hooksByFile) {
    for (const uri of hookFeatures(hooks, model, covered)) {
      entry(file).add(uri);
    }
  }
  return Object.fromEntries(Array.from(byFile, ([file, uris]) => [file, Array.from(uris).sort()]));
};

/** What the changed files reach in the project. */
export interface Affected {
  /** The features to verify, from those the plan covers. */
  readonly features: readonly string[];
  readonly notes: readonly string[];
  /**
   * The changed code files nothing placed: they are not a feature, step, support, event or config file, and no import graph was
   * given to place them. A caller that can build the graph does so when this is not empty and asks again.
   */
  readonly unplaced: readonly string[];
}

export interface AffectedOptions {
  /** Who imports whom in the project's event, support and step files. It places a code file that is none of those. */
  readonly graph?: ImportGraph | undefined;
  /** The caller runs the features (a rerun in watch mode), so an env file, which a run reads and a verification does not, reaches every feature. */
  readonly envFiles?: boolean | undefined;
  /**
   * What each file affected as of the previous load (a watch keeps it between runs). A changed file, and an entry reached through
   * a helper it imports, reaches those features as well as the ones its registrations reach now, so a hook that was removed or
   * narrowed reruns what it used to affect. Without it
   * (`verify --changed` has no previous load) a changed step file that now registers nothing and that nothing imports reaches the
   * whole selection.
   */
  readonly previous?: Consumers | undefined;
}

/**
 * Maps changed files to the features worth verifying, using the plan of the whole selection:
 *
 * - a changed feature file is itself;
 * - a changed step file reaches every feature with a scenario that binds to, is ambiguous between, or
 *   cannot see (out of scope) one of its definitions; every feature the file's node feeds that still has an undefined
 *   step, because a new definition may fix it or may be the wrong one; and every feature the node feeds with a step
 *   bound to a broader node's definition, because a definition removed from the file may have overridden it;
 *   It also counts as a change to the step, support, event and config files that import it (a helper it exports), and with
 *   `previous` it reaches the features it affected before the change, so a hook removed from it is not forgotten. A step file
 *   that registers nothing now, that nothing imports and that has no `previous` reaches the whole selection;
 * - a deleted step file reaches every feature its node feeds, since its definitions are gone;
 * - the config, the quarantine file, a support file or an event file reaches every feature: they apply everywhere
 *   (the quarantine file is checked against the whole project, so a change to it can expire or break any entry);
 * - any other code file is placed by the import graph, when one is given: it counts as a change to every step, support or
 *   event file that imports it, directly or through other files. One that no such file imports reaches nothing, and the notes
 *   say so. Without a graph it is left out, named in `unplaced`, because nothing else could place it.
 *
 * Only features the plan covers (selected scenarios) are returned.
 */
export const affectedFeatures = (
  changes: GitChanges,
  model: ProjectModel,
  plan: ProjectPlan,
  loaded: LoadedProject,
  options: AffectedOptions = {}
): Affected => {
  const covered = new Set(plan.scenarios.map((scenario) => scenario.uri));
  const configFile = toPosix(relative(loaded.root, loaded.configPath));
  const stepFiles = new Set(model.files?.steps ?? []);
  const everywhere = new Set([...(model.files?.support ?? []), ...(model.files?.events ?? []), configFile, QUARANTINE_FILE]);
  const deleted = new Set(changes.deleted);
  const nodeOfFeature = new Map(model.features.map((feature) => [feature.uri, feature.node]));
  const index = loaded.live?.index;
  const hooksByFile = new Map<string, HookDef[]>();
  for (const hook of Object.values(model.hooks ?? {})) {
    const file = hook.source.file;
    if (file !== undefined) {
      hooksByFile.set(file, [...(hooksByFile.get(file) ?? []), hook]);
    }
  }

  const features = new Set<string>();
  const notes: string[] = [];
  const unmapped: string[] = [];
  const neverImported: string[] = [];
  const emptied: string[] = [];
  let all: string | undefined;

  const reachedBy = (node: string, ids: ReadonlySet<StepId>): void => {
    for (const scenario of plan.scenarios) {
      const fed = feeds(node, scenario.node, model);
      for (const step of scenario.steps) {
        const used = [step.step, ...(step.steps ?? []), ...(step.shadows ?? []), ...(step.candidates ?? [])];
        // A definition removed from the file leaves no id behind, and its consumers may now bind to a broader one:
        // a step this node feeds that is bound to a broader node's definition might have been overridden here.
        const mayHaveBeenOverridden =
          fed && step.status === "bound" && step.step !== undefined && rankOf(model.steps[step.step]?.node ?? "root") < rankOf(node);
        if (used.some((id) => id !== undefined && ids.has(id)) || (step.status === "undefined" && fed) || mayHaveBeenOverridden) {
          features.add(scenario.uri);
          break;
        }
      }
    }
  };

  /**
   * The features the hooks a file registers apply to (see {@link hookFeatures}): a hook is a consumer as a step is. Returns
   * whether the file registers any hook.
   */
  const reachedByHooks = (file: string): boolean => {
    const registered = hooksByFile.get(file);
    if (registered === undefined) {
      return false;
    }
    for (const uri of hookFeatures(registered, model, covered)) {
      features.add(uri);
    }
    return true;
  };

  /**
   * A code file that registers no definition itself (a helper, or a shared suite listed as a step entry) counts as a change to
   * the step, support, event and config files that import it, through the import graph. Without a graph it is left unplaced.
   */
  const followImporters = (file: string, reachedAlready = false): boolean => {
    const graph = options.graph;
    if (graph === undefined) {
      unmapped.push(file);
      // Not known yet: the caller is asked again with a graph.
      return true;
    }
    const reachers = graph.importersOf(file);
    // A module that registers a hook is a hook source whether it is an entry or a helper an entry imports: when a changed file
    // reaches it through the imports, the hook's features are rerun, and so are the ones it applied to before.
    const hookSources = reachers.filter((importer) => hooksByFile.has(importer));
    for (const source of hookSources) {
      reachedByHooks(source);
      for (const uri of options.previous?.[source] ?? []) {
        if (covered.has(uri)) {
          features.add(uri);
        }
      }
    }
    const importers = reachers.filter((importer) => stepFiles.has(importer) || everywhere.has(importer));
    if (importers.length === 0) {
      if (hookSources.length > 0) {
        notes.push(`${file} is imported by ${hookSources.join(", ")}, which registers hooks: the features they apply to are verified.`);
        return true;
      }
      if (!reachedAlready) {
        neverImported.push(file);
      }
      return false;
    }
    notes.push(`${file} is imported by ${importers.join(", ")}: the features they reach are verified.`);
    for (const importer of importers) {
      place(importer, true);
    }
    return true;
  };

  /** Places one file. `viaGraph` is true for a step, support or event file reached through a helper it imports; it is then not followed to its own importers. */
  const place = (file: string, viaGraph: boolean): void => {
    // What the file affected before this change: a hook or a definition removed from it is not in the model any more. An entry
    // reached through a helper it imports has this too: a hook that takes its tag expression from the helper used to apply
    // to the features the old expression chose, and those are rerun with the ones the new expression chooses.
    for (const uri of options.previous?.[file] ?? []) {
      if (covered.has(uri)) {
        features.add(uri);
      }
    }
    if (nodeOfFeature.has(file)) {
      features.add(file);
    } else if (everywhere.has(file) || (options.envFiles === true && ENV_FILE.test(file))) {
      all ??= file;
    } else if (stepFiles.has(file)) {
      const ids = new Set(
        Object.entries(model.steps)
          .filter(([, step]) => step.source.file === file)
          .map(([id]) => id)
      );
      const node = index ? nodeIdOf(nodeForFile(index, file)) : "root";
      reachedBy(node, ids);
      const registersHooks = reachedByHooks(file);
      // The files that import a step entry are the ones whose definitions change with it (a helper it exports, a shared suite), so
      // they are followed whatever the entry registers; an importer is placed by its own definitions. A file that registers hooks
      // is a consumer itself: the features its hooks apply to are reached above.
      if (!viaGraph && CODE_FILE.test(file)) {
        const imported = followImporters(file, true);
        // A file that registers nothing and that nothing imports used to register something, or is of no use. Without the
        // previous load there is no telling what it used to affect, so the whole selection is covered.
        if (!imported && ids.size === 0 && !registersHooks && options.previous === undefined) {
          emptied.push(file);
        }
      }
    } else if (deleted.has(file) && CODE_FILE.test(file) && index) {
      const node = nodeIdOf(nodeForFile(index, file));
      for (const scenario of plan.scenarios) {
        if (feeds(node, scenario.node, model)) {
          features.add(scenario.uri);
        }
      }
      notes.push(`${file} was deleted: every feature its folder feeds is verified.`);
    } else if (CODE_FILE.test(file) && !viaGraph) {
      // A helper that registers hooks (imported by a step file) is a consumer of the features its hooks apply to.
      reachedByHooks(file);
      followImporters(file);
    }
  };

  for (const file of changes.changed) {
    place(file, false);
  }

  if (all !== undefined) {
    for (const uri of covered) {
      features.add(uri);
    }
    notes.push(`${all} applies to every feature: the whole selection is verified.`);
  }
  if (emptied.length > 0) {
    for (const uri of covered) {
      features.add(uri);
    }
    notes.push(
      `${emptied.join(", ")} registers nothing and no file imports ${emptied.length === 1 ? "it" : "them"}, and what ${emptied.length === 1 ? "it" : "they"} used to affect is not known: the whole selection is verified.`
    );
  }
  if (neverImported.length > 0) {
    notes.push(
      `Reaches no feature, because no step, support or event file imports ${neverImported.length === 1 ? "it" : "them"}: ${neverImported.join(", ")}.`
    );
  }
  if (unmapped.length > 0) {
    notes.push(
      `Left out, because they are not a feature, step, support, event or config file and no import graph places them: ${unmapped.join(", ")}.`
    );
  }
  return { features: Array.from(features).filter((uri) => covered.has(uri)).sort(), notes, unplaced: unmapped };
};

/**
 * `affectedFeatures`, and when a changed code file is none of the files the model lists, the import graph is built (esbuild, in
 * memory, over the event, support and step files) and the files are placed with it. A project whose files do not bundle gives no
 * graph: the files stay `unplaced` and every feature the plan covers is affected.
 */
export const affectedWithGraph = async (
  changes: GitChanges,
  model: ProjectModel,
  plan: ProjectPlan,
  loaded: LoadedProject,
  options: Pick<AffectedOptions, "envFiles" | "previous"> = {}
): Promise<Affected> => {
  const first = affectedFeatures(changes, model, plan, loaded, options);
  if (first.unplaced.length === 0) {
    return first;
  }
  const { events = [], support = [], steps = [] } = model.files ?? {};
  const graph = await buildImportGraph(
    // The config is an entry too: a file it imports (`settings.ts`) has the config as its importer, and a change to it applies
    // everywhere, as a change to the config does.
    [...events, ...support, ...steps].map((file) => resolve(loaded.root, file)).concat(loaded.configPath),
    { projectRoot: loaded.root, builder: loaded.resolved.builder }
  );
  if (graph !== undefined) {
    return affectedFeatures(changes, model, plan, loaded, { ...options, graph });
  }
  // Nothing can place the files, so they may reach anything: every feature the plan covers is affected, never none.
  const covered = new Set(plan.scenarios.map((scenario) => scenario.uri));
  return {
    features: [...new Set([...first.features, ...covered])].sort(),
    notes: [
      ...first.notes.filter((note) => !note.startsWith("Left out, because")),
      `The import graph could not be built, so ${first.unplaced.join(", ")} cannot be placed: every feature is affected.`,
    ],
    unplaced: first.unplaced,
  };
};

export const changedSummary = (changes: GitChanges, affected: Affected): VerifyChanged => ({
  since: changes.since,
  files: changes.changed,
  features: affected.features,
  notes: affected.notes,
});
