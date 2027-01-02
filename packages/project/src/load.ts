import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

import { resolveEnvironmentOverride, resolveNoExclude, resolveTagFilterOverride, type Config, type ExecutorConfig } from "@autometa/config";
import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import {
  GherkinParseError,
  parseGherkin,
  type SimpleFeature,
  type SimpleRule,
  type SimpleScenarioOutline,
  type SimpleStep,
} from "@autometa/gherkin";
import jiti, { type JITIOptions } from "jiti";
import babelTransform from "jiti/dist/babel.js";

import { ProjectError, configLoadFailure } from "./diagnostics";
import { importIntrospected, type DetectorStrictness } from "./introspect";
import { requireConfig } from "./find-config";
import { recordProjectRoot } from "./project-root";
import { INLINE_MAP, forgetRewrittenMap, keepRewrittenMap } from "./rewritten-maps";
import {
  MAX_EXPANSIONS,
  QUARANTINE_FILE,
  parseQuarantine,
  resolveProject,
  utcDay,
  type EmptyBlock,
  type FeatureInput,
  type ModeTagUse,
  type ReservedTagUse,
  type ProfileModel,
  type ProjectDiagnostic,
  type ProjectFiles,
  type ProjectInput,
  type ProjectModel,
  type QuarantineInput,
  type ScenarioInput,
  type ScenarioStep,
  type SelectionInput,
  type StepKeyword,
  toPosix,
} from "./pure/core";
import { emptyDefinitions, scopeIndexFor, type LiveDefinitions } from "./run";
import { expandRoots, expandRootsSync, stepRootPatterns, toRelative, type RootFiles } from "./roots";
import { collectTreeDefinitions, isTreeProject, readTreeRegistry, resetTreeRegistry, withTreeRegistry, type TreeLive } from "./tree";
import { checkUnknownKeys } from "./unknown-keys";

export interface LoadProjectOptions {
  /** Where the config search starts, and what `config` is relative to. Defaults to `process.cwd()`. */
  readonly cwd?: string | undefined;
  /** An explicit config file (`-c`), relative to `cwd`. Else `AUTOMETA_CONFIG`, else the upward search. */
  readonly config?: string | undefined;
  /** The profile (`-e`). Else `AUTOMETA_ENVIRONMENT`, else the config's selector, else `default`. */
  readonly profile?: string | undefined;
  /**
   * A tag expression that overrides `test.tagFilter` in the resolved config, as `--tags` does. Else
   * `AUTOMETA_TAGS`, then `CUCUMBER_FILTER_TAGS`, which `Config.resolve` reads from `process.env`.
   * `autometa run` passes its own `--tags` so the manifest it writes carries the filter the run uses.
   */
  readonly tags?: string | undefined;
  /**
   * Leave `test.exclude` out of the resolved config, as `autometa run --no-exclude` does. Else `AUTOMETA_NO_EXCLUDE`
   * (`1` or `true`) in `env`; without either the exclusion stays.
   */
  readonly noExclude?: boolean | undefined;
  /**
   * `-g` and `-m`: narrow the roots to the selected modules, as `Config.resolve` does when the
   * config declares `modules.relativeRoots`. Without them every module's roots are listed. The
   * model's selection (`resolveProject`'s `selection`) is separate and does not change the file lists.
   */
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  /** Environment the config and profile lookups read. Defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv | undefined;
  /**
   * Import the event, support and step files and collect the steps and hooks they register. Off
   * (the default) the load runs the config file and nothing else, which is what `list` and a
   * runner's fallback need.
   */
  readonly definitions?: boolean | undefined;
  /**
   * `"introspect"` (section 5 of the project-model design) imports the files with the detectors on:
   * a file that throws, opens a connection, starts a process, writes a file or reads env (while
   * loading) becomes a diagnostic (AM1101 to AM1105, AM1108, AM1109) on `LoadedProject`'s model, and
   * the load goes on with the next file. Without it the first file that throws stops the load, as
   * before. Needs `definitions`.
   */
  readonly mode?: "introspect" | undefined;
  /**
   * With `mode: "introspect"`: what a detector finding (AM1101 to AM1105) is. `"error"` for the
   * editor, `steps` and `verify`; `"warn"` for `autometa run`'s preflight until 1.0 (Q-53, D-46).
   * Autometa's own guard (AM1108) is an error either way. Default `"error"`.
   */
  readonly detectors?: DetectorStrictness | undefined;
  /** With `mode: "introspect"`: folders a file may write to while loading, besides the temp folder and `node_modules/.cache`. */
  readonly writable?: readonly string[] | undefined;
  /** Parse the feature files. Default `true`. */
  readonly features?: boolean | undefined;
  /**
   * What a feature file that does not parse does. `"throw"` (the default) stops the load with the
   * parser's error. `"collect"` leaves the file out of the model and lists it in `LoadedProject.unparsed`,
   * so a command can report every broken file at once, each with its line (`autometa verify`).
   */
  readonly parseErrors?: "throw" | "collect" | undefined;
  /** Hash the config and the loaded files, for `rev`. Default `true`. */
  readonly fingerprints?: boolean | undefined;
  /** Treat every unknown config key as an error (AM1004). */
  readonly strict?: boolean | undefined;
  /**
   * How a file is imported when `definitions` is on. It must return the module's exports. The
   * default is jiti, which runs TypeScript directly; the CLI passes its own bundler's loader.
   */
  readonly importFile?: ((absolutePath: string) => unknown) | undefined;
  /**
   * Rewrites a TypeScript file's source before the default importer reads it, for syntax jiti's own compiler cannot
   * read or reads differently from the runner (standard decorators and `accessor` fields). It is handed the file and
   * its source and returns ES module JavaScript to run in its place (types already removed), or `undefined` to leave
   * the file to jiti. It does nothing when `importFile` is given.
   */
  readonly transformSource?: ((absolutePath: string, source: string) => string | undefined) | undefined;
  /** A config the caller has already loaded, so nothing is searched for or imported. */
  readonly loaded?: { readonly config: Config; readonly path: string } | undefined;
  /**
   * The clock the quarantine file is read by: an entry's `since` may not be after today, and an entry holds through its
   * `expires` day (UTC). Defaults to the system clock. A test passes a fixed one.
   */
  readonly now?: (() => Date) | undefined;
}

