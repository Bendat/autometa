
export type ScopeKind =
  | "root"
  | "feature"
  | "rule"
  | "scenario"
  | "scenarioOutline";

export type ExecutionMode = "default" | "skip" | "only" | "concurrent" | "sequential";

export type TimeoutUnit = "ms" | "s" | "m" | "h";

/**
 * A length of time as text: a number and a unit, such as `'500ms'`, `'30s'`, `'2m'` or `'1h'`. It is the grammar of
 * config's `test.timeout`, of `ensure.eventually`'s `timeout`, and of a step's and a hook's `timeout`. The executor's
 * `parseDurationString` reads it.
 */
export type DurationString = `${number}${TimeoutUnit}`;

/**
 * A timeout: milliseconds, a {@link DurationString} such as `'500ms'`, `'30s'`, `'2m'` or `'1h'`, or
 * `{ duration, unit }`.
 */
export type TimeoutSpec = number | DurationString | { readonly duration: number; readonly unit: TimeoutUnit };

export interface SourceRef {
  readonly file?: string;
  readonly line?: number;
  readonly column?: number;
}

export type PendingState =
  | boolean
  | string
  | {
      readonly reason?: string;
    };

export interface ScopeMetadata {
  readonly tags?: readonly string[];
  readonly description?: string;
  readonly timeout?: TimeoutSpec;
  readonly mode?: ExecutionMode;
  readonly source?: SourceRef;
  readonly data?: Record<string, unknown>;
  readonly examples?: readonly ScenarioOutlineExamples[];
  readonly pending?: PendingState;
}

export type StepKeyword = "Given" | "When" | "Then" | "And" | "But";

export interface StepRuntimeOptions<World> {
  readonly world: World;
  readonly interpolatedText: string;
  readonly dataTable?: unknown;
  readonly attachments?: readonly unknown[];
  readonly docstring?: string;
}

export type StepHandler<World, TArgs extends unknown[] = unknown[]> = (
  world: World,
  ...args: TArgs
) => unknown | Promise<unknown>;

export type StepExpression = string | RegExp;

export type CucumberExpressionTypeMap = Record<string, unknown>;

export type DefaultCucumberExpressionTypes = {
  readonly int: number;
  readonly float: number;
  readonly number: number;
  readonly double: number;
  readonly bigdecimal: string;
  readonly byte: number;
  readonly short: number;
  readonly long: number;
  readonly biginteger: bigint;
  readonly word: string;
  readonly string: string;
  readonly "": string;
};

export type WithDefaultCucumberExpressionTypes<
  T extends CucumberExpressionTypeMap
> = DefaultCucumberExpressionTypes & T;

type Whitespace = " " | "\n" | "\t" | "\r";

type TrimStart<S extends string> = S extends `${Whitespace}${infer Rest}`
  ? TrimStart<Rest>
  : S;

type TrimEnd<S extends string> = S extends `${infer Rest}${Whitespace}`
  ? TrimEnd<Rest>
  : S;

type Trim<S extends string> = TrimEnd<TrimStart<S>>;

type StepExpressionParameterNames<Expression extends string> =
  Expression extends `${infer _Prefix}{${infer Param}}${infer Rest}`
    ? [Trim<Param>, ...StepExpressionParameterNames<Rest>]
    : [];

type ParameterTypeFor<
  Name extends string,
  Types extends CucumberExpressionTypeMap
> = Name extends keyof Types ? Types[Name] : unknown;

type MapParametersToTypes<
  Params extends readonly string[],
  Types extends CucumberExpressionTypeMap
> = Params extends readonly [infer Head, ...infer Tail]
  ? Head extends string
    ? [
        ParameterTypeFor<Head, Types>,
        ...MapParametersToTypes<
          Tail extends readonly string[] ? Tail : [],
          Types
        >
      ]
    : MapParametersToTypes<Tail extends readonly string[] ? Tail : [], Types>
  : [];

export type StepArgumentsForExpression<
  Expression extends StepExpression,
  Types extends CucumberExpressionTypeMap
> = Expression extends string
  ? MapParametersToTypes<
      StepExpressionParameterNames<Expression>,
      Types
    >
  : Expression extends RegExp
    ? unknown[]
    : unknown[];

