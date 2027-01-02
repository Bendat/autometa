import type { ProjectDiagnostic } from "./diagnostics";
import type { NodeOrigin, ScopeConfigInput } from "./nodes";
import type { QuarantineEntry, QuarantineResolution } from "./quarantine";

/**
 * The serialisable half of the project model, as far as phase 3 fills it: nodes, features,
 * scenarios, steps, the selection and the diagnostics. Every shape is a `type` alias, not an
 * interface, so a `ProjectModel` is assignable to a JSON value. Parameter types, hooks, fixtures,
 * state slots, env and the config's profile arrive with the manifest (phase 4) as additions.
 */

/** Project-relative, POSIX separators. */
export type RelPath = string;
/** `root`, `back-office` or `back-office/refunds`. */
export type NodeId = string;
/** A stable hash of node, keyword and expression (and an ordinal when a node repeats one). */
export type StepId = string;

export type SourceRef = {
  readonly file?: RelPath;
  readonly line?: number;
  readonly column?: number;
};

export type ExpressionSpec =
  | { readonly kind: "cucumber"; readonly source: string }
  /**
   * `groups: "strings"` is a suite-tree step (D-100 1.2): its groups are strings, and it matches with its own `exec`, so no
   * parameter type is consulted. Without it (a builder step) the groups are converted as Cucumber converts them.
   */
  | { readonly kind: "regexp"; readonly source: string; readonly flags: string; readonly groups?: "strings" };

export type StepKeyword = "Given" | "When" | "Then" | "Step";

export type StepDef = {
  readonly id: StepId;
  readonly keyword: StepKeyword;
  readonly expression: ExpressionSpec;
  /** The node the step was registered on: the one named by the registration (a suite-tree node), else the one whose folder the step's file is in; `root` for a step with no file. */
  readonly node: NodeId;
  readonly source: SourceRef;
  /**
   * The step pack that registered the step, by name, when one did (a suite-tree node's `use`). `source` is where the
   * pack defines it, and `node` is where the pack is attached. A pack's steps are not reported as unused: a pack
   * ships its whole vocabulary, and a project uses part of it.
   */
  readonly pack?: string;
};

/** A hook as the model records it (descriptive: the function itself stays in the live table). */
export type HookDef = {
  readonly id: string;
  /** The hook's kind in the D-27 names: `Before`, `After`, `BeforeFeature`, ... */
  readonly kind: string;
  /** The name the author wrote when it differs from `kind` (the RC's `BeforeScenario` is `Before`). */
  readonly declaredAs?: string;
  /** The node the hook was registered on: the one named by the registration, else the one whose folder the hook's file is in; `root` for a hook with no file. */
  readonly node: NodeId;
  readonly description?: string;
  readonly tags: readonly string[];
  readonly order?: number;
  readonly source: SourceRef;
};

/** The profile (`-e`) the project was resolved under. */
export type ProfileModel = {
  readonly name: string;
  /** How the name was chosen: the `-e` flag, `AUTOMETA_ENVIRONMENT`, the config's selector, or the default. */
  readonly source: "flag" | "env-var" | "selector" | "default";
  /** Every profile the config defines, `default` first. */
  readonly available: readonly string[];
};

/** The files the config's roots resolve to, project-relative, in load order. */
export type ProjectFiles = {
  /** `config.events` globs. */
  readonly events: readonly RelPath[];
  /** `roots.parameterTypes`, `support`, `hooks`, `app` and any other root except `features` and `steps`. */
  readonly support: readonly RelPath[];
  /** `roots.steps`. */
  readonly steps: readonly RelPath[];
  /**
   * The patterns `roots.steps` expanded to (a folder is written as its code-file glob), as the config
   * gave them: relative to the project root unless the config wrote an absolute path. `bind` expands
   * them again, so a step file added after a definitions manifest was written makes the manifest
   * stale (AM1010) instead of going unseen. Absent in a manifest written before D-53.
   */
  readonly stepGlobs?: readonly string[];
};

export type NodeModel = {
  readonly id: NodeId;
  readonly kind: "root" | "group" | "module";
  readonly name: string;
  /**
   * The display title the config gives the node (`title`, or `modules.titles`). Absent when it gives none, and then the
   * node shows its name. The id, tags and `--group` keep the name.
   */
  readonly title?: string;
  /** Absent only on the root. */
  readonly parent?: NodeId;
  /** True when `-g`/`-m` select this node, or nothing was selected. */
  readonly selected: boolean;
  /** The node's folder, relative to the project root. Absent on the root. */
  readonly dir?: RelPath;
  readonly files: {
    /**
     * Step files this node owns: the files the step roots match under its folder, plus any file
     * that registered a step for it, in load order.
     */
    readonly steps: readonly RelPath[];
    /** Features that run on this node. */
    readonly features: readonly RelPath[];
  };
  /** Steps (and, when the project was loaded with definitions, hooks) registered in this node's own folder. */
  readonly own: { readonly steps: readonly StepId[]; readonly hooks?: readonly string[] };
  /** What a feature on this node can use: own plus inherited, most specific first. */
  readonly visible: { readonly steps: readonly StepId[] };
};

