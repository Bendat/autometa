import { relative, resolve, sep } from "node:path";

import picomatch from "picomatch";
import { SERIAL_BLANK_CODE, serialEntryPath } from "@autometa/config";
import { DiagnosticError } from "@autometa/errors";
import type { SimpleFeature, SimpleRule, SimpleScenario, SimpleScenarioOutline } from "@autometa/gherkin";
import { AM1027, toRelative, type ProjectDiagnostic, type ProjectModel } from "@autometa/project";

/** The tag that takes a feature file out of the parallel phase (D-146 item 1). Reserved on every host; plain under Vitest, Jest and Playwright. */
export const SERIAL_TAG = "@serial";

const writtenIn = (tags: readonly string[], tag: string): boolean => tags.includes(tag);

const scenarioCarries = (element: SimpleScenario | SimpleScenarioOutline, tag: string): boolean =>
  writtenIn(element.tags, tag) || ("exampleGroups" in element && element.exampleGroups.some((group) => writtenIn(group.tags, tag)));

const ruleCarries = (rule: SimpleRule, tag: string): boolean =>
  writtenIn(rule.tags, tag) || rule.elements.some((element) => scenarioCarries(element, tag));

/**
 * Whether a tag is written anywhere in a feature file: on the feature, a rule, a scenario or outline, or an Examples block. A
 * tag is whole and case-sensitive (`@serial` is not `@serialised` or `@Serial`). A parsed element's tags include its
 * ancestors', so a tag on the feature is found without walking the scenarios; a rule's and an Examples block's are not,
 * which is why they are read too.
 */
export const carriesTag = (feature: SimpleFeature, tag: string): boolean =>
  writtenIn(feature.tags, tag) ||
  feature.elements.some((element) => ("elements" in element ? ruleCarries(element, tag) : scenarioCarries(element, tag)));

/** What a `test.serial` list takes out of the parallel phase. */
export interface SerialMatches {
  /** The feature files the list covers, as they were given. */
  readonly files: ReadonlySet<string>;
  /** The entries that match no feature file (AM1027), in the list's order. */
  readonly unmatched: readonly string[];
}

const posix = (path: string): string => (sep === "\\" ? path.split("\\").join("/") : path);

/**
 * The path of `file` from the project root, with forward slashes: what an entry of `test.serial` is matched against. A feature
 * outside the root (`../shared/features/login.feature`) keeps its leading `../`, so an entry written the same way names it.
 */
const fromRoot = (projectRoot: string, file: string): string => posix(relative(projectRoot, resolve(projectRoot, file)));

/**
 * Which of `featureFiles` the entries of `test.serial` cover (D-146). An entry is a path or a glob relative to the project
 * root (the folder of the config file), and names a file, or a folder and everything under it; an entry may leave the root with
 * `../`, as a feature root or a group root may (`../shared/features`). An entry is matched against the feature files it is given,
 * not against the disk: it covers exactly the features the run has, so a feature under a hidden folder (`.specs/features`)
 * is covered by `"."`, by its folder, or by a glob, as one under any other folder is, and a folder of other files names none.
 */
export function matchSerialEntries(
  entries: readonly string[],
  projectRoot: string,
  featureFiles: readonly string[]
): SerialMatches {
  if (entries.length === 0) {
    return { files: new Set(), unmatched: [] };
  }
  const known = featureFiles.map((file) => ({ file, path: fromRoot(projectRoot, file) }));
  const files = new Set<string>();
  const unmatched: string[] = [];
  for (const entry of entries) {
    // `"./"` is the project root and is kept as `"."`; an entry that names no path never reaches a pattern (a pattern of "" or
    // "/**" is not relative to the project root).
    const base = serialEntryPath(entry);
    if (base === undefined) {
      throw new DiagnosticError(
        SERIAL_BLANK_CODE,
        `The test.serial entry ${JSON.stringify(entry)} names no path. An entry is a path or a glob relative to the project root: write "." for the whole project, or remove the entry.`,
        { exitCode: 2 }
      );
    }
    // The entry as a file or glob, and as a folder: `src/groups/billing` is not a glob that matches a file, `src/groups/billing/**`
    // is. `dot` is on because a hidden folder is a folder like any other: only the run's own feature list decides what is covered.
    const matches = base === "." ? () => true : picomatch([base, `${base}/**`], { dot: true });
    const covered = known.filter(({ path }) => matches(path));
    for (const { file } of covered) {
      files.add(file);
    }
    if (covered.length === 0) {
      unmatched.push(entry);
    }
  }
  return { files, unmatched };
}

/**
 * The AM1027 findings of a project (D-146 item 4): one warning for each entry of `test.serial` that matches none of the
 * project's feature files, in the list's order. `entry` is the entry's index in the list. The model holds the whole project's
 * feature files, whatever this run selected, and the resolved config; `verify` and the preflight report them.
 */
export function serialFindings(model: ProjectModel, projectRoot: string): ProjectDiagnostic[] {
  const entries = (model.config.data as { readonly test?: { readonly serial?: readonly string[] } } | undefined)?.test?.serial ?? [];
  if (entries.length === 0) {
    return [];
  }
  const featureFiles = model.features.map((feature) => resolve(projectRoot, feature.uri));
  const { unmatched } = matchSerialEntries(entries, projectRoot, featureFiles);
  return entries.flatMap((entry, index): ProjectDiagnostic[] =>
    unmatched.includes(entry)
      ? [
          {
            code: AM1027,
            severity: "warning",
            message:
              `The test.serial entry "${entry}" matches no feature file, so it makes no file run alone. ` +
              "An entry is a path or a glob relative to the project root, a file or a folder: check its spelling.",
            ...(model.config.path !== undefined ? { file: toRelative(projectRoot, model.config.path) } : {}),
            entry: index,
          },
        ]
      : []
  );
}
