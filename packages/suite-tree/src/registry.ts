import type { SchemaValue } from "@autometa/env";
import { sharedState } from "@autometa/errors";
import type { SourceRef, StepExpression } from "@autometa/scopes";
import type { HookKind, HookOptions, NodeDecl, NodeKind, RuntimeScope, StepOptions, ParameterType, AnyMatcherDef, FacetDef, TableTypeLike, DocStringTypeLike, PlaywrightFixtureName } from "./types";

/**
 * What a node holds at run time, beside its `decl`: the values a collector and the executor need, which the
 * `decl` (names and flags only) leaves out. Reached through {@link readNode}.
 */
export interface NodeMeta {
  readonly kind: NodeKind;
  readonly name: string;
  readonly path: string;
  readonly parent: NodeMeta | undefined;
  readonly decl: NodeDecl<NodeKind, any>;
  /** The fixtures a step of this node reads: what it inherits, with its own layers in place. */
  readonly fixtures: FixtureView;
  /** Every env variable this node sees: its parent's, and its own added or refined. Declarations only, never values. */
  readonly env: SchemaValue;
  /** Where a root was declared (`defineSuite()`'s call site). Only a root has one. */
  readonly source?: SourceRef | undefined;
  /** Only what this node registers itself; the parent's are reached through `parent`. */
  readonly own: {
    readonly parameterTypes: readonly ParameterType[];
    readonly tableTypes: readonly TableTypeLike[];
    readonly docStringTypes: readonly DocStringTypeLike[];
    /** What the node declares in `assertions.matchers`, and what its package fixtures brought (`brought`): the executor reads both as one. */
    readonly matchers: Readonly<Record<string, AnyMatcherDef>>;
    /** What the node declares in `assertions.facets`, and what its package fixtures brought. */
    readonly facets: Readonly<Record<string, FacetDef>>;
    /** What the node's package fixtures added to `matchers` and `facets`, by fixture (D-101): where each came from. */
    readonly brought: readonly BroughtRecord[];
    readonly assertionMode: "hard" | "soft";
    /** The state slots this node declares (`slot<T>()`, `response<T>(phrase)`), by name. */
    readonly state: Readonly<Record<string, StateSlot>>;
    /** The fixtures this node declares, in layer order and then in the order written. */
    readonly fixtures: readonly FixtureRecord[];
    /** The env keys this node adds or refines. */
    readonly env: readonly string[];
    /** What the node needs from the environment: a requirement set's name (from the config), or keys of its env that must all be set. */
    readonly requires: string | readonly string[] | undefined;
    /** What the node lists in `playwright`: of `page` and `context`, which its scenarios need on Playwright (D-192). */
    readonly playwright?: readonly PlaywrightFixtureName[];
    /** The step packs the node lists in `use`, each once, in the order written. */
    readonly packs: readonly PackMeta[];
  };
}

/** One step a pack registers: the call is made once, when the pack is defined, and each attachment makes a registration from it. */
export interface PackStep {
  readonly keyword: StepKeyword;
  /** The step's text: a Cucumber expression, or a RegExp whose groups arrive as strings (D-100 1.2). */
  readonly expression: StepExpression;
  readonly options: StepOptions;
  readonly handler: (...args: any[]) => unknown;
  readonly source: SourceRef | undefined;
}

/** What a step pack holds at run time, beside the handle the author imports. Reached through `readPack`. */
export interface PackMeta {
  readonly name: string;
  /** The node an anchored pack is typed by: it can be attached to that node's descendants only. */
  readonly anchor: NodeMeta | undefined;
  /** The parameter types the pack's expressions use, by name: a node must have them on its chain. */
  readonly parameterTypes: readonly string[];
  /** The private slots (D-83): used by the pack's own steps, reached elsewhere through the pack's handle only. */
  readonly state: Readonly<Record<string, StateSlot>>;
  readonly steps: readonly PackStep[];
}

/**
 * What resolves env at run time, set by whoever knows the project: where the files are, which profile is running, and
 * the config's named requirement sets. With none, a tree resolves from the working folder and `AUTOMETA_ENVIRONMENT`.
 */
export interface EnvContext {
  readonly root: string;
  readonly environment: string;
  readonly requirements: Readonly<Record<string, unknown>>;
  /** What a scenario does when its node's `requires` is not met: `skip` (the default) or `fail`. */
  readonly onMissing: "skip" | "fail";
}

/** The fixtures visible from one place, by name: your own under `app`, package fixtures at the top of the world (D-23). */
export interface FixtureView {
  readonly app: ReadonlyMap<string, FixtureRecord>;
  readonly top: ReadonlyMap<string, FixtureRecord>;
}