/** A feature file that did not parse, as `parseErrors: "collect"` lists it. */
export interface UnparsedFeature {
  /** The feature file, relative to the project root with forward slashes. */
  readonly uri: string;
  readonly errors: readonly { readonly message: string; readonly line?: number | undefined; readonly column?: number | undefined }[];
}

export interface LoadedProject {
  /** The project root: the config's folder. */
  readonly root: string;
  readonly configPath: string;
  /** What `resolveProject` takes. */
  readonly input: ProjectInput;
  /** The config resolved under the profile. */
  readonly resolved: ExecutorConfig;
  /** The parsed feature files, by project-relative uri (empty when `features` is off). */
  readonly parsedFeatures: ReadonlyMap<string, SimpleFeature>;
  /** The live handlers, when `definitions` was on. They stay in this process. */
  readonly live?: LiveDefinitions | undefined;
  /**
   * With `mode: "introspect"`: the files (relative to the root) that threw or were stopped while loading.
   * Their definitions are unknown, so a step that looks undefined under their node may not be.
   */
  readonly incomplete?: readonly string[] | undefined;
  /** With `parseErrors: "collect"`: the feature files that did not parse, in discovery order. They are not in `input.features`. */
  readonly unparsed?: readonly UnparsedFeature[] | undefined;
  /**
   * With a quarantine file: the feature files (relative to the root) the entries could not be matched to because they did not
   * parse, whatever `parseErrors` is. They are not in `input.quarantine.against`, so a host that caches the resolution watches
   * them from here: repairing one must resolve the entries again.
   */
  readonly quarantineUnparsed?: readonly string[] | undefined;
}

/**
 * True when `file`, below `root`, belongs to a package of its own: some folder between it and `root` holds a
 * package.json. A workspace package that sits under the project root (a monorepo whose root is the project) is
 * a host's own code, not the project's, and its singletons must survive a reload.
 */
const inNestedPackage = (root: string, file: string, known: Map<string, boolean>): boolean => {
  const folders: string[] = [];
  let result = false;
  for (let folder = dirname(file); folder.length > root.length; folder = dirname(folder)) {
    const cached = known.get(folder);
    if (cached !== undefined) {
      result = cached;
      break;
    }
    folders.push(folder);
    if (existsSync(resolve(folder, "package.json"))) {
      result = true;
      break;
    }
  }
  for (const folder of folders) {
    known.set(folder, result);
  }
  return result;
};

/**
 * Forgets the project's own modules in Node's require cache, so importing them runs them again. Only files under
 * `root` that are not in a nested package and not under `node_modules` go: a host's modules, the workspace
 * packages and every dependency keep their singletons.
 */
export const evictProjectModules = (root: string): void => {
  const { cache } = createRequire(resolve(root, "package.json"));
  const prefix = `${root.split("\\").join("/").replace(/\/$/u, "")}/`;
  const nested = new Map<string, boolean>();
  for (const key of Object.keys(cache)) {
    const path = key.split("\\").join("/");
    if (path.startsWith(prefix) && !path.includes("/node_modules/") && !inNestedPackage(resolve(root), key, nested)) {
      delete cache[key];
    }
  }
};

const sha1 = (text: string): string => createHash("sha1").update(text).digest("hex");

const isConfig = (value: unknown): value is Config =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Config).resolve === "function" &&
  typeof (value as Config).current === "function";

const loadConfigFile = (configPath: string): Config => {
  const loader = jiti(dirname(configPath), { interopDefault: true });
  let loaded: { default?: unknown } | unknown;
  try {
    loaded = loader(configPath);
  } catch (error) {
    // A config that throws while loading is AM1002 (exit 3) under every runner. A validation
    // error from defineConfig, or an Autometa error, is returned as it is.
    throw configLoadFailure(configPath, error);
  }
  const candidate = (loaded as { default?: unknown })?.default ?? loaded;
  if (!isConfig(candidate)) {
    throw new Error(`Found config at ${configPath} but it does not export a Config instance.`);
  }
  return candidate;
};

