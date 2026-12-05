import { statSync } from "node:fs";
import { resolve } from "node:path";

import { requireConfig } from "../find-config";
import { loadProject } from "../load";
import { MANIFEST_ENV_VAR, readManifest } from "../manifest";
import { resolveProject, type ProjectModel, type ScopeIndex } from "../pure";
import { scopeIndexFor } from "../rc";

export interface GetProjectOptions {
  /** Where the config search starts when there is no manifest. Defaults to `process.cwd()`. */
  readonly cwd?: string | undefined;
  /** An explicit config file, as `-c` gives it. Else `AUTOMETA_CONFIG`, else the upward search. */
  readonly config?: string | undefined;
  /** The profile, as `-e` gives it. Else `AUTOMETA_ENVIRONMENT`, else the config's selector. */
  readonly profile?: string | undefined;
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

const inProcess = new Map<string, Promise<ProjectHandle>>();

/**
 * Forgets the projects `getProject` resolved in this process. A watching host calls it when a file
 * is added or removed, so the next `getProject` lists the roots again. A manifest is not affected.
 */
export const clearProjectCache = (): void => {
  inProcess.clear();
};

const mtime = (path: string): number => {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
};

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
  const env = options.env ?? process.env;
  const manifest = options.manifest?.trim() || env[MANIFEST_ENV_VAR]?.trim();
  if (manifest) {
    const path = resolve(options.cwd ?? process.cwd(), manifest);
    return handleFor(readManifest(path), "manifest", path);
  }

  const cwd = resolve(options.cwd ?? process.cwd());
  const found = options.config?.trim()
    ? requireConfig({ cwd, configPath: options.config, env })
    : requireConfig({ cwd, env });
  const key = JSON.stringify([
    found.path,
    mtime(found.path),
    options.profile ?? "",
    env.AUTOMETA_ENVIRONMENT ?? "",
    env.AUTOMETA_TAGS ?? "",
    env.CUCUMBER_FILTER_TAGS ?? "",
  ]);
  const cached = inProcess.get(key);
  if (cached) {
    return cached;
  }
  const pending = loadProject({
    cwd,
    config: found.path,
    ...(options.profile ? { profile: options.profile } : {}),
    env,
    features: false,
    fingerprints: false,
  }).then((loaded) => handleFor(resolveProject(loaded.input), "in-process"));
  inProcess.set(key, pending);
  pending.catch(() => inProcess.delete(key));
  return pending;
};