/**
 * One step of a scenario as the model keeps it, so `planProject` can match it without the feature
 * file. Present on a model loaded with definitions.
 */
export type ScenarioStep = {
  /** `Given`, `When` or `Then`; `Step` for `And`, `But`, `*` and any keyword that is not one of those in English. */
  readonly keyword: StepKeyword;
  /** The keyword as written, trimmed (`And`, `Given`). */
  readonly written: string;
  readonly text: string;
  readonly line: number;
  /** True for a step of the feature's or the rule's Background, which every scenario in it runs first. */
  readonly background?: true;
  /**
   * For a step of an outline whose text holds `<placeholders>`: the distinct texts across the
   * example rows, at most {@link MAX_EXPANSIONS}. `text` keeps the placeholders as written.
   */
  readonly expansions?: readonly string[];
  /**
   * For each text in `expansions`, parallel to it: the zero-based Examples blocks whose rows give that text.
   * Present only for an outline with more than one Examples block, which is the only case where a tag
   * expression can keep some rows and not others ({@link ScenarioModel.keptBlocks}).
   */
  readonly expansionBlocks?: readonly (readonly number[])[];
  /**
   * True when the rows give more distinct texts than {@link MAX_EXPANSIONS}, so `expansions` is a sample.
   * The plan cannot record what every row binds to, and says so (`unrecorded`) instead of recording a
   * sample as though it were all of them.
   */
  readonly expansionsTruncated?: true;
  /** True when the feature step has a data table under it. The plan checks it against the definition the step binds to. */
  readonly table?: true;
  /**
   * The header of that table as the feature writes it: its first row, and its first column (what a step that transposes
   * its table reads). Each is left out when one of its cells holds an outline's `<placeholder>`, whose text is only known per example row.
   * The plan matches it to the columns the definition declares (AM2303, AM2304, AM2312).
   */
  readonly tableHeader?: { readonly row?: readonly string[]; readonly column?: readonly string[] };
  /** True when the feature step has a doc string under it. */
  readonly docString?: true;
};

/**
 * The binding the plan records for one step line of a feature, which a worker executes instead of
 * matching again (project-model 4.5):
 * - `step`: the definition every example row of the line runs, or `null` when none does (undefined or
 *   out of scope). An out-of-scope step also records the plan's finding as `outOfScope`, so a worker reports it
 *   as AM2103 (or AM2104); a `null` without it is undefined (AM2101). An ambiguous step records the
 *   first of its tied definitions, which is the one a run takes (D-49).
 * - `rows`: an outline step whose example rows bind differently, by the step's text after the
 *   placeholders are filled in. `skipped` lists the texts of rows the selection excludes (an Examples block the
 *   tag expression does not keep): nothing is bound for them because they do not run.
 * - `unrecorded`: an outline step with more distinct example texts than the model keeps
 *   ({@link MAX_EXPANSIONS}). The plan only saw a sample of its rows, so a worker matches this step itself.
 */
export type RecordedStep =
  | { readonly step: StepId | null; readonly outOfScope?: RecordedOutOfScope }
  | {
      readonly rows: { readonly [text: string]: StepId | null };
      readonly skipped?: readonly string[];
      readonly outOfScope?: { readonly [text: string]: RecordedOutOfScope };
    }
  | { readonly unrecorded: true };

/**
 * The plan's finding for a recorded step it found out of scope (AM2103, or AM2104 for a sibling module). A worker
 * raises it when the step runs, so a run says what the preflight said. `message` is the finding's text without the code.
 */
export interface RecordedOutOfScope {
  readonly code: "AM2103" | "AM2104";
  readonly message: string;
}

/** A feature's recorded bindings, by the line the step is written on. */
export type FeatureBindings = { readonly [line: number]: RecordedStep };

/** The most distinct example-row texts the model keeps for one outline step. */
export const MAX_EXPANSIONS = 25;

/**
 * The texts of an outline step that a run executes, and those it does not. `kept` is the scenario's
 * {@link ScenarioModel.keptBlocks}: with it, only the texts some kept Examples block gives run. Without it, or
 * for a step with no per-block record, every text runs. A step with no expansions runs its own text.
 */