/**
 * What a package fixture brings (`packageFixture(factory, { assertions })`, D-101): the matchers and facets it puts on the
 * chain of the node that declares it, and of every node below, and the package they come from.
 */
export interface BroughtAssertions {
  /** The package's name (`@autometa/http`): two fixtures with the same `from` bring one set. */
  readonly from: string;
  readonly matchers: Readonly<Record<string, AnyMatcherDef>>;
  readonly facets: Readonly<Record<string, FacetDef>>;
}

/**
 * What one fixture of a node added to the node's chain. Only the names that were added: a name the node, or an ancestor,
 * already had (the same value, or the same package's) is not repeated.
 */
export interface BroughtRecord {
  /** The key of the fixture on the node that declares it. */
  readonly fixture: string;
  readonly from: string;
  readonly matchers: Readonly<Record<string, AnyMatcherDef>>;
  readonly facets: Readonly<Record<string, FacetDef>>;
}

/**
 * One fixture as a node declares it. A record is created once, when its node is, and an instance of it lives in a scope's
 * store keyed by the record itself: two nodes that override the same name hold two records and two instances.
 */
export interface FixtureRecord {
  readonly name: string;
  readonly space: "app" | "top";
  /** Where the fixture lives: an override that names no scope has the scope it replaces. */
  readonly scope: RuntimeScope;
  readonly override: boolean;
  /** The fixture an override replaces, which its own factory reads under the same name. */
  readonly replaces: FixtureRecord | undefined;
  /** The node that declares it, and the layer of that node (from 0). */
  readonly node: string;
  readonly layer: number;
  readonly factory: (world: any) => unknown;
  /**
   * What the factory reads: the fixtures its node inherits and those of the layers before its own. A fixture declared
   * lower down, or in the same layer, is not in it (D-81), so a fixture can never read itself or a cycle.
   */
  readonly view: FixtureView;
  /** Names this node declares in the factory's own layer or a later one, which the factory is told it cannot read. */
  readonly later: ReadonlyMap<string, LaterFixture>;
  /** Names this node overrides in the factory's own layer (other than its own name): reading one is AM2518 (D-85). */
  readonly shadowed: ReadonlySet<string>;
  /** The names in `shadowed` that the factory's text mentions: what the plan warns about (D-85). */
  readonly readsShadowed: readonly string[];
  /** The fixtures of a narrower scope than this one that the factory's text names (D-99): what the plan warns about (AM2531). */
  readonly readsNarrower: readonly NarrowerRead[];
  /** What the fixture brings to its node's chain: only a package fixture with an `assertions` option does (D-101). An override brings nothing. */
  readonly brings: BroughtAssertions | undefined;
  /** The class a `provide(Class)` fixture is built from: another provider's dep finds this fixture by it (D-177). Follows a name through `override`. */
  readonly token?: unknown;
  /**
   * What a provider's deps resolved to, among the fixtures it can see: the run creates and awaits these before the fixture's
   * own factory, instead of finding them by the factory's text (D-177). Only a provider has it.
   */
  readonly reads?: readonly FixtureRecord[];
}

/**
 * A read a fixture's factory or a process hook's handler makes of a fixture of a narrower scope, as its text names it. The
 * run refuses it with AM2513 when it happens; the plan warns about it from this (D-99). It is found from the text, so it can
 * over-name a variable that has a fixture's name.
 */
export interface NarrowerRead {
  /** The fixture the text names. */
  readonly fixture: string;
  /** The scope that fixture is declared in. */
  readonly fixtureScope: RuntimeScope;
  /** The scope of the reader: the fixture's own, or the hook's. */
  readonly readerScope: RuntimeScope;
  /** The reader: the fixture's name, or the hook's kind (`BeforeRun`, ...). */
  readonly reader: string;
}

/** A fixture its node declares that a factory cannot read yet: the layer it is in, and where it will sit on the world. */
export interface LaterFixture {
  readonly layer: number;
  readonly space: "app" | "top";
}

/** The run-time half of a `slot<T>()` or `response<T>(phrase)`: all the node holds of it (the type is erased). */
export interface StateSlot {
  readonly kind: "slot" | "response";
  readonly phrase?: string;
}

/** A slot as the store and its errors name it: its name, what it is, and the node or pack that declares it. */
export interface SlotRef {
  readonly name: string;
  /**
   * Identifies the slot in a scenario's store. A node's slot: the root-most node that declares the name, and the name (a
   * redeclaration shares it; a sibling's slot of the same name does not). A pack's slot: a symbol of its own, so no node's
   * slot and no other pack's can be it, and two attachments of the pack share it (D-83).
   */
  readonly key: string | symbol;
  readonly kind: "slot" | "response";
  readonly phrase: string | undefined;
  /** The node that declares a node's slot; `undefined` for a pack's. */
  readonly owner: NodeMeta | undefined;
  /** The pack that declares a pack's slot. */
  readonly pack?: PackMeta | undefined;
}

