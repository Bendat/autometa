import { statSync } from "node:fs";
import { resolve } from "node:path";

import type { Config } from "@autometa/config";

import { requireConfig } from "../find-config";
import { loadProject, loadProjectSync, type LoadedProject, type LoadProjectSyncOptions } from "../load";
import { MANIFEST_ENV_VAR, readManifest } from "../manifest";
import { resolveProject, type ProjectModel, type ScopeIndex } from "../pure/core";
import { scopeIndexFor } from "../rc";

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

/** Projects this process resolved, by what picked them: ready ones and (async only) the ones being resolved. */
const resolvedProjects = new Map<string, ProjectHandle>();
const pendingProjects = new Map<string, Promise<ProjectHandle>>();

/**
 * Forgets the projects `getProject` resolved in this process. A watching host calls it when a file
 * is added or removed, so the next `getProject` lists the roots again. A manifest is not affected.
 */
export const clearProjectCache = (): void => {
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

  const cwd = resolve(options.cwd ?? process.cwd());
  const configPath = options.loaded
    ? resolve(options.loaded.path)
    : (options.config?.trim() ? requireConfig({ cwd, configPath: options.config, env }) : requireConfig({ cwd, env })).path;
  const key = JSON.stringify([
    configPath,
    mtime(configPath),
    options.profile ?? "",
    options.groups ?? [],
    options.modules ?? [],
    env.AUTOMETA_ENVIRONMENT ?? "",
    env.AUTOMETA_TAGS ?? "",
    env.CUCUMBER_FILTER_TAGS ?? "",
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
 *    and resolve. The result is kept for the worker and reused until the config file changes.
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
  const ready = resolvedProjects.get(source.key);
  if (ready) {
    return ready;
  }
  const cached = pendingProjects.get(source.key);
  if (cached) {
    return cached;
  }
  const pending = loadProject(source.load).then((loaded) => {
    const handle = inProcessHandle(loaded);
    resolvedProjects.set(source.key, handle);
    pendingProjects.delete(source.key);
    return handle;
  });
  pendingProjects.set(source.key, pending);
  pending.catch(() => pendingProjects.delete(source.key));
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
  const ready = resolvedProjects.get(source.key);
  if (ready) {
    return ready;
  }
  const handle = inProcessHandle(loadProjectSync(source.load));
  resolvedProjects.set(source.key, handle);
  return handle;
};
