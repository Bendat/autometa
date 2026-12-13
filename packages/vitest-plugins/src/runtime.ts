import { featureEntry, type FeatureEntry } from "@autometa/project/runtime";

// What the generated module calls besides `loadFeature`. They are re-exported so the module imports one thing of
// the plugin's, by absolute path, and the host: these two are this package's own dependencies, found from this file
// under every package layout, where a project does not list them.
export { execute } from "@autometa/vitest-executor";
export { coordinateRunnerFeature } from "@autometa/runner";

/** What the module the plugin generates for a feature file passes to `loadFeature`. */
export interface LoadFeatureOptions {
  /** The feature file, absolute. */
  readonly feature: string;
  /** The feature file's text, as Vite read it. */
  readonly source: string;
  /** The Vite root: where the config search starts when no manifest is named. */
  readonly cwd: string;
  /**
   * One lazy import per step or event file, keyed by the file's absolute path with forward slashes.
   * The imports are Vite's, so its transforms, aliases and caches apply to every step file.
   */
  readonly loaders: Readonly<Record<string, () => unknown>>;
}

/**
 * Places a feature on its node, imports the events, support and step files that node can see through
 * Vite's own loaders (in that order, as the standalone runtime does), and returns what the host needs
 * to register the feature.
 */
export const loadFeature = (options: LoadFeatureOptions): Promise<FeatureEntry> =>
  featureEntry(
    options.feature,
    (file) => {
      const load = options.loaders[file.replace(/\\/gu, "/")];
      if (!load) {
        throw new Error(
          `[autometa] The step file "${file}" was not given to Vite by the Autometa plugin. ` +
            "This happens when the file was added after the dev server started; restart it."
        );
      }
      return load();
    },
    { cwd: options.cwd, source: options.source, host: { name: "Vitest", wholeRun: false, worker: "one test file" } }
  );

export type { FeatureEntry };
