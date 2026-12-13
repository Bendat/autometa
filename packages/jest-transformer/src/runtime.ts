import { featureEntrySync, type FeatureEntry } from "@autometa/project/runtime";

// What the generated module calls besides `loadFeature`. They are re-exported so the module requires one thing of
// the transformer's, by absolute path, and the host: these two are this package's own dependencies, found from this
// file under every package layout, where a project does not list them.
export { execute } from "@autometa/jest-executor";
export { coordinateRunnerFeature } from "@autometa/runner";

/** What the module the transformer generates for a feature file passes to `loadFeature`. */
export interface LoadFeatureOptions {
  /** The feature file, absolute. */
  readonly feature: string;
  /** The feature file's text, as Jest read it. */
  readonly source: string;
  /** Jest's `rootDir`: where the config search starts when no manifest is named. */
  readonly cwd: string;
  /** The transformer's `configPath` option, as the user wrote it. */
  readonly config?: string | undefined;
  /**
   * Imports one step or event file by its absolute path. The generated module passes its own
   * `require`, so Jest's transforms, module mapping and registry apply to every step file.
   */
  readonly load: (absoluteFile: string) => unknown;
}

/**
 * Places a feature on its node, requires the events and step files that node can see through Jest's
 * own `require`, and returns what the host needs to register the feature. Collection is synchronous,
 * as Jest needs it to be. The support roots load too, between the events and the steps.
 */
export const loadFeature = (options: LoadFeatureOptions): FeatureEntry =>
  featureEntrySync(options.feature, options.load, {
    cwd: options.cwd,
    ...(options.config ? { config: options.config } : {}),
    source: options.source,
    host: { name: "Jest", wholeRun: false, worker: "one test file" },
  });

export type { FeatureEntry };