export const rowsThatRun = (
  step: Pick<ScenarioStep, "text" | "expansions" | "expansionBlocks">,
  kept?: readonly number[]
): { readonly run: readonly string[]; readonly skipped: readonly string[] } => {
  const texts = step.expansions && step.expansions.length > 0 ? step.expansions : [step.text];
  const blocks = step.expansionBlocks;
  if (kept === undefined || blocks === undefined || texts !== step.expansions) {
    return { run: texts, skipped: [] };
  }
  const run: string[] = [];
  const skipped: string[] = [];
  texts.forEach((text, position) => {
    ((blocks[position] ?? []).some((block) => kept.includes(block)) ? run : skipped).push(text);
  });
  return { run, skipped };
};

export type ScenarioModel = {
  readonly id: string;
  readonly name: string;
  readonly line: number;
  readonly kind: "scenario" | "outline";
  readonly rule?: string;
  /** For a scenario in a rule: the tags written on the rule, which its rule hooks match with the feature's. */
  readonly ruleTags?: readonly string[];
  /** Feature, rule and scenario tags together, without repeats. */
  readonly tags: readonly string[];
  readonly examples?: number;
  /**
   * For an outline kept by a tag expression: the rows in the Examples blocks the expression keeps, which
   * is what a run executes. Absent when it equals `examples` or the input had no per-block rows.
   */
  readonly selectedExamples?: number;
  /**
   * For an outline whose Examples blocks the tag expression keeps only in part: the zero-based indices of the
   * blocks it keeps, which are the rows a run executes. Absent when every block runs. The plan resolves and
   * reports a selected outline's steps from these blocks' rows only ({@link ScenarioStep.expansionBlocks}).
   */
  readonly keptBlocks?: readonly number[];
  /**
   * For an outline whose Examples blocks carry tags: each block's own tags, in order (feature, rule and outline tags are
   * in `tags`). A run's rows carry `tags` plus their block's tags, so code that matches tags (hooks) reads both.
   */
  readonly exampleTags?: readonly (readonly string[])[];
  readonly selected: boolean;
  /** The steps a run executes, Background first. Present on a model loaded with definitions. */
  readonly steps?: readonly ScenarioStep[];
};

/**
 * A block of a feature file that holds nothing to run (AM2113). `scenario` and `outline` are a scenario or an
 * outline with no steps of its own; `examples` an outline with no example rows; `rule` a Rule with no
 * scenarios; `feature` a feature with none; `background` a Background with no steps (`name` is empty).
 */
export type EmptyBlock = {
  readonly kind: "scenario" | "outline" | "examples" | "rule" | "feature" | "background";
  readonly name: string;
  readonly line: number;
};

/**
 * A `@failing` or `@fails` tag, which does nothing since 1.0 (AM2402). It is reported where it is first written: a tag on the
 * feature is not reported again on the rules and scenarios under it. `kind` is where the tag is, `name` the element's name,
 * `line` the line the element starts on, and `tag` the tag as written.
 */
export type ModeTagUse = {
  readonly kind: "feature" | "rule" | "scenario" | "outline" | "examples";
  readonly name: string;
  readonly line: number;
  readonly tag: string;
  /** For a tag on a rule, a scenario, an outline or an Examples block under a rule: the rule's name. */
  readonly rule?: string;
  /** For a tag on an Examples block: the outline's name. */
  readonly outline?: string;
};

/**
 * A `@perf` or `@perf:...` tag, which puts a scenario in a load (`autometa perf`). The plan reads each against the tags
 * performance mode reads (`readPerfTag`): one outside them is AM1028, a weight it cannot use AM3604 (D-204). It has the
 * shape of {@link ModeTagUse} and is reported where it is first written, in the same way.
 */
export type ReservedTagUse = ModeTagUse;

export type FeatureModel = {
  readonly uri: RelPath;
  readonly hash?: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly node: NodeId;
  /** The rule that decided `node`. */
  readonly nodeOrigin: NodeOrigin;
  readonly selected: boolean;
  readonly scenarios: readonly ScenarioModel[];
  /** The blocks that hold nothing to run (AM2113), when the feature was parsed; absent when it was loaded without its text. */
  readonly emptyBlocks?: readonly EmptyBlock[];
  /** The `@failing` and `@fails` tags in the feature (AM2402), when the feature was parsed. */
  readonly modeTags?: readonly ModeTagUse[];
  /** The `@perf` and `@perf:...` tags in the feature (AM1028, AM3604), when the feature was parsed. */
  readonly reservedTags?: readonly ReservedTagUse[];
};

