import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { projectCacheKey, resolveProjectCacheDir } from "./cache-dir";
import { AM1011, ProjectError } from "./diagnostics";
import { sha1, toPosix, type ProjectModel } from "./pure/core";

/** The environment variable that names the manifest a runner should read; `autometa run` sets it. */
export const MANIFEST_ENV_VAR = "AUTOMETA_MANIFEST";

/** The schema a manifest must declare. */
export const MANIFEST_SCHEMA = "autometa.project/v1";

export interface WriteManifestOptions {
  /** Where to write. Defaults to the project's cache folder (`resolveProjectCacheDir`). */
  readonly cacheDir?: string | undefined;
  /** Environment for the cache folder lookup. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
  /**
   * How many manifests to keep for the project: the newest `keep` by modification time, the one just
   * written always among them. Older ones in the project's folder are deleted when a manifest is
   * written (D-53). Defaults to {@link MANIFESTS_KEPT}. A value below 1 is read as 1.
   */
  readonly keep?: number | undefined;
}

/** How many manifests a project keeps in the cache folder (D-53): the newest ten. */
export const MANIFESTS_KEPT = 10;

/** The manifest's text: what is written, and what its file name is a hash of. */
const serializeManifest = (model: ProjectModel): string => `${JSON.stringify(model, null, 2)}\n`;

const pathForText = (model: ProjectModel, text: string, options: WriteManifestOptions): string =>
  join(
    options.cacheDir ?? resolveProjectCacheDir(model.root, options.env),
    "manifests",
    projectCacheKey(model.root),
    `${model.rev}-${sha1(text).slice(0, 16)}.json`
  );

/**
 * `<cache folder>/manifests/<project key>/<rev>-<content hash>.json`: one file per distinct manifest, so
 * runs never overwrite each other's. The name carries a hash of the manifest's own text, because `rev`
 * alone cannot tell two manifests apart: it names the selection, and a preflight loads without
 * fingerprints, so it leaves out the feature text and the recorded bindings, which a worker executes. Two
 * overlapping runs whose features differ would have shared a file, and the older could have replaced the
 * newer under workers that were about to read it. Hashing the text makes that impossible by construction,
 * whatever the model comes to hold; the same model still gives the same file. `rev` stays in the name for
 * people reading the folder.
 *
 * The project key is a hash of the project root, which `rev` leaves out so it means the same on every
 * machine: two checkouts that share a cache folder and have identical files have the same `rev`, and
 * must not share a manifest, because it records the absolute root.
 */
export const manifestPathFor = (model: ProjectModel, options: WriteManifestOptions = {}): string =>
  pathForText(model, serializeManifest(model), options);

/** A manifest's file name: the model's `rev`, a hash of its text (older files have none) and `.json`. Anything else in the folder is not ours to delete. */
const REVISION_FILE = /^[0-9a-f]+(-[0-9a-f]+)?\.json$/u;

/**
 * Deletes all but the newest `keep` manifests (`<rev>-<hash>.json`) in one project's folder, by modification
 * time, and never `except`, the file just written. A manifest the filesystem will not let go of stays; a
 * failure to prune is never a failure to write. Returns the paths it deleted.
 */
const pruneManifests = (folder: string, keep: number, except: string): string[] => {
  const manifests: { readonly path: string; readonly modified: number }[] = [];
  try {
    for (const entry of readdirSync(folder)) {
      if (!REVISION_FILE.test(entry)) {
        continue;
      }
      const path = join(folder, entry);
      try {
        manifests.push({ path, modified: statSync(path).mtimeMs });
      } catch {
        // Gone already (another run pruned it): nothing to keep or delete.
      }
    }
  } catch {
    return [];
  }
  // Newest first; a tie (two writes inside the clock's resolution) is broken by name so the choice is stable.
  manifests.sort((a, b) => b.modified - a.modified || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const kept = new Set<string>([except]);
  for (const manifest of manifests) {
    if (kept.size >= keep) {
      break;
    }
    kept.add(manifest.path);
  }
  const deleted: string[] = [];
  for (const manifest of manifests) {
    if (kept.has(manifest.path)) {
      continue;
    }
    try {
      rmSync(manifest.path, { force: true });
      deleted.push(manifest.path);
    } catch {
      // Open elsewhere (Windows) or read-only: leave it for the next write.
    }
  }
  return deleted;
};

/**
 * Writes the model as the manifest workers read, and returns its absolute path. The file is named by
 * `manifestPathFor` (the model's `rev` and a hash of its text); writing the same model twice gives the same file. It is written to a temporary
 * file and renamed, so a reader never sees half a manifest. The manifest holds no env values.
 *
 * Writing prunes: the project keeps its newest {@link MANIFESTS_KEPT} manifests (`options.keep`), so a
 * cache folder does not grow by one file per profile, selection and edit.
 */
export const writeManifest = (model: ProjectModel, options: WriteManifestOptions = {}): string => {
  const text = serializeManifest(model);
  const path = resolve(pathForText(model, text, options));
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${Date.now().toString(36)}.tmp`;
  writeFileSync(temporary, text, "utf8");
  renameSync(temporary, path);
  pruneManifests(dirname(path), Math.max(1, Math.floor(options.keep ?? MANIFESTS_KEPT)), path);
  return path;
};

const cache = new Map<string, { readonly signature: string; readonly model: ProjectModel }>();

const unreadable = (path: string, reason: string): ProjectError =>
  new ProjectError([
    {
      code: AM1011,
      severity: "error",
      message:
        `The manifest at "${toPosix(path)}" cannot be used: ${reason}. ` +
        `It was named by ${MANIFEST_ENV_VAR}. Run the command through \`autometa run\` again, ` +
        `or unset ${MANIFEST_ENV_VAR} so the runner resolves the project itself.`,
      manifestPath: toPosix(path),
    },
  ]);

/**
 * Reads a manifest. Throws AM1011 when the file cannot be read, is not JSON, or does not declare
 * the `autometa.project/v1` schema. A manifest read twice from an unchanged file is parsed once.
 */
export const readManifest = (path: string): ProjectModel => {
  const absolute = resolve(path);
  let signature: string;
  try {
    const stats = statSync(absolute);
    signature = `${stats.size}:${stats.mtimeMs}`;
  } catch (error) {
    throw unreadable(absolute, `the file cannot be read (${(error as NodeJS.ErrnoException).code ?? "unknown error"})`);
  }
  const cached = cache.get(absolute);
  if (cached?.signature === signature) {
    return cached.model;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(absolute, "utf8"));
  } catch (error) {
    throw unreadable(absolute, `it is not valid JSON (${(error as Error).message})`);
  }
  const schema = (parsed as { schema?: unknown } | null)?.schema;
  if (schema !== MANIFEST_SCHEMA) {
    throw unreadable(
      absolute,
      typeof schema === "string"
        ? `it uses schema "${schema}", and this version of Autometa reads "${MANIFEST_SCHEMA}"`
        : `it does not declare a schema, and this version of Autometa reads "${MANIFEST_SCHEMA}"`
    );
  }
  const model = parsed as ProjectModel;
  cache.set(absolute, { signature, model });
  return model;
};