const profileFor = (config: Config, name: string, flag: string | undefined, env: NodeJS.ProcessEnv): ProfileModel => {
  const defined = Object.keys(config.source?.environments ?? {}).filter((entry) => entry !== "default");
  const fromEnv = resolveEnvironmentOverride(env);
  const source: ProfileModel["source"] = flag
    ? "flag"
    : fromEnv
      ? "env-var"
      : name === "default"
        ? "default"
        : "selector";
  return { name, source, available: ["default", ...defined] };
};

const locationLine = (element: { readonly location?: { readonly line: number } }): number => element.location?.line ?? 0;

const STEP_KEYWORDS: Readonly<Record<string, StepKeyword>> = { given: "Given", when: "When", then: "Then" };

/** A cell with an outline's `<placeholder>`: the text it gives is known per example row only. */
const PLACEHOLDER = /<[^<>\s][^<>]*>/u;

/**
 * The headers of a feature table, for the plan's column check: its first row and its first column, each left out when one of
 * its cells is an outline's placeholder. A step reads only one of them (the column when it transposes), so a placeholder in the
 * other does not stop the check.
 */
const tableHeaderOf = (table: readonly (readonly string[])[]): Pick<ScenarioStep, "tableHeader"> => {
  const row = table[0] ?? [];
  const column = table.map((cells) => cells[0] ?? "");
  const written = (cells: readonly string[]): boolean => !cells.some((cell) => PLACEHOLDER.test(cell));
  const header = { ...(written(row) ? { row } : {}), ...(written(column) ? { column } : {}) };
  return header.row === undefined && header.column === undefined ? {} : { tableHeader: header };
};

const toScenarioStep = (
  step: SimpleStep,
  background: boolean,
  expansions?: readonly string[],
  truncated = false,
  blocks?: readonly (readonly number[])[]
): ScenarioStep => {
  const written = (step.keyword ?? "").trim();
  return {
    keyword: STEP_KEYWORDS[written.toLowerCase()] ?? "Step",
    written,
    text: step.text,
    line: locationLine(step),
    ...(background ? { background: true as const } : {}),
    ...(expansions && expansions.length > 0 ? { expansions } : {}),
    ...(expansions && expansions.length > 0 && blocks ? { expansionBlocks: blocks } : {}),
    ...(truncated ? { expansionsTruncated: true as const } : {}),
    ...(step.dataTable !== undefined ? { table: true as const } : {}),
    ...(step.dataTable !== undefined ? tableHeaderOf(step.dataTable) : {}),
    ...(step.docString !== undefined ? { docString: true as const } : {}),
  };
};

/** A scenario's steps, Background first; none for a scenario with no steps of its own. An outline step with placeholders lists the distinct texts its rows give. */
const stepsOf = (
  element: SimpleFeature["elements"][number] | SimpleRule["elements"][number],
  feature: SimpleFeature,
  rule?: SimpleRule
): ScenarioStep[] => {
  const steps: ScenarioStep[] = [];
  const own = "steps" in element ? element.steps : [];
  // A scenario with no steps of its own is skipped before it starts and gets no Background (D-117), so its steps are none.
  if (own.length === 0) {
    return steps;
  }
  for (const step of feature.background?.steps ?? []) {
    steps.push(toScenarioStep(step, true));
  }
  for (const step of rule?.background?.steps ?? []) {
    steps.push(toScenarioStep(step, true));
  }
  const compiled = "compiledScenarios" in element ? element.compiledScenarios : [];
  const groups = "exampleGroups" in element ? element.exampleGroups : [];
  const blockOf = new Map(groups.map((group, index) => [group.id, index] as const));
  own.forEach((step, position) => {
    // Each distinct text, in row order, with the Examples blocks that give it; and each block's own texts in order.
    const found = new Map<string, Set<number>>();
    const byBlock: string[][] = [];
    for (const row of compiled) {
      const expanded = row.steps[position]?.text;
      if (expanded === undefined) {
        continue;
      }
      const block = blockOf.get(row.exampleGroupId) ?? 0;
      const blocks = found.get(expanded);
      if (blocks) {
        blocks.add(block);
      } else {
        found.set(expanded, new Set([block]));
      }
      (byBlock[block] ??= []).push(expanded);
    }
    // A sample, when the rows give more distinct texts than the model keeps. It is taken across the Examples
    // blocks, one row of each in turn, so a block the tag expression keeps is not crowded out by one it does
    // not, even when the texts it gives are ones another block gives first: the plan reads a selected scenario's
    // steps from the sampled texts of its kept blocks.
    const truncated = found.size > MAX_EXPANSIONS;
    const chosen: string[] = [];
    if (truncated) {
      const taken = new Set<string>();
      for (let round = 0; taken.size < MAX_EXPANSIONS; round += 1) {
        let any = false;
        for (const texts of byBlock) {
          const text = texts?.[round];
          if (text === undefined) {
            continue;
          }
          any = true;
          if (!taken.has(text) && taken.size < MAX_EXPANSIONS) {
            taken.add(text);
            chosen.push(text);
          }
        }
        if (!any) {
          break;
        }
      }
    } else {
      chosen.push(...found.keys());
    }
    // A step whose every row gives its own text has no placeholder to expand: it lists none. Where some rows
    // differ, a row whose value is the placeholder itself ("<a>") is a distinct text like any other.
    const plain = chosen.length === 1 && chosen[0] === step.text;
    const texts = plain ? [] : chosen;
    const blocks =
      groups.length > 1 && !plain
        ? chosen.map((text) => Array.from(found.get(text) as Set<number>).sort((a, b) => a - b))
        : undefined;
    steps.push(toScenarioStep(step, false, texts, truncated, blocks));
  });
  return steps;
};

