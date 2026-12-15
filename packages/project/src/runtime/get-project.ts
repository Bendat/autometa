import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import type { Config } from "@autometa/config";

import { requireConfig } from "../find-config";
import { loadProject, loadProjectSync, type LoadedProject, type LoadProjectSyncOptions } from "../load";
import { MANIFEST_ENV_VAR, readManifest } from "../manifest";
import { QUARANTINE_FILE, resolveProject, utcDay, type ProjectModel, type ScopeIndex } from "../pure/core";
import { scopeIndexFor } from "../run";

export interface GetProjectOptions {
  /** Where the config search starts when there is no manifest. Defaults to `process.cwd()`. */
  readonly cwd?: string | undefined;
  /** An explicit config file, as `-c` gives it. Else `AUTOMETA_CONFIG`, else the upward search. */
  readonly config?: string | undefined;
  /** The profile, as `-e` gives it. Else `AUTOMETA_ENVIRONMENT`, else the config's selector. */
  readonly profile?: string | undefined;
  /**
   * A config the caller has already loaded (the CLI's standalone runtime has), so the project is
   * resolved from that instance: the config file is not searched for or run a second time.
   * `config` and `AUTOMETA_CONFIG` are then ignored. A manifest still wins when one is named.
   */
  readonly loaded?: { readonly config: Config; readonly path: string } | undefined;
  /** `-g` and `-m` as `loadProject` takes them: they narrow the file lists when the config has `modules.relativeRoots`. */
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  /** A manifest to read. Defaults to the file `AUTOMETA_MANIFEST` names. */
  readonly manifest?: string | undefined;
  /**
   * A model the caller already resolved, such as the one `autometa run`'s preflight produced: used as it
   * is, with no config search, no load and no manifest file. A manifest (`manifest` or `AUTOMETA_MANIFEST`)
   * still wins. The standalone runtime runs in the process that ran the preflight, so it is handed the
   * model, bindings included, instead of reading it back from disk.
   */
  readonly model?: ProjectModel | undefined;
  /** Environment to read the variables from. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
}

/** The model a runner works from and where it came from. */
export interface ProjectHandle {
  readonly model: ProjectModel;
  /** The scope rules' view of the model's config. */
  readonly index: ScopeIndex;
  /** The project root: the config's folder. */
  readonly root: string;
  /** `manifest` when the model was read from a manifest file, `in-process` when this process resolved it. */
  readonly source: "manifest" | "in-process";
  /** The manifest file, when `source` is `manifest`. */
  readonly manifestPath?: string | undefined;
}

const handleFor = (model: ProjectModel, source: ProjectHandle["source"], manifestPath?: string): ProjectHandle => ({
  model,
  index: scopeIndexFor(model.root, model.config.data),
  root: model.root,
  source,
  manifestPath,
});

/**
 * The feature files a project's quarantine entries were matched to, as they were when the project loaded: path, modified
 * time and size. What an entry names is read from a feature's contents (scenario names, ids, lines, example rows), which the
 * cache key does not see, so a cached project is used again only while these files are as they were.
 */
type FeatureStamp = readonly (readonly [path: string, mtimeMs: number, size: number])[];

/** A project this process resolved, and the feature files its quarantine matches depend on (none without entries). */
interface ResolvedProject {
  readonly handle: ProjectHandle;
  readonly stamp: FeatureStamp;
}

/** Projects this process resolved, by what picked them: ready ones and (async only) the ones being resolved. */
const resolvedProjects = new Map<string, ResolvedProject>();
const pendingProjects = new Map<string, Promise<ProjectHandle>>();
/** Bumped by `clearProjectCache`: a load that started before it must not publish its result after it. */
let generation = 0;

/** A number for each config instance a caller supplies, so two instances for one path are two cache keys. */
const configIds = new WeakMap<object, number>();
let nextConfigId = 0;
const configIdOf = (config: object): number => {
  let id = configIds.get(config);
  if (id === undefined) {
    id = ++nextConfigId;
    configIds.set(config, id);
  }
  return id;
};

/**
 * Forgets the projects `getProject` resolved in this process. A watching host calls it when a file
 * is added or removed, so the next `getProject` lists the roots again. A manifest is not affected.
 */
export const clearProjectCache = (): void => {
  generation += 1;
  resolvedProjects.clear();
  pendingProjects.clear();
};

const mtime = (path: string): number => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

const statOf = (path: string): readonly [string, number, number] => {
  try {
    const found = statSync(path);
    return [path, found.mtimeMs, found.size];
  } catch {
    return [path, 0, -1];
  }
};

/**
 * The stamp of a freshly loaded project: the feature files its quarantine entries were matched to, and those that did not
 * parse and so were not. Empty when the project has no entries, because then no feature's contents decide what the file
 * holds. `undefined` when a file changed after `startedAt` (the load may have read it before the change), so the project is
 * returned to its caller but not kept.
 */
const stampOf = (loaded: LoadedProject, startedAt: number): FeatureStamp | undefined => {
  const quarantine = loaded.input.quarantine;
  if (quarantine === undefined || quarantine.entries.length === 0) {
    return [];
  }
  // A feature that did not parse is stamped too: it holds no entry's match now, and may once it is repaired.
  const uris = [
    ...(quarantine.against ?? loaded.input.features).map((feature) => feature.uri),
    ...(loaded.quarantineUnparsed ?? []),
    ...(loaded.unparsed ?? []).map((feature) => feature.uri),
  ];
  const stamp = [...new Set(uris)].map((uri) => statOf(resolve(loaded.root, uri)));
  return stamp.some(([, mtimeMs]) => mtimeMs > startedAt) ? undefined : stamp;
};

/** True while every feature file of the stamp is as it was when the project loaded. */
const isCurrent = (stamp: FeatureStamp): boolean =>
  stamp.every(([path, mtimeMs, size]) => {
    const [, nowMs, nowSize] = statOf(path);
    return nowMs === mtimeMs && nowSize === size;
  });

/** The cached project for a key, or `undefined` when there is none or a feature its quarantine matches has changed since. */
const readyFor = (key: string): ProjectHandle | undefined => {
  const ready = resolvedProjects.get(key);
  if (ready === undefined) {
    return undefined;
  }
  if (isCurrent(ready.stamp)) {
    return ready.handle;
  }
  resolvedProjects.delete(key);
  return undefined;
};

/** Where the project comes from: a manifest that is already read, or a config to resolve in this process. */
type Source =
  | { readonly kind: "manifest"; readonly handle: ProjectHandle }
  | { readonly kind: "in-process"; readonly key: string; readonly load: LoadProjectSyncOptions };

/** The one rule for choosing the source, shared by `getProject` and `getProjectSync`. */
const sourceFor = (options: GetProjectOptions): Source => {
  const env = options.env ?? process.env;
  const manifest = options.manifest?.trim() || env[MANIFEST_ENV_VAR]?.trim();
  if (manifest) {
    const path = resolve(options.cwd ?? process.cwd(), manifest);
    return { kind: "manifest", handle: handleFor(readManifest(path), "manifest", path) };
  }

  if (options.model) {
    return { kind: "manifest", handle: handleFor(options.model, "in-process") };
  }

  const cwd = resolve(options.cwd ?? process.cwd());
  const configPath = options.loaded
    ? resolve(options.loaded.path)
    : (options.config?.trim() ? requireConfig({ cwd, configPath: options.config, env }) : requireConfig({ cwd, env })).path;
  const quarantineMtime = mtime(join(dirname(configPath), QUARANTINE_FILE));
  const key = JSON.stringify([
    configPath,
    mtime(configPath),
    // The quarantine file is part of what the project resolves to: a watching host that edits it sees the change.
    quarantineMtime,
    // So is the UTC day its entries are read on: an entry holds through its `expires` day, so a process that stays up past
    // midnight UTC resolves the file again. Without a quarantine file the day decides nothing and is left out.
    quarantineMtime === 0 ? "" : utcDay(new Date()),
    // A config the caller supplies is part of the identity: a host that hands in an updated instance for
    // the same path must not be given the project the previous instance resolved.
    options.loaded ? configIdOf(options.loaded.config) : 0,
    options.profile ?? "",
    options.groups ?? [],
    options.modules ?? [],
    env.AUTOMETA_ENVIRONMENT ?? "",
    env.AUTOMETA_TAGS ?? "",
    env.CUCUMBER_FILTER_TAGS ?? "",
    env.AUTOMETA_NO_EXCLUDE ?? "",
  ]);
  return {
    kind: "in-process",
    key,
    load: {
      cwd,
      ...(options.loaded ? { loaded: options.loaded } : { config: configPath }),
      ...(options.profile ? { profile: options.profile } : {}),
      ...(options.groups && options.groups.length > 0 ? { groups: options.groups } : {}),
      ...(options.modules && options.modules.length > 0 ? { modules: options.modules } : {}),
      env,
      features: false,
      fingerprints: false,
    },
  };
};

const inProcessHandle = (loaded: LoadedProject): ProjectHandle => handleFor(resolveProject(loaded.input), "in-process");

/**
 * The project a runner works from, by one rule:
 *
 * 1. `AUTOMETA_MANIFEST` (or `options.manifest`) names a readable manifest declaring
 *    `autometa.project/v1`: use it. An unreadable one, or one with another schema, is AM1011.
 * 2. Otherwise resolve the project in this process with the same code: find the config
 *    (`AUTOMETA_CONFIG`, then upward from `cwd`), run it under the profile (`AUTOMETA_ENVIRONMENT`),
 *    and resolve. The result is kept for the worker and reused until the config file changes, or,
 *    for a project with a quarantine file, until a feature file the file's entries were matched to does.
 *
 * Both paths run the same functions, so a runner started directly (`npx vitest run`) and one
 * started by `autometa run` agree on a feature's node and the files it loads. The in-process path
 * does not run step files and does not parse features: it needs only the config and the file lists.
 */
export const getProject = async (options: GetProjectOptions = {}): Promise<ProjectHandle> => {
  const source = sourceFor(options);
  if (source.kind === "manifest") {
    return source.handle;
  }
  const ready = readyFor(source.key);
  if (ready) {
    return ready;
  }
  const cached = pendingProjects.get(source.key);
  if (cached) {
    return cached;
  }
  const started = generation;
  const startedAt = Date.now();
  const pending: Promise<ProjectHandle> = loadProject(source.load).then((loaded) => {
    const handle = inProcessHandle(loaded);
    const stamp = stampOf(loaded, startedAt);
    // `clearProjectCache` ran while this was listing the roots: the files it saw may be out of date, so
    // it is returned to the callers that asked before the clear, and not kept for the ones after.
    if (generation === started && stamp !== undefined) {
      resolvedProjects.set(source.key, { handle, stamp });
    }
    if (pendingProjects.get(source.key) === pending) {
      pendingProjects.delete(source.key);
    }
    return handle;
  });
  pendingProjects.set(source.key, pending);
  pending.catch(() => {
    if (pendingProjects.get(source.key) === pending) {
      pendingProjects.delete(source.key);
    }
  });
  return pending;
};

/**
 * `getProject` without a promise, for hosts that load a feature synchronously (Jest, and Playwright
 * when it loads CommonJS). The same rule, the same functions and the same cache; only the file lists
 * are read with the synchronous glob. A manifest is read as it always is, synchronously.
 */
export const getProjectSync = (options: GetProjectOptions = {}): ProjectHandle => {
  const source = sourceFor(options);
  if (source.kind === "manifest") {
    return source.handle;
  }
  const ready = readyFor(source.key);
  if (ready) {
    return ready;
  }
  const startedAt = Date.now();
  const loaded = loadProjectSync(source.load);
  const handle = inProcessHandle(loaded);
  const stamp = stampOf(loaded, startedAt);
  if (stamp !== undefined) {
    resolvedProjects.set(source.key, { handle, stamp });
  }
  return handle;
};