/** One scenario's slots. A slot is "set" once written, whatever the value (`undefined` too). */
export interface ScenarioState {
  read(slot: SlotRef): unknown;
  write(slot: SlotRef, value: unknown): void;
  has(slot: SlotRef): boolean;
}

/** What the running step or hook can reach: the node it belongs to, and its scenario's state when it has one. */
export interface CurrentState {
  readonly node: string;
  /** `undefined` in a hook that runs once per feature file: no scenario holds state there. */
  readonly state: ScenarioState | undefined;
  /** Set when the asker is the factory of a fixture wider than a scenario, which has no scenario (D-107). */
  readonly factory?: CurrentFactory;
}

/** The fixture whose factory is running in this async context (D-107). */
export interface CurrentFactory {
  readonly name: string;
  readonly scope: string;
  /** The path of the node that declares the fixture. */
  readonly node: string;
}

export type StepKeyword = "Given" | "When" | "Then";

export interface StepRegistration {
  readonly kind: "step";
  readonly node: string;
  /** The node object the registration was made on: a file that runs again makes a new one, and what the old one registered is stale. */
  readonly owner: NodeMeta;
  readonly keyword: StepKeyword;
  readonly expression: StepExpression;
  readonly options: StepOptions;
  readonly handler: (...args: any[]) => unknown;
  readonly source: SourceRef | undefined;
  /** The step pack that registered it, when one did (its steps are attached to a node, not written on it). */
  readonly pack?: PackMeta | undefined;
}

export interface HookRegistration {
  readonly kind: "hook";
  readonly node: string;
  readonly owner: NodeMeta;
  readonly hook: HookKind;
  readonly options: HookOptions;
  readonly handler: (...args: any[]) => unknown;
  readonly source: SourceRef | undefined;
  /** For a process hook (`BeforeRun`, `BeforeAll`, `AfterAll`, `AfterRun`): the narrower fixtures its text names (D-99). Empty otherwise. */
  readonly readsNarrower: readonly NarrowerRead[];
}

export type Registration = StepRegistration | HookRegistration;

/**
 * What `node.current()` is told about the step or hook a call belongs to: its world, the node that declared it, and
 * whether it has ended (a callback it left behind keeps its async context).
 */
export interface CurrentStep {
  readonly world: unknown;
  readonly node: string;
  readonly ended: boolean;
}

/**
 * Everything the tree has declared in this process. It is shared state (`sharedState`, D-114), so two copies of
 * this package (an ESM and a CJS build, say) share one registry, and `@autometa/project` reads it without importing
 * this package.
 */
export interface SuiteTreeRegistry {
  /**
   * What builds the executable environment of one feature from the nodes and registrations above. `@autometa/suite-tree`
   * installs it when it loads, so a collector that reads this registry needs no import of the executor.
   */
  executor?: TreeExecutor;
  /**
   * What a feature step's table and doc string get wrong against the step that handles it, found from the registration's
   * options alone (`AM2301`, `AM2302`, `AM2309`, and with the table's header `AM2303`, `AM2304`, `AM2312`; each message starts with its code). `@autometa/suite-tree` installs it,
   * so the plan can check a bound step before a run without importing this package.
   */
  stepDataProblems?: (registration: StepRegistration, presence: { readonly hasTable: boolean; readonly hasDocString: boolean; readonly tableHeader?: { readonly row?: readonly string[]; readonly column?: readonly string[] } }) => readonly { readonly code: string; readonly message: string }[];
  /** The step or hook whose async context this is, or `undefined` outside one. `node.current()` reads it (D-108). */
  currentStep?: () => CurrentStep | undefined;
  /** The fixture whose factory is running now, or `undefined` outside one. `node.current()` asks it first (D-107). */
  currentFactory?: () => CurrentFactory | undefined;
  /** Where env is resolved from (see {@link EnvContext}). `@autometa/project` sets it when it builds a feature's entry. */
  envContext?: EnvContext;
  /** The state of the step or hook that is running now, or `undefined` outside one. `node.state.x.get()` reads it. */
  currentState?: () => CurrentState | undefined;
  /** The same node file imported twice replaces the node it declared at the same path (a second root from another file is AM2533). */
  readonly nodes: Map<string, NodeMeta>;
  /** In registration order, one per call. A host that loads the project again resets the registry first. */
  registrations: Registration[];
}