/**
 * The blocks of a parsed feature that hold nothing to run (AM2113), by the line they start on. A scenario or
 * outline with no steps of its own; an outline with no example rows; a Background with no steps; a Rule with
 * no scenarios; and a feature with no scenarios at all.
 */
const emptyBlocksOf = (feature: SimpleFeature): EmptyBlock[] => {
  const blocks: EmptyBlock[] = [];
  let scenarios = 0;
  const background = (element: { readonly steps: readonly SimpleStep[]; readonly location?: { readonly line: number } } | undefined): void => {
    if (element !== undefined && element.steps.length === 0) {
      blocks.push({ kind: "background", name: "", line: locationLine(element) });
    }
  };
  const scenario = (element: SimpleFeature["elements"][number] | SimpleRule["elements"][number]): void => {
    if ("elements" in element) {
      return;
    }
    scenarios += 1;
    const name = element.name;
    const line = locationLine(element);
    if (element.steps.length === 0) {
      blocks.push({ kind: "exampleGroups" in element ? "outline" : "scenario", name, line });
    }
    if ("exampleGroups" in element && element.exampleGroups.every((group) => group.tableBody.length === 0)) {
      blocks.push({ kind: "examples", name, line });
    }
  };
  background(feature.background);
  for (const element of feature.elements) {
    if ("elements" in element) {
      background(element.background);
      if (element.elements.length === 0) {
        blocks.push({ kind: "rule", name: element.name, line: locationLine(element) });
      }
      for (const child of element.elements) {
        scenario(child);
      }
    } else {
      scenario(element);
    }
  }
  if (scenarios === 0) {
    blocks.push({ kind: "feature", name: feature.name, line: locationLine(feature) });
  }
  return blocks.sort((a, b) => a.line - b.line);
};

const MODE_TAGS: ReadonlySet<string> = new Set(["failing", "fails"]);

const isModeTag = (tag: string): boolean => MODE_TAGS.has(tag.replace(/^@/u, "").trim().toLowerCase());

/** `@perf` and every `@perf:...` tag (AM1028). Tags are case-sensitive, so `@Perf` is another tag. */
const isReservedTag = (tag: string): boolean => tag === "@perf" || tag.startsWith("@perf:");

/** The tags of a list that a predicate picks, less those its parent has: a parsed element's tags include its ancestors', and a tag is reported where it is first written. */
const ownTags = (tags: readonly string[], parent: readonly string[], isTag: (tag: string) => boolean): string[] =>
  tags.filter((tag) => isTag(tag) && !parent.includes(tag));

/**
 * The tags of a parsed feature that `isTag` picks: on the feature, a rule, a scenario or outline, and an Examples block, each
 * reported once where it is written.
 */
const tagUsesOf = (feature: SimpleFeature, isTag: (tag: string) => boolean): ModeTagUse[] => {
  const uses: ModeTagUse[] = [];
  for (const tag of ownTags(feature.tags, [], isTag)) {
    uses.push({ kind: "feature", name: feature.name, line: locationLine(feature), tag });
  }
  const scenario = (element: SimpleFeature["elements"][number] | SimpleRule["elements"][number], parent: readonly string[], rule?: SimpleRule): void => {
    if ("elements" in element) {
      return;
    }
    const outline = "exampleGroups" in element;
    for (const tag of ownTags(element.tags, parent, isTag)) {
      uses.push({ kind: outline ? "outline" : "scenario", name: element.name, line: locationLine(element), tag, ...(rule ? { rule: rule.name } : {}) });
    }
    if (outline) {
      for (const group of element.exampleGroups) {
        for (const tag of ownTags(group.tags, element.tags, isTag)) {
          uses.push({ kind: "examples", name: group.name ?? "", line: locationLine(group), tag, outline: element.name, ...(rule ? { rule: rule.name } : {}) });
        }
      }
    }
  };
  for (const element of feature.elements) {
    if ("elements" in element) {
      for (const tag of ownTags(element.tags, feature.tags, isTag)) {
        uses.push({ kind: "rule", name: element.name, line: locationLine(element), tag });
      }
      for (const child of element.elements) {
        scenario(child, element.tags, element);
      }
    } else {
      scenario(element, feature.tags);
    }
  }
  return uses.sort((a, b) => a.line - b.line);
};

/** The `@failing` and `@fails` tags of a parsed feature (AM2402). */
const modeTagsOf = (feature: SimpleFeature): ModeTagUse[] => tagUsesOf(feature, isModeTag);

/** The `@perf` and `@perf:...` tags of a parsed feature (AM1028). */
const reservedTagsOf = (feature: SimpleFeature): ReservedTagUse[] => tagUsesOf(feature, isReservedTag);