export interface StepDefinition<World> {
  readonly id: string;
  readonly keyword: StepKeyword;
  readonly expression: StepExpression;
  readonly handler: StepHandler<World>;
  readonly options: NormalizedStepOptions;
  readonly source?: SourceRef;
}

export type HookType =
  | "beforeFeature"
  | "afterFeature"
  | "beforeRule"
  | "afterRule"
  | "beforeScenario"
  | "afterScenario"
  | "beforeScenarioOutline"
  | "afterScenarioOutline"
  | "beforeStep"
  | "afterStep";

export type HookHandler<World> = (context: HookContext<World>) => unknown | Promise<unknown>;

export interface HookContext<World> {
  readonly world: World;
  readonly scope: ScopeNode<World>;
  readonly metadata?: Record<string, unknown>;
}

export interface HookDefinition<World> {
  readonly id: string;
  readonly type: HookType;
  readonly description?: string;
  readonly handler: HookHandler<World>;
  readonly options: NormalizedHookOptions;
  readonly source?: SourceRef;
}

export type HookRegistration<World> = HookDefinition<World> & {
  order: (order: number) => HookRegistration<World>;
  /**
   * Restrict the hook to scenarios (or feature/rule scopes) whose effective tags
   * match. Each argument is a tag expression such as `@a` or `@a` and not `@b`;
   * the hook runs when any argument matches. Calls append to existing tags.
   */
  tags: (...tags: readonly StepTagInput[]) => HookRegistration<World>;
};

export interface StepOptions {
  readonly tags?: readonly string[];
  readonly timeout?: TimeoutSpec;
  readonly mode?: ExecutionMode;
  readonly data?: Record<string, unknown>;
  /**
   * Declares the step's table: `tableOf(...)`, `tableOf.schema(...)` or a `defineTableType(...)`
   * value from `@autometa/gherkin`. The executor reads the feature's table through it and puts
   * the typed table on the world as `table`.
   */
  readonly table?: object;
  /** Read the declared table transposed first: for a vertical (key/value) table. Needs `table`. */
  readonly transpose?: boolean;
  /**
   * Declares the step's doc string: `docStringOf(...)`, `docStringOf.json(...)` or a
   * `defineDocStringType(...)` value from `@autometa/gherkin`. The typed doc string is on the
   * world as `docString`.
   */
  readonly docString?: object;
  /**
   * `"setup"`: in a load (`autometa perf`), the step runs in every iteration and counts its failures and the iteration's
   * time, but is listed quietly under its scenario and its HTTP calls are not tabled as operations (D-201). Every other
   * step is timed. Ordinary runs ignore it.
   */
  readonly perf?: "setup";
}

export type StepTagInput = string | readonly string[];

export interface HookOptions {
  readonly tags?: readonly string[];
  readonly timeout?: TimeoutSpec;
  readonly order?: number;
  readonly mode?: ExecutionMode;
  readonly data?: Record<string, unknown>;
  /**
   * Where the hook was written, for a library that registers hooks on its author's behalf (the suite tree). Without
   * it the source is the first stack frame outside Autometa's registering packages.
   */
  readonly source?: SourceRef;
}

export interface NormalizedStepOptions {
  readonly tags: readonly string[];
  readonly timeout?: TimeoutSpec;
  readonly mode: ExecutionMode;
  readonly data?: Record<string, unknown>;
  /** The step's declared table (see {@link StepOptions.table}). */
  readonly table?: object;
  readonly transpose?: boolean;
  /** The step's declared doc string (see {@link StepOptions.docString}). */
  readonly docString?: object;
  /** A load's set-up step (see {@link StepOptions.perf}). */
  readonly perf?: "setup";
}

export interface NormalizedHookOptions {
  readonly tags: readonly string[];
  readonly timeout?: TimeoutSpec;
  readonly order?: number;
  readonly mode: ExecutionMode;
  readonly data?: Record<string, unknown>;
}

