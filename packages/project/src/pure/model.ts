import type { ProjectDiagnostic } from "./diagnostics";
import type { NodeOrigin, ScopeConfigInput } from "./nodes";

/**
 * The serialisable half of the project model, as far as phase 3 fills it: nodes, features,
 * scenarios, steps, the selection and the diagnostics. Every shape is a `type` alias, not an
 * interface, so a `ProjectModel` is assignable to a JSON value. Parameter types, hooks, fixtures,
 * state slots, env and the config's profile arrive with the manifest (phase 4) as additions.
 */

/** Project-relative, POSIX separators. */
export type RelPath = string;
/** `root`, `admin-api` or `admin-api/contract-repair`. */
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
  | { readonly kind: "regexp"; readonly source: string; readonly flags: string };

export type StepKeyword = "Given" | "When" | "Then" | "Step";

export type StepDef = {
  readonly id: StepId;
  readonly keyword: StepKeyword;
  readonly expression: ExpressionSpec;
  /** The node whose folder the step's file is in; `root` for a step with no file. */
  readonly node: NodeId;
  readonly source: SourceRef;
};

export type NodeModel = {
  readonly id: NodeId;
  readonly kind: "root" | "group" | "module";
  readonly name: string;
  /** Absent only on the root. */
  readonly parent?: NodeId;
  /** True when `-g`/`-m` select this node, or nothing was selected. */
  readonly selected: boolean;
  /** The node's folder, relative to the project root. Absent on the root. */
  readonly dir?: RelPath;
  readonly files: {
    /** Files that register steps for this node. */
    readonly steps: readonly RelPath[];
    /** Features that run on this node. */
    readonly features: readonly RelPath[];
  };
  /** Steps registered in this node's own folder. */
  readonly own: { readonly steps: readonly StepId[] };
  /** What a feature on this node can use: own plus inherited, most specific first. */
  readonly visible: { readonly steps: readonly StepId[] };
};

export type ScenarioModel = {
  readonly id: string;
  readonly name: string;
  readonly line: number;
  readonly kind: "scenario" | "outline";
  readonly rule?: string;
  /** Feature, rule and scenario tags together, without repeats. */
  readonly tags: readonly string[];
  readonly examples?: number;
  readonly selected: boolean;
};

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
  readonly config: { readonly path?: string; readonly hash?: string };
  /** `modules.stepScoping`; under `global` every node sees every step. */
  readonly scoping: "scoped" | "global";
  readonly selection: SelectionModel;
  /** The root first, then each group followed by its modules: a parent always before its children. */
  readonly nodes: readonly NodeModel[];
  readonly features: readonly FeatureModel[];
  /** In registration order. */
  readonly steps: { readonly [id: StepId]: StepDef };
  readonly diagnostics: readonly ProjectDiagnostic[];
};

/** What the caller knows about one scenario or outline. */
export type ScenarioInput = {
  /** The id the Gherkin parser gave the scenario; the model hashes it with the feature's uri. */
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
};

/** What the caller knows about one registered step definition. */
export type StepInput = {
  readonly keyword: StepKeyword;
  readonly expression: ExpressionSpec;
  /** Where it was registered; `file` is relative to the project root. */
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
};

/** What the caller asked to run. Group and module names as given to `-g` and `-m`. */
export type SelectionInput = {
  readonly groups?: readonly string[] | undefined;
  readonly modules?: readonly string[] | undefined;
  /** A tag expression such as `@smoke and not @slow`. */
  readonly tags?: string | undefined;
  /** Feature files or folders, relative to the project root. Globs must be expanded by the caller. */
  readonly paths?: readonly string[] | undefined;
};