/** An outline's example rows as cells by column name, in file order across the Examples blocks. */
const exampleCellsOf = (element: SimpleScenarioOutline): Record<string, string>[] =>
  element.exampleGroups.flatMap((group) =>
    group.tableBody.map((row) => Object.fromEntries(group.tableHeader.map((column, position) => [column, row[position] ?? ""])))
  );

const scenarioInputs = (feature: SimpleFeature, withSteps: boolean): ScenarioInput[] => {
  const inputs: ScenarioInput[] = [];
  const add = (element: SimpleFeature["elements"][number] | SimpleRule["elements"][number], rule?: SimpleRule): void => {
    if ("elements" in element) {
      return;
    }
    const outline = "exampleGroups" in element;
    inputs.push({
      // The parser's own id is random per parse, which would give every load of the same file new scenario
      // ids and so a new manifest. The line is unique in a feature and the same on every load.
      id: `line-${locationLine(element)}`,
      name: element.name,
      line: locationLine(element),
      kind: outline ? "outline" : "scenario",
      ...(rule ? { rule: rule.name, ruleTags: rule.tags } : {}),
      tags: element.tags,
      ...(outline
        ? {
            examples: element.exampleGroups.reduce((total, group) => total + group.tableBody.length, 0),
            exampleTags: element.exampleGroups.map((group) => group.tags),
            exampleRows: element.exampleGroups.map((group) => group.tableBody.length),
            exampleCells: exampleCellsOf(element),
          }
        : {}),
      ...(withSteps ? { steps: stepsOf(element, feature, rule) } : {}),
    });
  };
  for (const element of feature.elements) {
    if ("elements" in element) {
      for (const child of element.elements) {
        add(child, element);
      }
    } else {
      add(element);
    }
  }
  return inputs;
};

/**
 * The model's input for one parsed feature file. `uri` is relative to the project root. With
 * `steps`, each scenario carries its steps (Background first), which `planProject` needs.
 */
export const featureInputFor = (
  uri: string,
  feature: SimpleFeature,
  hash?: string,
  options: { readonly steps?: boolean } = {}
): FeatureInput => ({
  uri,
  name: feature.name,
  tags: feature.tags,
  ...(hash !== undefined ? { hash } : {}),
  scenarios: scenarioInputs(feature, options.steps === true),
  // Only with the text the steps come from: a feature loaded without its steps has no finding about them.
  ...(options.steps === true ? { emptyBlocks: emptyBlocksOf(feature) } : {}),
  modeTags: modeTagsOf(feature),
  reservedTags: reservedTagsOf(feature),
});

const readText = (file: string): string => readFileSync(file, "utf8");

/** What a feature that failed to parse reports: the parser's errors with their lines, or the one message. */
const parseFailures = (error: unknown): UnparsedFeature["errors"] => {
  if (error instanceof GherkinParseError && error.errors.length > 0) {
    return error.errors.map((entry) => ({
      message: entry.message,
      ...(entry.line !== undefined ? { line: entry.line } : {}),
      ...(entry.column !== undefined ? { column: entry.column } : {}),
    }));
  }
  return [{ message: error instanceof Error ? error.message : String(error) }];
};

/** What every load does before it touches the file system for the roots: the config and the profile. */
interface Prepared {
  /** The modules only `modules.discover` declares, with no node file: no AM2532 for them. */
  readonly implicitModules?: readonly string[] | undefined;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly root: string;
  readonly configPath: string;
  readonly resolved: ExecutorConfig;
  readonly configData: unknown;
  readonly profile: ProfileModel;
  readonly diagnostics: ProjectDiagnostic[];
  /** The quarantine file's entries, when the project has the file. */
  readonly quarantine?: Pick<QuarantineInput, "entries" | "today"> | undefined;
  /**
   * With a `groups` or `modules` filter: the config resolved without the filter, whose feature
   * roots are the whole project. Ids (AM2115) and the quarantine file (D-128) are checked against every scenario whatever the selection, while the
   * filtered roots stay the ones the steps are loaded and the features run from.
   */
  readonly whole?: ExecutorConfig | undefined;
}

/**
 * Reads `autometa.quarantine.json` from the project root. A project without the file has no entries (nothing is returned);
 * a file that is not valid throws every AM7001 finding at once, a `ProjectError` (exit code 2), so a command that loads the
 * project stops, and a host that loads a feature fails it.
 */
const readQuarantine = (root: string, now: (() => Date) | undefined): Prepared["quarantine"] => {
  const path = resolve(root, QUARANTINE_FILE);
  if (!existsSync(path)) {
    return undefined;
  }
  const today = utcDay((now ?? ((): Date => new Date()))());
  const parsed = parseQuarantine(readText(path), { today, file: QUARANTINE_FILE });
  if (parsed.diagnostics.length > 0) {
    throw new ProjectError(parsed.diagnostics);
  }
  return { entries: parsed.entries, today };
};

