/**
 * The suite tree's shapes, as far as the collector reads them. They are structural, so `@autometa/project`
 * needs no dependency on `@autometa/suite-tree`: the registry is found by a registered symbol.
 */

export interface TreeSourceRef {
  readonly file?: string | undefined;
  readonly line?: number | undefined;
  readonly column?: number | undefined;
}

export interface TreeParameterType {
  readonly name: string;
  readonly regexp: readonly RegExp[];
  readonly transformer: (this: unknown, ...groups: string[]) => unknown;
  /** Needs a scenario, so `verify` only asks whether there is one. */
  readonly resolve?: unknown;
}

export interface TreeNodeMeta {
  readonly kind: "root" | "group" | "module";
  readonly name: string;
  /** `root`, `back-office` or `back-office/refunds`: the same id the project model uses. */
  readonly path: string;
  readonly parent: TreeNodeMeta | undefined;
  /** Every env variable the node sees, as far as the plan reads it: the names. Absent in an older suite-tree. */
  readonly env?: { readonly shape: Readonly<Record<string, unknown>> } | undefined;
  readonly own: {
    readonly parameterTypes: readonly TreeParameterType[];
    readonly tableTypes: readonly { readonly name: string }[];
    readonly docStringTypes: readonly { readonly name: string }[];
    readonly matchers: Readonly<Record<string, unknown>>;
    readonly facets: Readonly<Record<string, unknown>>;
    /** What the node's package fixtures brought into `matchers` and `facets`, by the fixture's key (D-101). Absent in an older suite-tree. */
    readonly brought?: readonly TreeBrought[] | undefined;
    readonly assertionMode: "hard" | "soft";
    /** The fixtures the node declares: all the plan reads of them. Absent in an older suite-tree. */
    readonly fixtures?: readonly TreeFixture[] | undefined;
    /** A requirement set's name, or keys of the node's env (D-31). Absent in an older suite-tree. */
    readonly requires?: string | readonly string[] | undefined;
  };
}

/** What one package fixture of a node added to its chain: the package, and the matchers and facets it added. */
export interface TreeBrought {
  /** The key of the fixture on the node. */
  readonly fixture: string;
  readonly from: string;
  readonly matchers: Readonly<Record<string, unknown>>;
  readonly facets: Readonly<Record<string, unknown>>;
}

/**
 * A scope, as the suite tree names it. `run` is the widest, `scenario` the narrowest (D-69). `vu`, a virtual user of a
 * load, and `feature` are each narrower than `worker`, and neither is wider than the other.
 */
export type TreeScope = "run" | "worker" | "vu" | "feature" | "scenario";

/** A read a fixture's factory or a process hook's handler makes of a narrower fixture, as the suite tree found it in the text (D-99). */
export interface TreeNarrowerRead {
  readonly fixture: string;
  readonly fixtureScope: TreeScope;
  readonly readerScope: TreeScope;
  /** The reader: the fixture's name, or the hook's kind. */
  readonly reader: string;
}

/** A fixture a node declares, as far as the plan reads it. */
export interface TreeFixture {
  readonly name: string;
  readonly layer: number;
  /** Names its own layer overrides that its factory's text mentions (D-85). */
  readonly readsShadowed: readonly string[];
  /** The narrower fixtures its factory's text names (D-99). Absent in an older suite-tree. */
  readonly readsNarrower?: readonly TreeNarrowerRead[] | undefined;
}

export interface TreeStepRegistration {
  readonly kind: "step";
  readonly node: string;
  /** The node object the registration was made on. A registration whose owner is no longer the node of its path is stale. */
  readonly owner?: unknown;
  readonly keyword: "Given" | "When" | "Then";
  /** The step's text: a Cucumber expression, or a RegExp (D-100 1.2). */
  readonly expression: string | RegExp;
  readonly options: { readonly timeout?: number | string | undefined; readonly tags?: string | undefined };
  readonly handler: (...args: never[]) => unknown;
  readonly source: TreeSourceRef | undefined;
  /** The step pack that registered it, when one did: a pack's steps are attached to a node with `use`, not written on it. Absent in an older suite-tree. */
  readonly pack?: { readonly name: string } | undefined;
}

export interface TreeHookRegistration {
  readonly kind: "hook";
  readonly node: string;
  readonly owner?: unknown;
  readonly hook: string;
  readonly options: {
    readonly name?: string | undefined;
    readonly tags?: string | undefined;
    readonly order?: number | undefined;
    readonly timeout?: number | string | undefined;
  };
  readonly handler: (...args: never[]) => unknown;
  readonly source: TreeSourceRef | undefined;
  /** For a process hook: the narrower fixtures its text names (D-99). Absent in an older suite-tree. */
  readonly readsNarrower?: readonly TreeNarrowerRead[] | undefined;
}