const registryState = sharedState<SuiteTreeRegistry>("@autometa/suite-tree/registry", 2, "@autometa/suite-tree");

export function getRegistry(): SuiteTreeRegistry {
  return registryState.getOrCreate(() => ({ nodes: new Map(), registrations: [] }));
}

/** Forgets every node and registration. For tests, and for a host that reloads the project. Not supported: it may change or go in any release. */
export function resetRegistry(): void {
  const registry = getRegistry();
  registry.nodes.clear();
  registry.registrations = [];
}

/**
 * Adds a registration. There is no de-duplication: a registration is a call, and a loop makes several at one place
 * with closures that differ. A host that loads a project twice in one process calls {@link resetRegistry} first.
 */
export function record(registration: Registration): void {
  getRegistry().registrations.push(registration);
}

/**
 * The host a feature runs on (D-109). A run is everything one command runs, so a host whose process is not the whole run
 * (`wholeRun: false`: Vitest, Jest and Playwright run each test file apart from the others) refuses the declarations of
 * the run, AM2534. The standalone runtime is the whole run.
 */
export interface FeatureHost {
  /** How the host is named in a message: "Vitest", "Jest", "Playwright". */
  readonly name: string;
  /** Whether one process of the host is the whole run. */
  readonly wholeRun: boolean;
  /**
   * The words for what a worker is on this host (D-111), which AM2534 uses to say what the suite can keep instead of the
   * run: "one test file" on Vitest and Jest, "one worker process" on Playwright. Left out: "one test file".
   */
  readonly worker?: string | undefined;
  /**
   * How a process that is not the run reads what the run holds (D-147 items 3 and 4): the channel of a standalone worker to
   * the command's process, where `BeforeRun` and `AfterRun` run and the run's fixtures are built. A host that gives it
   * honours the run without being the whole of it, so nothing of the run is refused there. Left out: the run is this
   * process when `wholeRun` is true, and nowhere within reach when it is false.
   */
  readonly run?: RunLink | undefined;
}

/** A run fixture as one process of a run names it to another: the node that declares it, and where it sits there. */
export interface RunFixtureAddress {
  readonly node: string;
  readonly space: "app" | "top";
  readonly name: string;
  readonly layer: number;
}

/** What became of a `BeforeRun` hook in the run's process: `hook` is its key, the same in every process of the run. */
export interface BeforeRunOutcome {
  readonly hook: string;
  /** The hook as a person names it: `BeforeRun "open the till" of "root"`. */
  readonly label?: string;
  /** What the hook threw. Absent when it passed. */
  readonly error?: unknown;
}

/** What a process that is not the run is given of it (see {@link FeatureHost.run}). */
export interface RunLink {
  /**
   * A run fixture's value, built once in the run's process, whoever asks. Rejects with the fixture's own failure, which
   * is kept as it is: the factory failed there, not here.
   */
  read(fixture: RunFixtureAddress): Promise<unknown>;
  /** What became of a `BeforeRun` hook there; `undefined` when it did not run. */
  beforeRun(hook: string): BeforeRunOutcome | undefined;
}

/** What an executor needs to build the environment of one feature (see `createTreeEnvironment`). */
export interface EnvironmentRequest {
  /**
   * The feature file: its name, its own tags and its uri (relative to the project root; a `\` is read as `/`). A feature
   * fixture or `BeforeFeature` hook has no scenario to read them from, so the project always says.
   */
  readonly feature: { readonly name: string; readonly tags: readonly string[]; readonly uri: string };
  /** The feature's node path. */
  readonly node: string;
  /** The nodes from the root down to `node`. */
  readonly chain: readonly NodeMeta[];
  /** The steps the feature can see, in the order they are tried (most specific first). */
  readonly steps: readonly StepRegistration[];
  /** The hooks of the nodes in `chain`, in registration order. */
  readonly hooks: readonly HookRegistration[];
  /**
   * How a source file is shown to people: relative to the project root, with `/`. A hook's failure and its events name
   * the author's line this way. The project says (it already does for `feature.uri`); without it the file is shown as
   * the call site gave it, with `/` for `\`.
   */
  readonly fileOf?: (file: string) => string;
  /**
   * The host the feature runs on, and whether its process is the whole run (D-109). Absent: the caller's process is the run.
   */
  readonly host?: FeatureHost | undefined;
}

/** The environment, and the plan's definition made for each registration, in the request's order. */
export interface EnvironmentResult {
  readonly environment: object;
  readonly steps: readonly object[];
  readonly hooks: readonly object[];
}

export interface TreeExecutor {
  createEnvironment(request: EnvironmentRequest): EnvironmentResult;
}