/** Finds and runs the config, checks its keys, and resolves the profile. Synchronous: jiti is. */
const prepare = (options: LoadProjectOptions): Prepared => {
  const env = options.env ?? process.env;
  const cwd = resolve(options.cwd ?? process.cwd());

  let config: Config;
  let configPath: string;
  if (options.loaded) {
    config = options.loaded.config;
    configPath = resolve(options.loaded.path);
  } else {
    const found = options.config?.trim()
      ? requireConfig({ cwd, configPath: options.config, env })
      : requireConfig({ cwd, env });
    configPath = found.path;
    config = loadConfigFile(found.path);
  }
  const root = dirname(configPath);

  const diagnostics: ProjectDiagnostic[] = [];
  const keyFindings = checkUnknownKeys(config, { strict: options.strict === true, configPath });
  const keyErrors = keyFindings.filter((finding) => finding.severity === "error");
  if (keyErrors.length > 0) {
    throw new ProjectError(keyErrors);
  }
  diagnostics.push(...keyFindings);

  // The flag wins, then AUTOMETA_ENVIRONMENT (read from `options.env`, which `Config.resolve` itself does
  // not take), then the config's selector.
  const environment = options.profile ?? resolveEnvironmentOverride(env);
  // Likewise the tags and the exclusion: `--tags` wins, then `AUTOMETA_TAGS` and `CUCUMBER_FILTER_TAGS` read from `options.env`
  // (not the process's), and `AUTOMETA_NO_EXCLUDE` the same way, so a host started with its own environment resolves as `env` says.
  const tags = resolveTagFilterOverride(options.tags, env);
  const noExclude = resolveNoExclude(options.noExclude, env);
  // `noExclude` goes through whatever it is, and so does `env`: `Config.resolve` reads the process's variables for
  // whatever is not given, so a `false`, or a variable `env` lacks, must not be left for it to find in the process.
  const wholeOptions = {
    ...(environment ? { environment } : {}),
    ...(tags ? { tags } : {}),
    noExclude,
    env,
  };
  const resolveOptions = {
    ...wholeOptions,
    ...(options.groups && options.groups.length > 0 ? { groups: [...options.groups] } : {}),
    ...(options.modules && options.modules.length > 0 ? { modules: [...options.modules] } : {}),
  };
  const resolved = resolveWithFile(config, resolveOptions, configPath);
  const configData: unknown = JSON.parse(JSON.stringify(resolved.config));
  const profile = profileFor(config, resolved.environment, options.profile, env);
  const quarantine = readQuarantine(root, options.now);
  const filtered = "groups" in resolveOptions || "modules" in resolveOptions;
  const whole = filtered ? resolveWithFile(config, wholeOptions, configPath).config : undefined;
  const { implicitModules } = resolved;
  return { cwd, env, root, configPath, resolved: resolved.config, ...(implicitModules ? { implicitModules } : {}), configData, profile, diagnostics, ...(quarantine ? { quarantine } : {}), ...(whole ? { whole } : {}) };
};

/**
 * `config.resolve`, with the config file added to an `openapi` failure (AM4416, AM4417): the
 * config package does not know which file it came from. It is told the config's folder, which
 * `modules.discover` is read relative to.
 */
const resolveWithFile = (
  config: Config,
  options: Parameters<Config["resolve"]>[0],
  configPath: string
): ReturnType<Config["resolve"]> => {
  try {
    // The config's folder is what `modules.discover` is read relative to (D-174).
    return config.resolve({ ...options, baseDir: dirname(configPath) });
  } catch (error) {
    if (isDiagnosticError(error) && (error.code === "AM4416" || error.code === "AM4417")) {
      throw new DiagnosticError(error.code, `${error.detail} (config file: ${toPosix(configPath)})`, { exitCode: 2 });
    }
    throw error;
  }
};

/** What reading the files the roots matched produced. */
interface Read {
  readonly files: ProjectFiles;
  readonly fileHashes: Record<string, string>;
  readonly parsedFeatures: Map<string, SimpleFeature>;
  readonly features: FeatureInput[];
  readonly unparsed: UnparsedFeature[];
  /** With a module filter, or a quarantine file and `features: false`: the whole project's features, which the model does not hold. */
  readonly quarantineAgainst?: FeatureInput[];
  /** With `quarantineAgainst`: the files the entries were not matched to, because they did not parse. */
  readonly quarantineUnparsed?: string[];
}

