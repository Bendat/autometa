import type {
  ScopeExecutionAdapter,
  ScopeNode,
  ScenarioSummary,
  StepDefinition,
  ExecutionMode,
  TimeoutSpec,
} from "@autometa/scopes";
import type {
  SimpleCompiledScenario,
  SimpleExampleGroup,
  SimpleFeature,
  SimpleRule,
  SimpleScenario,
  SimpleScenarioOutline,
  SimpleStep,
} from "@autometa/gherkin";

/**
 * The statuses that say a scenario ended with no verdict: the evidence did not decide (`"inconclusive"`),
 * the grader failed (`"judge-error"`), or a budget ran out first (`"budget-exceeded"`). They match the same
 * members of `ScenarioEventStatus` in `@autometa/events`.
 */
export type ScenarioEndStatus = "inconclusive" | "judge-error" | "budget-exceeded";

/**
 * Status values tracked for each executable scenario row within a feature. `"pending"` is also what a
 * scenario is before it has run. Matches `ScenarioEventStatus` in `@autometa/events`.
 */
export type ScenarioStatus = "pending" | "passed" | "failed" | "skipped" | ScenarioEndStatus;

/**
 * Runtime result metadata captured for a scenario or example execution.
 */
export interface ScenarioResult {
  readonly status: ScenarioStatus;
  readonly error?: Error;
  readonly reason?: string;
  readonly startedAt?: number;
  readonly completedAt?: number;
}

/**
 * Shared metadata for the fully qualified Gherkin location of a node.
 */
export interface QualifiedPathSegment {
  readonly keyword: string;
  readonly name?: string;
  readonly suffix?: string;
}

/**
 * A problem found while resolving Gherkin steps against registered step definitions.
 */
export interface StepResolutionIssue {
  /** "undefined": no definition matched. "ambiguous": more than one definition matched. */
  readonly kind: "undefined" | "ambiguous";
  /** Index of the step within `gherkinSteps` (background steps included). */
  readonly index: number;
  readonly keyword?: string;
  readonly text: string;
  /** Location of the step in the feature file (1-based). */
  readonly line?: number;
  readonly column?: number;
  /** Human readable explanation, including closest-match suggestions when available. */
  readonly message: string;
  /** Closest registered expressions (undefined steps only). */
  readonly suggestions: {
    readonly sameType: readonly string[];
    readonly differentType: readonly string[];
    /**
     * True when `sameType` holds a single candidate that scored below the similarity
     * threshold. It is shown so the report is never empty, but it is only a hint.
     */
    readonly weakMatch?: boolean;
  };
  /** Competing definitions, with their source location when known (ambiguous steps only). */
  readonly candidates: readonly string[];
}

export interface ScenarioExecution<World> {
  readonly id: string;
  readonly type: "scenario" | "example";
  readonly name: string;
  readonly keyword: string;
  readonly qualifiedName: string;
  readonly tags: readonly string[];
  readonly mode: ExecutionMode;
  readonly pending: boolean;
  readonly pendingReason?: string;
  readonly timeout?: TimeoutSpec;
  readonly data?: Record<string, unknown>;
  readonly feature: FeatureNode<World>;
  readonly rule?: RuleNode<World>;
  readonly outline?: ScenarioOutlineNode<World>;
  readonly scope: ScopeNode<World>;
  readonly summary: ScenarioSummary<World>;
  readonly gherkin: SimpleScenario | SimpleCompiledScenario;
  readonly gherkinSteps: readonly SimpleStep[];
  readonly steps: readonly StepDefinition<World>[];
  readonly ancestors: readonly ScopeNode<World>[];
  readonly result: ScenarioResult;
  /**
   * Resolves every step against all visible definitions without invoking any handler and
   * reports undefined and ambiguous steps. Evaluated lazily (used by dry runs).
   */
  analyzeSteps?(): readonly StepResolutionIssue[];
  markPassed(): void;
  markFailed(error: unknown): void;
  markSkipped(reason?: string): void;
  markPending(reason?: string): void;
  /**
   * Ends the scenario with a status that is not a pass or a plain failure (see {@link ScenarioEndStatus}).
   * `reason` says why; `error` is what ended it, when something was thrown.
   */
  markEnded(status: ScenarioEndStatus, reason?: string, error?: unknown): void;
  reset(): void;
}

export interface ScenarioOutlineExample<World> extends ScenarioExecution<World> {
  readonly outline: ScenarioOutlineNode<World>;
  readonly exampleGroup: SimpleExampleGroup;
  readonly compiled: SimpleCompiledScenario;
  readonly exampleIndex: number;
}

export interface ScenarioNode<World> extends ScenarioExecution<World> {
  readonly gherkin: SimpleScenario;
}

export interface ScenarioOutlineNode<World> {
  readonly type: "scenarioOutline";
  readonly name: string;
  readonly keyword: string;
  readonly qualifiedName: string;
  readonly outline: SimpleScenarioOutline;
  readonly scope: ScopeNode<World>;
  readonly summary: ScenarioSummary<World>;
  readonly tags: readonly string[];
  readonly mode: ExecutionMode;
  readonly pending: boolean;
  readonly pendingReason?: string;
  readonly timeout?: TimeoutSpec;
  readonly data?: Record<string, unknown>;
  readonly ancestors: readonly ScopeNode<World>[];
  readonly examples: readonly ScenarioOutlineExample<World>[];
}

export interface RuleNode<World> {
  readonly type: "rule";
  readonly name: string;
  readonly keyword: string;
  readonly qualifiedName: string;
  readonly rule: SimpleRule;
  readonly scope: ScopeNode<World>;
  readonly scenarios: readonly ScenarioNode<World>[];
  readonly scenarioOutlines: readonly ScenarioOutlineNode<World>[];
  readonly background?: SimpleScenario;
}

export interface FeatureNode<World> {
  readonly type: "feature";
  readonly name: string;
  readonly keyword: string;
  readonly feature: SimpleFeature;
  readonly scope: ScopeNode<World>;
  readonly scenarios: readonly ScenarioNode<World>[];
  readonly scenarioOutlines: readonly ScenarioOutlineNode<World>[];
  readonly rules: readonly RuleNode<World>[];
  readonly background?: SimpleScenario;
  listExecutables(): readonly ScenarioExecution<World>[];
}

export interface TestPlan<World> {
  readonly feature: FeatureNode<World>;
  listExecutables(): readonly ScenarioExecution<World>[];
  listFailed(): readonly ScenarioExecution<World>[];
  findById(id: string): ScenarioExecution<World> | undefined;
  findByQualifiedName(name: string): ScenarioExecution<World> | undefined;
}

export interface BuildTestPlanOptions<World> {
  readonly feature: SimpleFeature;
  readonly adapter: ScopeExecutionAdapter<World>;
  readonly featureScope?: ScopeNode<World>;
}