export type SelectionModel = {
  readonly groups: readonly string[];
  readonly modules: readonly string[];
  readonly tags?: string;
  readonly paths: readonly string[];
};

export type ProjectModel = {
  readonly schema: "autometa.project/v1";
  /** A hash of the selection, the config file's hash, and the features and steps given. */
  readonly rev: string;
  /** The project root: the config's folder. Left out of `rev`. */
  readonly root: string;
  readonly config: {
    readonly path?: string;
    readonly hash?: string;
    /**
     * The resolved config as JSON (the data part: `builder.hooks` functions are not carried). The
     * runners read this at run time instead of having it pasted into generated code.
     */
    readonly data?: unknown;
  };
  /** The profile the config was resolved under. */
  readonly profile?: ProfileModel;
  /** True when step and hook definitions were collected, so `steps` and `visible` are complete. */
  readonly definitions?: boolean;
  /** Event, support and step files, in load order. */
  readonly files?: ProjectFiles;
  /** `modules.stepScoping`; under `global` every node sees every step. */
  readonly scoping: "scoped" | "global";
  readonly selection: SelectionModel;
  /** The root first, then each group followed by its modules: a parent always before its children. */
  readonly nodes: readonly NodeModel[];
  readonly features: readonly FeatureModel[];
  /** In registration order. */
  readonly steps: { readonly [id: StepId]: StepDef };
  /** Hook definitions, present when the project was loaded with definitions. */
  readonly hooks?: { readonly [id: string]: HookDef };
  readonly diagnostics: readonly ProjectDiagnostic[];
  /**
   * What the quarantine file holds against this project: each entry, whether it holds, and the scenario it names. Present
   * when the project has the file. The plan reports the entries that hold nothing (AM7002 to AM7004), and a host reads the
   * ones that hold from the feature's entry.
   */
  readonly quarantine?: QuarantineResolution;
  /**
   * The `@id:` values more than one scenario of the whole project carries, whatever the selection. The plan reports each
   * (AM2115). Absent when there are none.
   */
  readonly duplicateIds?: readonly DuplicateId[];
  /**
   * What every step of every feature binds to, by the feature's uri: the recorded bindings a worker
   * executes instead of matching a step again (`planProject` makes them). Only `autometa run` adds this,
   * to the manifest it writes after its preflight; `resolveProject` never sets it, and `rev` leaves it out.
   */
  readonly bindings?: { readonly [uri: string]: FeatureBindings };
};

/** What the caller knows about one scenario or outline. */
export type ScenarioInput = {
  /** A key for the scenario that is the same on every load (the loader gives its line); the model hashes it with the feature's uri. */
  readonly id: string;
  readonly name: string;
  readonly line: number;
  readonly kind: "scenario" | "outline";
  readonly rule?: string | undefined;
  /** Tags written on the scenario itself. */
  readonly tags?: readonly string[] | undefined;
  /** Tags written on the enclosing rule. */
  readonly ruleTags?: readonly string[] | undefined;
  /** For an outline: how many example rows it has. */
  readonly examples?: number | undefined;
  /**
   * For an outline: the tags written on each Examples block, one list per block. A tag expression
   * keeps the outline when the outline's tags together with any one block's tags match, as a run does.
   */
  readonly exampleTags?: readonly (readonly string[])[] | undefined;
  /** For an outline: the number of example rows in each Examples block, in the order of `exampleTags`. */
  readonly exampleRows?: readonly number[] | undefined;
  /**
   * For an outline: each example row's cells by column name, in file order across the Examples blocks. A quarantine
   * entry's `example` is matched against them.
   */
  readonly exampleCells?: readonly Readonly<Record<string, string>>[] | undefined;
  /** The scenario's steps, Background first. Leave out for a static load. */
  readonly steps?: readonly ScenarioStep[] | undefined;
};

/** What the caller knows about one feature file. */
export type FeatureInput = {
  /** Relative to the project root, POSIX separators. */
  readonly uri: RelPath;
  readonly name: string;
  readonly tags?: readonly string[] | undefined;
  /** A hash of the file's contents, when the caller has one. */
  readonly hash?: string | undefined;
  readonly scenarios?: readonly ScenarioInput[] | undefined;
  /** The blocks that hold nothing to run, from the parsed text (AM2113). Leave out when the feature was not parsed. */
  readonly emptyBlocks?: readonly EmptyBlock[] | undefined;
  /** The `@failing` and `@fails` tags, from the parsed text (AM2402). Leave out when the feature was not parsed. */
  readonly modeTags?: readonly ModeTagUse[] | undefined;
  /** The `@perf` and `@perf:...` tags, from the parsed text (AM1028, AM3604). Leave out when the feature was not parsed. */
  readonly reservedTags?: readonly ReservedTagUse[] | undefined;
};