/** Lists, hashes and parses the files the roots matched. Synchronous. */
const readFiles = (
  prepared: Prepared,
  roots: RootFiles,
  options: LoadProjectOptions,
  /** The feature files of the whole project, when a module filter narrowed `roots`. */
  wholeFeatures?: readonly string[]
): Read => {
  const { root } = prepared;
  const fingerprints = options.fingerprints !== false;
  const files: ProjectFiles = {
    events: roots.events.map((file) => toRelative(root, file)),
    support: roots.support.map((file) => toRelative(root, file)),
    steps: roots.steps.map((file) => toRelative(root, file)),
    stepGlobs: stepRootPatterns(prepared.resolved as Parameters<typeof stepRootPatterns>[0]),
  };

  const fileHashes: Record<string, string> = {};
  if (fingerprints) {
    for (const file of [...roots.events, ...roots.support, ...roots.steps]) {
      fileHashes[toRelative(root, file)] = sha1(readText(file));
    }
  }

  const parsedFeatures = new Map<string, SimpleFeature>();
  const features: FeatureInput[] = [];
  const unparsed: UnparsedFeature[] = [];
  if (options.features !== false) {
    for (const file of roots.features) {
      const uri = toRelative(root, file);
      const text = readText(file);
      let feature: SimpleFeature;
      try {
        feature = parseGherkin(text);
      } catch (error) {
        if (options.parseErrors !== "collect") {
          throw error;
        }
        unparsed.push({ uri, errors: parseFailures(error) });
        continue;
      }
      if (!feature.uri) {
        feature.uri = uri;
      }
      parsedFeatures.set(uri, feature);
      features.push(
        featureInputFor(uri, feature, fingerprints ? sha1(text) : undefined, { steps: options.definitions === true })
      );
    }
  }
  // The model holds the selected roots' features, and none at all in a static load, but a project with a quarantine file is
  // checked against every scenario of the project (D-128), so the entries are matched to the whole project's features. A file
  // that does not parse is skipped: a load never reported it there, and the feature's own load does.
  const quarantineAgainst: FeatureInput[] = [];
  const quarantineUnparsed: string[] = [];
  // Without the file, a load that reads no features has no ids to compare either.
  const against =
    prepared.quarantine !== undefined
      ? options.features === false || wholeFeatures !== undefined
      : options.features !== false && wholeFeatures !== undefined;
  if (against) {
    const known = new Map(features.map((feature) => [feature.uri, feature]));
    for (const file of wholeFeatures ?? roots.features) {
      const uri = toRelative(root, file);
      const input = known.get(uri);
      if (input) {
        quarantineAgainst.push(input);
        continue;
      }
      try {
        quarantineAgainst.push(featureInputFor(uri, parseGherkin(readText(file))));
      } catch {
        // Skipped, as above, but listed so a cached resolution is dropped when the file is repaired.
        quarantineUnparsed.push(uri);
      }
    }
  }
  return { files, fileHashes, parsedFeatures, features, unparsed, ...(against ? { quarantineAgainst, ...(prepared.quarantine ? { quarantineUnparsed } : {}) } : {}) };
};

/** Puts the pieces together. `live` is what importing the files collected, when definitions were asked for. */
const assemble = (
  prepared: Prepared,
  read: Read,
  options: LoadProjectOptions,
  live: LiveDefinitions | undefined,
  incomplete?: readonly string[]
): LoadedProject => {
  const { root, configPath, resolved, configData, profile, diagnostics } = prepared;
  const fingerprints = options.fingerprints !== false;
  const hooks = live?.hooks;
  // The suite tree's node ids, when this load read a tree (AM2532 needs them to find a node that is missing).
  const treeNodes = (live as Partial<TreeLive> | undefined)?.tree?.nodes;
  const input: ProjectInput = {
    root,
    config: {
      roots: { features: (resolved.roots?.features as readonly string[] | undefined) ?? [] },
      ...(resolved.modules ? { modules: resolved.modules as ProjectInput["config"]["modules"] } : {}),
    },
    configFile: { path: configPath, ...(fingerprints ? { hash: sha1(readText(configPath)) } : {}) },
    features: read.features,
    ...(prepared.whole && read.quarantineAgainst ? { projectFeatures: read.quarantineAgainst } : {}),
    steps: live?.steps ?? [],
    ...(hooks ? { hooks } : {}),
    ...(treeNodes ? { treeNodes: [...treeNodes.keys()] } : {}),
    ...(prepared.implicitModules ? { implicitModules: prepared.implicitModules } : {}),
    configData,
    profile,
    definitions: options.definitions === true,
    files: read.files,
    ...(fingerprints ? { fileHashes: read.fileHashes } : {}),
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
    ...(prepared.quarantine
      ? { quarantine: { ...prepared.quarantine, ...(read.quarantineAgainst ? { against: read.quarantineAgainst } : {}) } }
      : {}),
  };
  return {
    root,
    configPath,
    input,
    resolved,
    parsedFeatures: read.parsedFeatures,
    live,
    ...(incomplete ? { incomplete } : {}),
    ...(read.unparsed.length > 0 ? { unparsed: read.unparsed } : {}),
    ...(read.quarantineUnparsed && read.quarantineUnparsed.length > 0 ? { quarantineUnparsed: read.quarantineUnparsed } : {}),
  };
};

/**
 * jiti's options for a loader whose TypeScript files may be rewritten first: what `rewrite` returns goes through jiti's own
 * compiler as plain JavaScript, so the module format, `import.meta` and dynamic imports are handled as for any other file.
 *
 * jiti keeps what it compiled in `node_modules/.cache/jiti`, found again by the source's hash. A rewrite can depend on more
 * than the source (a `tsconfig.json` that turns `experimentalDecorators` on or off), and a hook that leaves a file alone
 * today may rewrite it tomorrow, so with a hook nothing is kept: a file compiled without it would be served to a load that
 * has it, and the other way round.
 */