/** `@autometa/suite-tree`'s `RunLink`. */
export interface TreeRunLink {
  read(fixture: { readonly node: string; readonly space: "app" | "top"; readonly name: string; readonly layer: number }): Promise<unknown>;
  beforeRun(hook: string): { readonly hook: string; readonly error?: unknown } | undefined;
}

/**
 * The host a feature runs on (D-109): its name, and whether one of its processes is the whole run. Vitest, Jest and
 * Playwright run each test file apart from the others, so they say `wholeRun: false` and a feature that declares the
 * run (a `run`-scoped fixture, `BeforeRun`, `AfterRun`) does not load there (AM2534). The standalone runtime says
 * `wholeRun: true`. `@autometa/suite-tree`'s `FeatureHost`.
 */
export interface FeatureHost {
  /** How the host is named in a message: "Vitest", "Jest", "Playwright". */
  readonly name: string;
  /** Whether one process of the host is the whole run. */
  readonly wholeRun: boolean;
  /**
   * The words for what a worker is on this host (D-111): "one test file" on Vitest and Jest, "one worker process" on
   * Playwright. Left out: "one test file".
   */
  readonly worker?: string | undefined;
  /**
   * How a process that is not the run reads what the run holds (D-147): a standalone worker's channel to the command's
   * process. A host that gives it honours the run, so nothing of the run is refused there. This package hands it on as
   * it is.
   */
  readonly run?: TreeRunLink | undefined;
}

/** What an executor builds one feature's environment from (`@autometa/suite-tree`'s `EnvironmentRequest`). */
export interface TreeEnvironmentRequest {
  /**
   * The feature the environment is for: its name, its own tags, and its uri (relative to the project root, forward
   * slashes). A feature hook or fixture has no scenario to read these from.
   */
  readonly feature: { readonly name: string; readonly tags: readonly string[]; readonly uri: string };
  readonly node: string;
  readonly chain: readonly TreeNodeMeta[];
  readonly steps: readonly TreeStepRegistration[];
  readonly hooks: readonly TreeHookRegistration[];
  /** How a source file is shown to people: relative to the project root, forward slashes. A hook's failure names the author's line with it. Absent in an older suite-tree. */
  readonly fileOf?: (file: string) => string;
  /** The host the feature runs on, and whether its process is the whole run (D-109). Absent: the caller's process is the run. */
  readonly host?: FeatureHost | undefined;
}

/** The environment, and the plan's definition made for each registration, in the request's order. */
export interface TreeEnvironmentResult {
  readonly environment: object;
  readonly steps: readonly object[];
  readonly hooks: readonly object[];
}

export interface TreeExecutorLike {
  createEnvironment(request: TreeEnvironmentRequest): TreeEnvironmentResult;
}

export interface TreeRegistry {
  readonly nodes: ReadonlyMap<string, TreeNodeMeta>;
  readonly registrations: readonly (TreeStepRegistration | TreeHookRegistration)[];
  /** Installed by `@autometa/suite-tree`: builds the executable environment of a feature. */
  readonly executor?: TreeExecutorLike | undefined;
  /**
   * Installed by `@autometa/suite-tree`: what a feature step's table and doc string get wrong against the step that handles
   * it (`AM2301`, `AM2302`, `AM2309`), from the registration's options. Each message starts with its code. Absent in an older suite-tree.
   */
  readonly stepDataProblems?: ((registration: TreeStepRegistration, presence: TreeStepDataPresence) => readonly TreeStepDataProblem[]) | undefined;
  /** Where the tree resolves env from: the project's root, the profile and the config's `env` block. Set when a feature's entry is built. */
  envContext?: TreeEnvContext | undefined;
}

/** What `@autometa/suite-tree` needs to resolve env (its `EnvContext`). */
export interface TreeEnvContext {
  readonly root: string;
  readonly environment: string;
  readonly requirements: Readonly<Record<string, unknown>>;
  readonly onMissing: "skip" | "fail";
}

/** What a feature step has under it. */
export interface TreeStepDataPresence {
  readonly hasTable: boolean;
  readonly hasDocString: boolean;
  /** The table's header, when the plan knows it: its first row and its first column (a step that transposes reads the column). */
  readonly tableHeader?: { readonly row?: readonly string[]; readonly column?: readonly string[] };
}

/** A table or doc string a feature step gives (or lacks) that its step definition does not fit. */
export interface TreeStepDataProblem {
  readonly code: string;
  /** Starts with the code, as the step's own error does: `AM2302: ...`. */
  readonly message: string;
}
