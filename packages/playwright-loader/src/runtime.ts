import { featureEntry, type FeatureEntry } from "@autometa/project/runtime";

/** What the module the loader generates for a feature file passes to `loadFeature`. */
export interface LoadFeatureOptions {
  /** The feature file, absolute. */
  readonly feature: string;
  /** The feature file's text. */
  readonly source: string;
  /** The folder Playwright runs from: where the config search starts when no manifest is named. */
  readonly cwd: string;
  /** Imports one step or event file by its absolute path, through Playwright's own module loading. */
  readonly load: (absoluteFile: string) => unknown;
}

/**
 * Files a steps root can match that are not step definitions: dependencies, and the test files of the
 * project itself (a Playwright spec that imports the features would import them again). The earlier
 * loader excluded the same two groups from its globs.
 */
export const isNotStepFile = (file: string): boolean => {
  const posix = file.replace(/\\/gu, "/");
  if (posix.split("/").includes("node_modules")) {
    return true;
  }
  const name = posix.slice(posix.lastIndexOf("/") + 1);
  return name.includes(".test.") || name.includes(".spec.");
};

/**
 * Places a feature on its node, imports the events and step files that node can see, and returns what
 * the host needs to register the feature. The support roots are not imported, as the Playwright loader
 * never has. The bridge module is an ES module, so collection can wait for the imports.
 */
export const loadFeature = (options: LoadFeatureOptions): Promise<FeatureEntry> =>
  featureEntry(options.feature, (file) => (isNotStepFile(file) ? undefined : options.load(file)), {
    cwd: options.cwd,
    source: options.source,
    roots: ["events", "steps"],
  });

export type { FeatureEntry };