/**
 * The definition a feature's step is bound to, recorded by the plan that ran before the worker did.
 * `step` is the definition's id, or `null` when the plan found none (undefined, or out of scope), so the
 * step is reported undefined as it always was. `rows` is for an outline step whose example rows bind
 * differently: the id (or `null`) by the step's text with the placeholders filled in. `unrecorded` is for an
 * outline step with more distinct example texts than the model keeps: the plan saw a sample of its rows, so
 * the worker matches that step itself. `skipped` (with `rows`) lists the texts of rows whose Examples block the
 * selection excludes: they are not run, so nothing is bound for them.
 *
 * A `null` that the plan found out of scope rather than undefined carries `outOfScope` (for a `rows` binding, by
 * the row's text): the plan's own finding, so the step fails at run time with the code and text the preflight
 * printed for it. Without it a `null` is an undefined step (AM2101).
 */
export type RecordedStepBinding =
  | { readonly step: string | null; readonly outOfScope?: RecordedOutOfScope }
  | {
      readonly rows: { readonly [text: string]: string | null };
      readonly skipped?: readonly string[];
      readonly outOfScope?: { readonly [text: string]: RecordedOutOfScope };
    }
  | { readonly unrecorded: true };

/**
 * The plan's finding for a step whose definition exists but is out of scope: `AM2103`, or `AM2104` when the
 * definition sits in a sibling module. `message` is the finding's text without the code.
 */
export interface RecordedOutOfScope {
  readonly code: "AM2103" | "AM2104";
  readonly message: string;
}

/**
 * What the plan recorded for one feature (project-model 4.5): the binding of each step, by the line it
 * is written on. A worker that is given these executes them and never matches a step again.
 */
export interface RecordedBindings {
  /** Where they came from, named in the errors a worker raises (the manifest's path). */
  readonly source?: string;
  readonly lines: { readonly [line: number]: RecordedStepBinding | undefined };
}

export interface ScopeNode<World> {
  readonly id: string;
  readonly kind: ScopeKind;
  readonly name: string;
  readonly mode: ExecutionMode;
  readonly tags: readonly string[];
  readonly pending: boolean;
  readonly pendingReason?: string;
  readonly timeout?: TimeoutSpec;
  readonly description?: string;
  readonly source?: SourceRef;
  readonly data?: Record<string, unknown>;
  readonly examples?: readonly ScenarioOutlineExamples[];
  readonly steps: StepDefinition<World>[];
  readonly hooks: HookDefinition<World>[];
  readonly children: ScopeNode<World>[];
  /** On a feature scope: the bindings the plan recorded for its steps. Absent when the worker matches for itself. */
  readonly bindings?: RecordedBindings;
}

export interface ScopePlan<World> {
  readonly root: ScopeNode<World>;
  readonly stepsById: ReadonlyMap<string, StepDefinition<World>>;
  readonly hooksById: ReadonlyMap<string, HookDefinition<World>>;
  readonly scopesById: ReadonlyMap<string, ScopeNode<World>>;
  readonly worldFactory?: WorldFactory<World>;
  readonly parameterRegistry?: ParameterRegistryLike;
}

export type ExecutableScopeFn<Args extends unknown[], Return> = ((...args: Args) => Return) & {
  skip: (...args: Args) => Return;
  only: (...args: Args) => Return;
  concurrent: (...args: Args) => Return;
};

export interface ScenarioSummary<World> {
  readonly id: string;
  readonly scenario: ScopeNode<World>;
  readonly feature: ScopeNode<World>;
  readonly rule?: ScopeNode<World>;
  readonly ancestors: readonly ScopeNode<World>[];
  readonly steps: readonly StepDefinition<World>[];
}

export interface ScopeExecutionAdapter<World> {
  readonly plan: ScopePlan<World>;
  readonly features: readonly ScopeNode<World>[];
  createWorld(scope: ScopeNode<World>, parentWorld?: World): Promise<World>;
  getScope(id: string): ScopeNode<World> | undefined;
  getSteps(scopeId: string): readonly StepDefinition<World>[];
  getHooks(scopeId: string): readonly HookDefinition<World>[];
  getAncestors(scopeId: string): readonly ScopeNode<World>[];
  listScenarios(): readonly ScenarioSummary<World>[];
  getParameterRegistry(): ParameterRegistryLike | undefined;
}

export interface ParameterRegistryLike {
  readonly lookupByTypeName?: (name: string) => unknown;
  readonly defineParameterType?: (definition: unknown) => void;
}

