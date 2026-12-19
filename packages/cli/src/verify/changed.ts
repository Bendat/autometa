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

/** The tag sets a scenario's rows run with: its own tags, or for an outline with tagged Examples blocks, one per block. */
const rowTagSets = (scenario: { readonly tags: readonly string[]; readonly exampleTags?: readonly (readonly string[])[] }): (readonly string[])[] =>
  scenario.exampleTags === undefined || scenario.exampleTags.length === 0
    ? [scenario.tags]
    : scenario.exampleTags.map((block) => [...scenario.tags, ...block]);

/**
 * The tag sets a feature's rule hooks run with: the feature's tags and one rule's, for each rule. Undefined when a scenario is
 * in a rule whose tags the model does not hold, so the caller reaches the feature rather than guess.
 */
const ruleTagSets = (
  featureTags: readonly string[],
  scenarios: readonly { readonly rule?: string; readonly ruleTags?: readonly string[] }[]
): (readonly string[])[] | undefined => {
  const sets: (readonly string[])[] = [];
  for (const scenario of scenarios) {
    if (scenario.rule === undefined) {
      continue;
    }
    if (scenario.ruleTags === undefined) {
      return undefined;
    }
    sets.push([...featureTags, ...scenario.ruleTags]);
  }
  return sets;
};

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
      // A run's row carries the outline's tags plus its Examples block's: one tag set per block, so a hook that targets a
      // block's tag reaches the outline.
      const scenarioTags = feature.scenarios.flatMap(rowTagSets);
      // A rule hook runs once per rule with the feature's and the rule's tags (the executor's scope chain), never its scenarios'.
      const tagSets = FEATURE_HOOKS.has(hook.kind)
        ? [feature.tags]
        : RULE_HOOKS.has(hook.kind)
          ? ruleTagSets(feature.tags, feature.scenarios)
          : scenarioTags.length > 0
            ? scenarioTags
            : [feature.tags];
      if (tagSets === undefined || tagSets.some((tags) => selects(tags))) {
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
   * What each module affected as of the previous load (a watch keeps it between runs), keyed by the module that registered the
   * definition or hook. It counts for every module in a changed file's closure, so a hook that was removed or narrowed reruns what
   * it used to affect. Without it (`verify --changed` has no previous load) a changed step file that now registers nothing and
   * that nothing places reaches the whole selection.
   */
  readonly previous?: Consumers | undefined;
  /**
   * What each module imported at the previous load (a watch keeps it between runs; `verify --changed` has none): its
   * {@link ImportGraph.importsOf}. A changed file that reached a module then and does not reach it now no longer connects to it
   * in the graph, so that module's `previous` consumers are added to the file's own: the file's change may be what cut them off.
   */
  readonly previousImports?: Pick<ImportGraph, "importsOf"> | undefined;
}