/** What the caller knows about one registered step definition. */
export type StepInput = {
  readonly keyword: StepKeyword;
  readonly expression: ExpressionSpec;
  /**
   * The node the step was registered on, when the registration says so (a suite-tree node's `Given`).
   * Without it the node is the one the step's file sits in, as for the builder.
   */
  readonly node?: NodeId | undefined;
  /** Where it was registered; `file` is relative to the project root. */
  readonly source?: SourceRef | undefined;
  /** The step pack that registered it, when one did (a suite-tree node's `use`). */
  readonly pack?: string | undefined;
};

/** What the caller knows about one registered hook. */
export type HookInput = {
  readonly kind: string;
  /** The node the hook was registered on, when the registration says so. Without it, the node its file sits in. */
  readonly node?: NodeId | undefined;
  readonly declaredAs?: string | undefined;
  readonly description?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly order?: number | undefined;
  readonly source?: SourceRef | undefined;
};

/** The data `resolveProject` needs. Nothing here is read from disk by the pure core. */
export type ProjectInput = {
  /** The project root: the folder holding the config file. Informational; paths below are relative to it. */
  readonly root: string;
  /** The resolved config's scope-related part. */
  readonly config: ScopeConfigInput;
  readonly configFile?: { readonly path?: string | undefined; readonly hash?: string | undefined } | undefined;
  /** In discovery order. */
  readonly features: readonly FeatureInput[];
  /** In registration order: the order the files were loaded and the definitions made. */
  readonly steps: readonly StepInput[];
  /** In registration order. Optional: only a load with definitions has them. */
  readonly hooks?: readonly HookInput[] | undefined;
  /** The resolved config as JSON, carried into the model so a runner can read it from the manifest. */
  readonly configData?: unknown;
  readonly profile?: ProfileModel | undefined;
  /** Whether `steps` and `hooks` were collected from the step files (false for a static load). */
  readonly definitions?: boolean | undefined;
  /** The files the config's roots match, in load order. */
  readonly files?: ProjectFiles | undefined;
  /** A hash of each event, support and step file's contents, by project-relative path. Goes into `rev`. */
  readonly fileHashes?: { readonly [file: RelPath]: string } | undefined;
  /** Findings from loading (an unknown config key, for example); they come first in `diagnostics`. */
  readonly diagnostics?: readonly ProjectDiagnostic[] | undefined;
  /**
   * The nodes the suite tree declares, by id, when the project was loaded with a tree. A config group or module that is
   * not in it has no node, so a selected feature on it is AM2532. Without it no node is found missing.
   */
  readonly treeNodes?: readonly NodeId[] | undefined;
  /**
   * The modules only `modules.discover` declares whose folder has no node file: each is its parent's node, so a selected
   * feature on one is not AM2532.
   */
  readonly implicitModules?: readonly NodeId[] | undefined;
  /**
   * The quarantine file's entries (D-128), parsed and valid, when the project has the file. `resolveProject` matches them
   * to the whole project's scenarios, whatever the selection. `today` is the day the loader read them on, `YYYY-MM-DD` in
   * UTC: an entry holds through its `expires` day.
   */
  readonly quarantine?: QuarantineInput | undefined;
  /**
   * The whole project's features, when a `groups` or `modules` filter left `features` with only some of them. What is
   * checked project-wide (AM2115) reads these; it defaults to `features`.
   */
  readonly projectFeatures?: readonly FeatureInput[] | undefined;
};

/** An `@id:` value on more than one scenario, and where each of them is. */
export type DuplicateId = {
  readonly id: string;
  readonly at: readonly { readonly uri: RelPath; readonly line: number }[];
};

/** The quarantine file as `resolveProject` takes it. */
export type QuarantineInput = {
  readonly entries: readonly QuarantineEntry[];
  readonly today: string;
  /**
   * The features to match the entries to, when `ProjectInput.features` is not the whole project: a static load leaves the
   * features out of the model, but a host that reads the file still needs to know which entries hold. Defaults to
   * `ProjectInput.features`.
   */
  readonly against?: readonly FeatureInput[] | undefined;
};

/** What the caller asked to run. Group and module names as given to `-g` and `-m`. */
export type SelectionInput = {
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  /** A tag expression such as `@smoke` and not `@slow`. */
  readonly tags?: string | undefined;
  /** Feature files or folders, relative to the project root. Globs must be expanded by the caller. */
  readonly paths?: readonly string[] | undefined;
};