export interface WorldFactoryContext<World> {
  readonly scope: ScopeNode<World>;
  readonly parent?: World;
}

export type WorldFactory<World> = (
  context: WorldFactoryContext<World>
) => World | Promise<World>;

export interface CreateScopesOptions<World = unknown> {
  readonly idFactory?: () => string;
  readonly defaultMode?: ExecutionMode;
  readonly worldFactory?: WorldFactory<World>;
  readonly parameterRegistry?: ParameterRegistryLike;
}

export interface ScopeRegistrationOptions extends ScopeMetadata {
  readonly name?: string;
}

export type FeatureInput =
  | string
  | (ScopeRegistrationOptions & { readonly title?: string; readonly file?: string });

export interface ScenarioInput extends ScopeRegistrationOptions {
  readonly title: string;
}

export interface ScenarioOutlineExamples {
  readonly name?: string;
  readonly description?: string;
  readonly tags?: readonly string[];
  readonly table: readonly (readonly string[])[];
}

export interface DecoratorFeatureDescriptor extends ScopeRegistrationOptions {
  readonly name: string;
}

export interface DecoratorRuleDescriptor extends ScopeRegistrationOptions {
  readonly name: string;
}

export interface DecoratorScenarioDescriptor extends ScopeRegistrationOptions {
  readonly name: string;
  readonly kind: "scenario" | "scenarioOutline";
}

export interface DecoratorStepDescriptor<World> {
  readonly keyword: StepKeyword;
  readonly expression: StepExpression;
  readonly handler: StepHandler<World>;
  readonly options?: StepOptions;
}

export interface DecoratorHookDescriptor<World> {
  readonly type: HookType;
  readonly handler: HookHandler<World>;
  readonly description?: string;
  readonly options?: HookOptions;
}

export type FeatureDsl<World> = ExecutableScopeFn<[FeatureInput, unknown?, unknown?], ScopeNode<World>>;

export type ScopeDsl<World> = ExecutableScopeFn<
  [string | ScopeRegistrationOptions, unknown?, unknown?],
  ScopeNode<World>
>;

export interface StepDsl<
  World,
  Types extends CucumberExpressionTypeMap = DefaultCucumberExpressionTypes
> {
  <Expression extends StepExpression>(
    expression: Expression,
    handler: StepHandler<
      World,
      StepArgumentsForExpression<
        Expression,
        WithDefaultCucumberExpressionTypes<Types>
      >
    >,
    options?: StepOptions
  ): StepDefinition<World>;
  skip: StepDsl<World, Types>;
  only: StepDsl<World, Types>;
  concurrent: StepDsl<World, Types>;
  tags: (
    ...tags: readonly StepTagInput[]
  ) => StepDsl<World, Types>;
}

export type HookDsl<World> = ExecutableScopeFn<[unknown?, unknown?, unknown?], HookRegistration<World>> &
  ((handler: HookHandler<World>, options?: HookOptions) => HookRegistration<World>) &
  ((description: string, handler: HookHandler<World>, options?: HookOptions) => HookRegistration<World>);

export interface ScopesDsl<
  World,
  Types extends CucumberExpressionTypeMap = DefaultCucumberExpressionTypes
> {
  readonly feature: FeatureDsl<World>;
  readonly rule: ScopeDsl<World>;
  readonly scenario: ScopeDsl<World>;
  readonly scenarioOutline: ScopeDsl<World>;
  readonly given: StepDsl<World, Types>;
  readonly when: StepDsl<World, Types>;
  readonly then: StepDsl<World, Types>;
  readonly and: StepDsl<World, Types>;
  readonly but: StepDsl<World, Types>;
  readonly beforeFeature: HookDsl<World>;
  readonly afterFeature: HookDsl<World>;
  readonly beforeRule: HookDsl<World>;
  readonly afterRule: HookDsl<World>;
  readonly beforeScenario: HookDsl<World>;
  readonly afterScenario: HookDsl<World>;
  readonly beforeScenarioOutline: HookDsl<World>;
  readonly afterScenarioOutline: HookDsl<World>;
  readonly beforeStep: HookDsl<World>;
  readonly afterStep: HookDsl<World>;
  readonly plan: () => ScopePlan<World>;
}