const sourceTransformed = (
  rewrite: (absolutePath: string, source: string) => string | undefined
): Pick<JITIOptions, "cache" | "transform"> => ({
  cache: false,
  transform: (opts) => {
    const file = opts.filename;
    const rewritten = opts.ts && file ? rewrite(file, opts.source) : undefined;
    if (file) {
      // A file read plainly again must not keep the map of an earlier, rewritten load.
      forgetRewrittenMap(file);
    }
    if (rewritten === undefined || !file) {
      return babelTransform(rewritten === undefined ? opts : { ...opts, source: rewritten, ts: false });
    }
    // The rewrite carries its own inline map (to the file as written). Babel composes it with its own, so the map left at
    // the end of the code takes a position in what runs back to the line the author wrote.
    const mapped = rewritten.includes(INLINE_MAP);
    const result = babelTransform({
      ...opts,
      source: rewritten,
      ts: false,
      ...(mapped ? { babel: { ...(opts.babel as object | undefined), sourceFileName: file, sourceMaps: "inline" } } : {}),
    });
    if (mapped) {
      keepRewrittenMap(file, result.code);
    }
    return result;
  },
});

/**
 * Loads the project: finds the config (once, the same way for every consumer), runs it, resolves
 * the profile, and lists the files its roots match. With `definitions: true` it also imports the
 * event, support and step files and records what they register.
 *
 * Nothing here applies a selection: the project is loaded whole, and `resolveProject` marks what
 * `-g`, `-m`, `--tags` and paths select. `loadProject` can be called many times in one process.
 */
export const loadProject = async (options: LoadProjectOptions = {}): Promise<LoadedProject> => {
  const prepared = prepare(options);
  const { root, resolved } = prepared;
  const roots = await expandRoots(resolved as Parameters<typeof expandRoots>[0], root);
  const whole = prepared.whole ? (await expandRoots(prepared.whole as Parameters<typeof expandRoots>[0], root)).features : undefined;
  const read = readFiles(prepared, roots, options, whole);

  let live: LiveDefinitions | undefined;
  let incomplete: readonly string[] | undefined;
  if (options.definitions === true) {
    const importFile =
      options.importFile ??
      ((() => {
        const loader = jiti(root, {
          interopDefault: true,
          ...(options.transformSource ? sourceTransformed(options.transformSource) : {}),
        });
        return (file: string): unknown => loader(file);
      })());
    // The registry is process-wide: two loads in one process take turns from the reset to the read.
    await withTreeRegistry(async () => {
      const files = [...roots.events, ...roots.support, ...roots.steps];
      // The suite tree's registry is process-wide: this load must see what its files register now.
      resetTreeRegistry();
      // A diagnostic of an imported file (a mapping's AM45xx) shows its path from the project's root.
      recordProjectRoot(root, resolved.openapi?.specs);
      if (options.mode === "introspect") {
        // What a load reads is what the files register as they run, so a second load in this process must
        // run them again. The default loader shares Node's require cache; drop the project's own entries.
        if (!options.importFile) {
          evictProjectModules(root);
        }
        const result = await importIntrospected(files, importFile, {
          root,
          detectors: options.detectors ?? "error",
          ...(options.writable ? { writable: options.writable } : {}),
          display: (file) => toRelative(root, file),
        });
        if (!options.importFile) {
          evictProjectModules(root);
        }
        incomplete = result.incomplete.map((file) => toRelative(root, file));
        prepared.diagnostics.push(...result.diagnostics);
      } else {
        // Same reason as above: a suite tree's nodes and steps are what the files register as they run, and a
        // module the require cache already holds would register nothing the second time.
        if (!options.importFile) {
          evictProjectModules(root);
        }
        for (const file of files) {
          await importFile(file);
        }
        if (!options.importFile) {
          evictProjectModules(root);
        }
      }
      const index = scopeIndexFor(root, prepared.configData);
      const tree = readTreeRegistry();
      if (isTreeProject(tree)) {
        const collected = collectTreeDefinitions(tree, { root, index, requirements: prepared.resolved.env?.requirements ?? {} });
        prepared.diagnostics.push(...collected.tree.diagnostics);
        live = collected;
      } else {
        // The files made no suite tree: the project has no steps and no hooks, and every step of a feature is undefined.
        live = emptyDefinitions(root, index);
      }
    });
  }
  return assemble(prepared, read, options, live, incomplete);
};

/** What `loadProjectSync` takes: everything but the options that import step files, which may be asynchronous. */
export type LoadProjectSyncOptions = Omit<LoadProjectOptions, "definitions" | "importFile">;

/**
 * `loadProject` without a promise, for hosts that load a feature synchronously (Jest, and Playwright
 * when it loads CommonJS). It runs the same steps on the same code: only the glob is the synchronous
 * form. It never imports step files, so it is a static load: the config and the file lists.
 */
export const loadProjectSync = (options: LoadProjectSyncOptions = {}): LoadedProject => {
  const prepared = prepare(options);
  const roots = expandRootsSync(prepared.resolved as Parameters<typeof expandRootsSync>[0], prepared.root);
  const whole = prepared.whole ? expandRootsSync(prepared.whole as Parameters<typeof expandRootsSync>[0], prepared.root).features : undefined;
  return assemble(prepared, readFiles(prepared, roots, options, whole), options, undefined);
};

/** Resolves a loaded project against a selection. Pure; it is `resolveProject` on the loaded input. */
export const resolveLoadedProject = (loaded: LoadedProject, selection?: SelectionInput): ProjectModel =>
  resolveProject(loaded.input, selection);