/**
 * Maps changed files to the features worth verifying, using the plan of the whole selection:
 *
 * - a changed feature file is itself;
 * - a deleted code file reaches what it affected before and every feature its folder feeds, since its definitions are gone;
 * - the config, the quarantine file, a support file or an event file reaches every feature: they apply everywhere
 *   (the quarantine file is checked against the whole project, so a change to it can expire or break any entry);
 * - any other code file (a step entry, a helper, a shared suite) follows one rule. The file and every module that imports it,
 *   directly or through others (its reverse-import closure), each contribute the features that use something they registered,
 *   as of now (a step definition or a hook whose registration source is that module, hooks by their tags) and as of the previous
 *   load (`previous`). A step entry also reaches every feature its node feeds that has an undefined step, because a new
 *   definition may fix it or may be the wrong one, and every feature it feeds with a step bound to a broader node's definition,
 *   because a definition removed from it may have overridden it. A module the file imported at the previous load
 *   (`previousImports`) and no longer reaches contributes what it affected then (`previous`), as the file's change may be what
 *   cut it off. A support, event or config file in the closure reaches every feature. A step entry that registers nothing, that nothing places and that has no `previous` reaches the whole selection. A
 *   helper whose closure contributes nothing reaches nothing, and the notes say so. Without a graph the file is left out, named
 *   in `unplaced`, because nothing else could place it.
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

  const stepIdsByFile = new Map<string, Set<StepId>>();
  for (const [id, step] of Object.entries(model.steps)) {
    const file = step.source.file;
    if (file !== undefined) {
      const ids = stepIdsByFile.get(file) ?? new Set<StepId>();
      ids.add(id);
      stepIdsByFile.set(file, ids);
    }
  }

  const features = new Set<string>();
  const notes: string[] = [];
  const unmapped: string[] = [];
  const unreached: { readonly file: string; readonly imported: boolean }[] = [];
  const emptied: string[] = [];
  let all: string | undefined;

  /**
   * The features with a scenario that uses one of `ids`. With a `node` (a step entry's own), also the features that node feeds
   * with a step still undefined, because a new definition may fix it or may be the wrong one, and the ones it feeds with a step
   * bound to a broader node's definition, because a definition removed from the file may have overridden it and leaves no id.
   */
  const usersOf = (ids: ReadonlySet<StepId>, node: string | undefined): Set<string> => {
    const reached = new Set<string>();
    for (const scenario of plan.scenarios) {
      const fed = node !== undefined && feeds(node, scenario.node, model);
      for (const step of scenario.steps) {
        const used = [step.step, ...(step.steps ?? []), ...(step.shadows ?? []), ...(step.candidates ?? [])];
        const mayHaveBeenOverridden =
          fed && step.status === "bound" && step.step !== undefined && rankOf(model.steps[step.step]?.node ?? "root") < rankOf(node);
        if (used.some((id) => id !== undefined && ids.has(id)) || (step.status === "undefined" && fed) || mayHaveBeenOverridden) {
          reached.add(scenario.uri);
          break;
        }
      }
    }
    return reached;
  };

  /**
   * What one module contributes, whatever kind of module it is: the features that use something registered by it (a step
   * definition or a hook whose registration source is this module, the one that called `Given` or `Before`; hooks by their
   * tags), and the features it affected as of the last run, because a definition or hook it no longer registers is not in the
   * model.
   */
  const contributionOf = (module: string): Set<string> => {
    const reached = new Set<string>();
    for (const uri of options.previous?.[module] ?? []) {
      if (covered.has(uri)) {
        reached.add(uri);
      }
    }
    const ids = stepIdsByFile.get(module);
    if (ids !== undefined || stepFiles.has(module)) {
      // A step entry also reaches what its node feeds that a definition added to or removed from it may change.
      const node = stepFiles.has(module) ? (index ? nodeIdOf(nodeForFile(index, module)) : "root") : undefined;
      for (const uri of usersOf(ids ?? new Set(), node)) {
        reached.add(uri);
      }
    }
    const registered = hooksByFile.get(module);
    if (registered !== undefined) {
      for (const uri of hookFeatures(registered, model, covered)) {
        reached.add(uri);
      }
    }
    return reached;
  };

  /**
   * The one rule for a changed code file: it and every module that imports it, directly or through others, contributes (see
   * {@link contributionOf}). A support, event or config file among them applies to every feature. Without a graph only the file
   * itself is known and it is left unplaced: the caller is asked again with one.
   */
  /**
   * What the file imported at the previous load and does not reach now (all of it, for a deleted file): each such module
   * contributes the features it affected then, since the file's change may be what cut it off. Returns those features.
   */
  const recoverDropped = (file: string, graph: Pick<ImportGraph, "importsOf">): Set<string> => {
    const reachedNow = new Set(graph.importsOf(file));
    const dropped = (options.previousImports?.importsOf(file) ?? []).filter((module) => !reachedNow.has(module));
    const recovered = new Set<string>();
    const lost: string[] = [];
    for (const module of dropped) {
      const affectedBefore = (options.previous?.[module] ?? []).filter((uri) => covered.has(uri));
      for (const uri of affectedBefore) {
        recovered.add(uri);
        features.add(uri);
      }
      if (affectedBefore.length > 0) {
        lost.push(module);
      }
    }
    if (lost.length > 0) {
      notes.push(`${file} no longer imports ${lost.join(", ")}: the features they affected at the last run are verified.`);
    }
    return recovered;
  };

  /**
   * What the file reaches now and did not at the previous load: each such module contributes what it affects now, since its
   * registrations run from this load on. Nothing is known to be new without the previous load's imports. Returns those features.
   */
  const reachAdded = (file: string, graph: Pick<ImportGraph, "importsOf">): Set<string> => {
    const reached = new Set<string>();
    if (options.previousImports === undefined) {
      return reached;
    }
    const before = new Set(options.previousImports.importsOf(file));
    const gained: string[] = [];
    for (const module of graph.importsOf(file).filter((candidate) => !before.has(candidate))) {
      const contributed = contributionOf(module);
      for (const uri of contributed) {
        reached.add(uri);
        features.add(uri);
      }
      if (everywhere.has(module)) {
        all ??= module;
      }
      if (contributed.size > 0 || everywhere.has(module)) {
        gained.push(module);
      }
    }
    if (gained.length > 0) {
      notes.push(`${file} now imports ${gained.join(", ")}: the features they affect now are verified.`);
    }
    return reached;
  };

  const placeCode = (file: string): void => {
    const graph = options.graph;
    if (graph === undefined) {
      unmapped.push(file);
    }
    const importers = graph?.importersOf(file) ?? [];
    const reached = new Set<string>();
    const mentioned: string[] = [];
    if (graph !== undefined) {
      for (const uri of [...recoverDropped(file, graph), ...reachAdded(file, graph)]) {
        reached.add(uri);
      }
    }
    for (const module of [file, ...importers]) {
      const contributed = contributionOf(module);
      for (const uri of contributed) {
        reached.add(uri);
        features.add(uri);
      }
      const applies = everywhere.has(module);
      if (applies) {
        all ??= module;
      }
      if (module !== file && (contributed.size > 0 || applies || stepFiles.has(module))) {
        mentioned.push(module);
      }
    }
    if (mentioned.length > 0) {
      notes.push(`${file} is imported by ${mentioned.join(", ")}: the features they reach are verified.`);
    }
    if (graph === undefined) {
      return;
    }
    if (stepFiles.has(file)) {
      // A step file that registers nothing and that nothing places used to register something, or is of no use: without the
      // previous load there is no telling which, so the whole selection is covered.
      const placed = importers.some((module) => stepFiles.has(module) || everywhere.has(module) || hooksByFile.has(module));
      if (!placed && !stepIdsByFile.has(file) && !hooksByFile.has(file) && options.previous === undefined) {
        emptied.push(file);
      }
    } else if (reached.size === 0 && all === undefined) {
      unreached.push({ file, imported: importers.length > 0 });
    }
  };

  /** Places one changed file. */
  const place = (file: string): void => {
    if (nodeOfFeature.has(file)) {
      features.add(file);
    } else if (everywhere.has(file) || (options.envFiles === true && ENV_FILE.test(file))) {
      all ??= file;
    } else if (deleted.has(file) && CODE_FILE.test(file) && index) {
      // Its definitions are gone: what it and the modules it imported affected as of the last run, and everything its
      // folder feeds.
      if (options.graph !== undefined) {
        recoverDropped(file, options.graph);
      }
      for (const uri of options.previous?.[file] ?? []) {
        if (covered.has(uri)) {
          features.add(uri);
        }
      }
      const node = nodeIdOf(nodeForFile(index, file));
      for (const scenario of plan.scenarios) {
        if (feeds(node, scenario.node, model)) {
          features.add(scenario.uri);
        }
      }
      notes.push(`${file} was deleted: every feature its folder feeds is verified.`);
    } else if (CODE_FILE.test(file)) {
      placeCode(file);
    }
  };

  for (const file of changes.changed) {
    place(file);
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
  for (const imported of [false, true]) {
    const files = unreached.filter((entry) => entry.imported === imported).map((entry) => entry.file);
    if (files.length > 0) {
      notes.push(
        imported
          ? `Reaches no feature, because no feature uses anything defined in ${files.length === 1 ? "it" : "them"} or in a file that imports ${files.length === 1 ? "it" : "them"}: ${files.join(", ")}.`
          : `Reaches no feature, because no step, support or event file imports ${files.length === 1 ? "it" : "them"}: ${files.join(", ")}.`
      );
    }
  }
  if (unmapped.length > 0) {
    notes.push(
      `Left out, because they are not a feature, step, support, event or config file and no import graph places them: ${unmapped.join(", ")}.`
    );
  }
  return { features: Array.from(features).filter((uri) => covered.has(uri)).sort(), notes, unplaced: unmapped };
};

/**
 * The import graph of the project's event, support and step files and its config (esbuild, in memory), or `undefined` when they
 * do not bundle. A watch keeps its edges between runs.
 */
export const buildProjectImportGraph = (model: ProjectModel, loaded: LoadedProject): Promise<ImportGraph | undefined> => {
  const { events = [], support = [], steps = [] } = model.files ?? {};
  return buildImportGraph(
    // The config is an entry too: a file it imports (`settings.ts`) has the config as its importer, and a change to it applies
    // everywhere, as a change to the config does.
    [...events, ...support, ...steps].map((file) => resolve(loaded.root, file)).concat(loaded.configPath),
    { projectRoot: loaded.root, builder: loaded.resolved.builder }
  );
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
  options: Pick<AffectedOptions, "envFiles" | "previous" | "previousImports" | "graph"> = {}
): Promise<Affected> => {
  if (options.graph !== undefined) {
    // The caller built the graph already (a watch builds one every run, to keep its edges).
    return affectedFeatures(changes, model, plan, loaded, options);
  }
  const first = affectedFeatures(changes, model, plan, loaded, options);
  if (first.unplaced.length === 0) {
    return first;
  }
  const graph = await buildProjectImportGraph(model, loaded);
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
