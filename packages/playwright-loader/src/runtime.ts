import { extname, resolve } from "node:path";

import { featureEntry, getProject, type FeatureEntry, type ProjectHandle } from "@autometa/project/runtime";

// What the generated module calls besides `loadFeature`. They are re-exported so the module imports one thing of
// the loader's, by file URL, and the host: these two are this package's own dependencies, found from this file
// under every package layout, where a project does not list them.
export { execute } from "@autometa/playwright-executor";
export { coordinateRunnerFeature } from "@autometa/runner";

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

const posix = (file: string): string => file.replace(/\\/gu, "/");

/**
 * Whether an entry is a glob. Narrower than the project package's test on purpose: an `@` (as in
 * `node_modules/@org/steps/index.js`) is a scoped package here, not an extglob. It is also written out
 * because this module runs in Playwright's workers, where `@autometa/project/pure` (which brings in
 * the cucumber-expressions planner) is kept out.
 */
const hasGlobMagic = (input: string): boolean => /[*?{}[\]]/u.test(input);

const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"]);

/**
 * The files the config names one by one in `roots.steps`, `roots.support` (or another code root) or `events` (no glob, a code extension), as
 * absolute paths with forward slashes. A shared step module such as
 * `node_modules/@org/steps/index.js` is listed this way on purpose, so it is not a dependency that a
 * broad folder glob happened to find. The earlier loader returned explicit files before it applied its
 * exclusions, and so does this.
 */
export const explicitFiles = (project: ProjectHandle): ReadonlySet<string> => {
  const data = (project.model.config.data ?? {}) as {
    readonly roots?: Readonly<Record<string, readonly unknown[] | undefined>>;
    readonly events?: readonly unknown[];
  };
  const entries = [
    ...Object.entries(data.roots ?? {}).flatMap(([name, list]) => (name === "features" ? [] : Array.isArray(list) ? list : [])),
    ...(data.events ?? []),
  ];
  const files = new Set<string>();
  for (const entry of entries) {
    if (typeof entry === "string" && entry.trim() && !hasGlobMagic(entry) && CODE_EXTENSIONS.has(extname(entry).toLowerCase())) {
      files.add(posix(resolve(project.root, entry.trim())));
    }
  }
  return files;
};

/**
 * Files a steps root can match that are not step definitions: dependencies, and the test files of the
 * project itself (a Playwright spec that imports the features would import them again). The earlier
 * loader excluded the same two groups from its globs, and only from its globs: a file the config names
 * explicitly (`explicit`) is always a step file.
 */
export const isNotStepFile = (file: string, explicit: ReadonlySet<string> = new Set()): boolean => {
  const path = posix(file);
  if (explicit.has(path)) {
    return false;
  }
  if (path.split("/").includes("node_modules")) {
    return true;
  }
  const name = path.slice(path.lastIndexOf("/") + 1);
  return name.includes(".test.") || name.includes(".spec.");
};

/**
 * The tail of the load queue: settles when the last task given to `inCallOrder` has settled, whether it
 * fulfilled or rejected. Each task starts from it, so a task never starts while an earlier one is loading.
 */
let loadQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs `task` when every task given before it has settled, and resolves or rejects with its result. The
 * features of a spec file are loaded this way so they are declared to Playwright in the order the spec
 * imports them (D-116): each feature's module awaits its own load, and without the queue a feature whose
 * steps load quickly is declared before an earlier import whose steps are slower. A task that fails
 * rejects only its own caller; the next task still starts.
 */
export const inCallOrder = <T>(task: () => Promise<T>): Promise<T> => {
  const mine = loadQueue.then(
    () => task(),
    () => task()
  );
  loadQueue = mine.then(
    () => undefined,
    () => undefined
  );
  return mine;
};

/**
 * Places a feature on its node, imports the events and step files that node can see, and returns what
 * the host needs to register the feature. The support roots are imported too, between the events and
 * the steps. The bridge module is an ES module, so collection can wait for the imports. The loads run
 * one after another (`inCallOrder`), which is what keeps the features of one spec file in import order.
 */
export const loadFeature = (options: LoadFeatureOptions): Promise<FeatureEntry> =>
  inCallOrder(async () => {
    const project = await getProject({ cwd: options.cwd });
    const explicit = explicitFiles(project);
    return featureEntry(options.feature, (file) => (isNotStepFile(file, explicit) ? undefined : options.load(file)), {
      cwd: options.cwd,
      project,
      source: options.source,
      host: { name: "Playwright", wholeRun: false, worker: "one worker process" },
    });
  });

export type { FeatureEntry };
