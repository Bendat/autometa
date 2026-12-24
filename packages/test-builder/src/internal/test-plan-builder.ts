import { ParameterPatternError, isParameterPatternError } from "@autometa/cucumber-expressions";
import { CucumberExpression, RegularExpression, ParameterTypeRegistry } from "@cucumber/cucumber-expressions";
import { hasStringGroups } from "./string-groups";
import { createDefaultParameterTypes } from "@autometa/cucumber-expressions";
import { DiagnosticError } from "@autometa/errors";
import type {
  ScopeExecutionAdapter,
  ScopeNode,
  ScenarioSummary,
  StepDefinition,
  StepExpression,
  StepKeyword,
  NormalizedStepOptions,
  ExecutionMode,
  ParameterRegistryLike,
  RecordedBindings,
  RecordedOutOfScope,
  RecordedStepBinding,
} from "@autometa/scopes";
import type {
  SimpleFeature,
  SimpleRule,
  SimpleScenario,
  SimpleScenarioOutline,
  SimpleStep,
} from "@autometa/gherkin";
import type {
  FeatureNode,
  QualifiedPathSegment,
  RuleNode,
  ScenarioExecution,
  ScenarioNode,
  ScenarioOutlineExample,
  ScenarioOutlineNode,
  StepResolutionIssue,
  TestPlan,
} from "../types";
import {
  createFeatureNode,
  createRuleNode,
  createScenarioNode,
  createScenarioOutlineExample,
  createScenarioOutlineNode,
} from "./nodes";
import {
  ScenarioKindKey,
  ScenarioSummaryBuckets,
  bucketScenarioSummaries,
  createSummaryKey,
  describeSummary,
} from "./summaries";
import {
  buildExampleSuffix,
  buildQualifiedName,
  buildScopeSuffix,
  cloneData,
  collectTags,
  combineSteps,
  createExampleData,
  groupCompiledScenarios,
  mergeData,
  normalizeKeyword,
  isRule,
  isScenario,
  isScenarioOutline,
} from "./utils";
import { RecordedBindingError } from "../recorded-bindings";
import { findChildScope } from "./scope-resolution";
import { scoreStepAgainstExpression } from "./step-similarity";

/** A step no definition matches, at run time. The plan's AM2101. */
const UNDEFINED_STEP_CODE = "AM2101";

const FEATURE_SEGMENT_KEY = "feature";
const RULE_SEGMENT_KEY = "rule";
const EXAMPLE_SEGMENT_KEY = "Example";

export class TestPlanBuilder<World> {
  private static readonly SUGGESTION_LIMIT_PER_GROUP = 3;
  /**
   * Similarity threshold in [0, 1].
   * 1.0 = identical, 0.0 = completely different.
   */
  private static readonly SUGGESTION_MIN_SIMILARITY_SAME_TYPE = 0.6;
  private static readonly SUGGESTION_MIN_SIMILARITY_DIFFERENT_TYPE = 0.85;
  private readonly executions: ScenarioExecution<World>[] = [];
  private readonly byId = new Map<string, ScenarioExecution<World>>();
  private readonly byQualifiedName = new Map<string, ScenarioExecution<World>>();
  private readonly featureScenarios: ScenarioNode<World>[] = [];
  private readonly featureScenarioOutlines: ScenarioOutlineNode<World>[] = [];
  private readonly featureRules: RuleNode<World>[] = [];
  private readonly ruleScenarioMap = new Map<RuleNode<World>, ScenarioNode<World>[]>();
  private readonly ruleOutlineMap = new Map<RuleNode<World>, ScenarioOutlineNode<World>[]>();
  private readonly outlineExamplesMap = new Map<ScenarioOutlineNode<World>, ScenarioOutlineExample<World>[]>();
  private readonly summaryBuckets: ScenarioSummaryBuckets<World>;
  private readonly featureSegment: QualifiedPathSegment;
  private readonly parameterRegistry: ParameterTypeRegistry;
  private featureNode!: FeatureNode<World>;

  constructor(
    private readonly feature: SimpleFeature,
    private readonly featureScope: ScopeNode<World>,
    private readonly adapter: ScopeExecutionAdapter<World>
  ) {
    const summaries = adapter
      .listScenarios()
      .filter((summary) => summary.feature.id === featureScope.id);
    this.summaryBuckets = bucketScenarioSummaries(summaries);
    this.featureSegment = {
      keyword: normalizeKeyword(feature.keyword ?? FEATURE_SEGMENT_KEY),
      name: feature.name,
      suffix: buildScopeSuffix(featureScope.id),
    };
    this.parameterRegistry = resolveParameterRegistry(adapter.getParameterRegistry?.());
    createDefaultParameterTypes<unknown>()(this.parameterRegistry);
  }

  build(): TestPlan<World> {
    this.featureNode = createFeatureNode({
      feature: this.feature,
      scope: this.featureScope,
      executions: this.executions,
      scenarios: this.featureScenarios,
      outlines: this.featureScenarioOutlines,
      rules: this.featureRules,
    });

    for (const element of this.feature.elements ?? []) {
      if (isRule(element)) {
        this.processRule(element);
      } else if (isScenarioOutline(element)) {
        this.processScenarioOutline(element, undefined);
      } else if (isScenario(element)) {
        this.processScenario(element, undefined);
      }
    }

    this.ensureAllSummariesConsumed();

    return new TestPlanImpl(
      this.featureNode,
      this.executions,
      this.byId,
      this.byQualifiedName
    );
  }

  private processRule(rule: SimpleRule): void {
    const ruleScope = findChildScope(this.featureScope, "rule", rule.name);
    const qualifiedName = buildQualifiedName([
      this.featureSegment,
      {
        keyword: normalizeKeyword(rule.keyword ?? RULE_SEGMENT_KEY),
        name: rule.name,
        suffix: buildScopeSuffix(ruleScope.id),
      },
    ]);

    const ruleScenarios: ScenarioNode<World>[] = [];
    const ruleOutlines: ScenarioOutlineNode<World>[] = [];

    const ruleNode = createRuleNode<World>({
      rule,
      scope: ruleScope,
      qualifiedName,
      scenarios: ruleScenarios,
      outlines: ruleOutlines,
    });

    this.ruleScenarioMap.set(ruleNode, ruleScenarios);
    this.ruleOutlineMap.set(ruleNode, ruleOutlines);
    this.featureRules.push(ruleNode);

    for (const element of rule.elements ?? []) {
      if (isScenarioOutline(element)) {
        this.processScenarioOutline(element, ruleNode);
      } else if (isScenario(element)) {
        this.processScenario(element, ruleNode);
      }
    }
  }

  private processScenario(
    gherkinScenario: SimpleScenario,
    ruleNode: RuleNode<World> | undefined
  ): void {
    const ruleScope = ruleNode?.scope;
    const summary = this.consumeSummary(
      "scenario",
      gherkinScenario.name,
      ruleScope
    );

    if (summary.scenario.kind !== "scenario") {
      throw new Error(
        `Scope mismatch: expected scenario kind 'scenario' but received '${summary.scenario.kind}' for '${gherkinScenario.name}'`
      );
    }

    const qualifiedName = buildQualifiedName([
      this.featureSegment,
      ...(ruleNode
        ? [
            {
              keyword: normalizeKeyword(ruleNode.keyword),
              name: ruleNode.name,
              suffix: buildScopeSuffix(ruleNode.scope.id),
            } as const,
          ]
        : []),
      {
        keyword: normalizeKeyword(gherkinScenario.keyword ?? "Scenario"),
        name: gherkinScenario.name,
        suffix: buildScopeSuffix(summary.scenario.id),
      },
    ]);

    const gherkinSteps = combineSteps(
      this.feature.background?.steps,
      ruleNode?.background?.steps,
      gherkinScenario.steps
    );

    const resolvedSteps = this.resolveStepDefinitions(summary, gherkinSteps, {
      scenario: gherkinScenario.name,
      ...(ruleNode ? { rule: ruleNode.name } : {}),
    });

    const scenarioData = cloneData(summary.scenario.data);
    const scenarioNode = createScenarioNode<World>({
      id: summary.id,
      feature: this.featureNode,
      name: gherkinScenario.name,
      keyword: gherkinScenario.keyword ?? "Scenario",
      qualifiedName,
      tags: collectTags(
        this.feature.tags,
        ruleNode?.rule.tags,
        gherkinScenario.tags,
        summary.feature.tags,
        summary.scenario.tags
      ),
      mode: summary.scenario.mode,
      pending: summary.scenario.pending,
      ...(summary.scenario.pendingReason
        ? { pendingReason: summary.scenario.pendingReason }
        : {}),
      scope: summary.scenario,
      summary,
      gherkin: gherkinScenario,
      gherkinSteps,
      steps: resolvedSteps,
      analyzeSteps: () =>
        this.analyzeStepResolution(summary, gherkinSteps, {
          scenario: gherkinScenario.name,
          ...(ruleNode ? { rule: ruleNode.name } : {}),
        }),
      ancestors: summary.ancestors,
      ...(ruleNode ? { rule: ruleNode } : {}),
      ...(summary.scenario.timeout !== undefined ? { timeout: summary.scenario.timeout } : {}),
      ...(scenarioData ? { data: scenarioData } : {}),
    });

    if (ruleNode) {
      this.getRuleScenarios(ruleNode).push(scenarioNode);
    } else {
      this.featureScenarios.push(scenarioNode);
    }

    this.registerExecution(scenarioNode);
  }

  private processScenarioOutline(
    outline: SimpleScenarioOutline,
    ruleNode: RuleNode<World> | undefined
  ): void {
    const ruleScope = ruleNode?.scope;
    const summary = this.consumeSummary(
      "scenarioOutline",
      outline.name,
      ruleScope
    );

    if (summary.scenario.kind !== "scenarioOutline") {
      throw new Error(
        `Scope mismatch: expected scenario kind 'scenarioOutline' but received '${summary.scenario.kind}' for '${outline.name}'`
      );
    }

    const outlineQualifiedName = buildQualifiedName([
      this.featureSegment,
      ...(ruleNode
        ? [
            {
              keyword: normalizeKeyword(ruleNode.keyword),
              name: ruleNode.name,
              suffix: buildScopeSuffix(ruleNode.scope.id),
            } as const,
          ]
        : []),
      {
        keyword: normalizeKeyword(outline.keyword ?? "Scenario Outline"),
        name: outline.name,
        suffix: buildScopeSuffix(summary.scenario.id),
      },
    ]);

    const outlineData = cloneData(summary.scenario.data);
    const outlineExamples: ScenarioOutlineExample<World>[] = [];

    const outlineNode = createScenarioOutlineNode<World>({
      outline,
      summary,
      scope: summary.scenario,
      keyword: outline.keyword ?? "Scenario Outline",
      name: outline.name,
      qualifiedName: outlineQualifiedName,
      tags: collectTags(
        this.feature.tags,
        ruleNode?.rule.tags,
        outline.tags,
        summary.feature.tags,
        summary.scenario.tags
      ),
      mode: summary.scenario.mode,
      pending: summary.scenario.pending,
      ...(summary.scenario.pendingReason
        ? { pendingReason: summary.scenario.pendingReason }
        : {}),
      ancestors: summary.ancestors,
      feature: this.featureNode,
      ...(summary.scenario.timeout !== undefined ? { timeout: summary.scenario.timeout } : {}),
      ...(outlineData ? { data: outlineData } : {}),
      ...(ruleNode ? { rule: ruleNode } : {}),
      examples: outlineExamples,
    });

    this.outlineExamplesMap.set(outlineNode, outlineExamples);

    if (ruleNode) {
      this.getRuleOutlines(ruleNode).push(outlineNode);
    } else {
      this.featureScenarioOutlines.push(outlineNode);
    }

    const compiledByGroup = groupCompiledScenarios(outline.compiledScenarios);

    for (const group of outline.exampleGroups ?? []) {
      const compiledForGroup = compiledByGroup.get(group.id) ?? [];
      compiledForGroup.sort((a, b) => a.exampleIndex - b.exampleIndex);

      for (const compiled of compiledForGroup) {
        const qualifiedName = buildQualifiedName([
          this.featureSegment,
          ...(ruleNode
            ? [
                {
                  keyword: normalizeKeyword(ruleNode.keyword),
                  name: ruleNode.name,
                  suffix: buildScopeSuffix(ruleNode.scope.id),
                } as const,
              ]
            : []),
          {
            keyword: normalizeKeyword(outline.keyword ?? "Scenario Outline"),
            name: outline.name,
            suffix: buildScopeSuffix(summary.scenario.id),
          },
          {
            keyword: EXAMPLE_SEGMENT_KEY,
            name: compiled.name,
            suffix: buildExampleSuffix(compiled.id, compiled.exampleIndex),
          },
        ]);

        const gherkinSteps = combineSteps(
          this.feature.background?.steps,
          ruleNode?.background?.steps,
          compiled.steps
        );

        const resolvedSteps = this.resolveStepDefinitions(summary, gherkinSteps, {
          scenario: compiled.name,
          outline: outline.name,
          ...(ruleNode ? { rule: ruleNode.name } : {}),
        });

        const exampleData = mergeData(
          cloneData(summary.scenario.data),
          createExampleData(group, compiled)
        );

        const exampleExecution = createScenarioOutlineExample<World>({
          id: compiled.id,
          feature: this.featureNode,
          outline: outlineNode,
          name: compiled.name,
          keyword: compiled.keyword ?? outline.keyword ?? "Scenario Outline",
          qualifiedName,
          tags: collectTags(
            this.feature.tags,
            ruleNode?.rule.tags,
            outline.tags,
            group.tags,
            compiled.tags,
            summary.feature.tags,
            summary.scenario.tags
          ),
          mode: summary.scenario.mode,
          pending: summary.scenario.pending,
          ...(summary.scenario.pendingReason
            ? { pendingReason: summary.scenario.pendingReason }
            : {}),
          scope: summary.scenario,
          summary,
          gherkin: compiled,
          gherkinSteps,
          steps: resolvedSteps,
          analyzeSteps: () =>
            this.analyzeStepResolution(summary, gherkinSteps, {
              scenario: compiled.name,
              outline: outline.name,
              ...(ruleNode ? { rule: ruleNode.name } : {}),
            }),
          ancestors: summary.ancestors,
          exampleGroup: group,
          exampleIndex: compiled.exampleIndex,
          ...(ruleNode ? { rule: ruleNode } : {}),
          ...(summary.scenario.timeout !== undefined ? { timeout: summary.scenario.timeout } : {}),
          ...(exampleData ? { data: exampleData } : {}),
        });

        this.getOutlineExamples(outlineNode).push(exampleExecution);
        this.registerExecution(exampleExecution);
      }
    }
  }

  private consumeSummary(
    kind: ScenarioKindKey,
    scenarioName: string,
    parentScope: ScopeNode<World> | undefined
  ): ScenarioSummary<World> {
    const key = createSummaryKey(kind, scenarioName, parentScope?.id);
    const bucket = this.summaryBuckets.get(key);

    if (!bucket || bucket.length === 0) {
      throw new Error(
        `Could not find a registered ${kind} scope for '${scenarioName}'${parentScope ? ` within '${parentScope.name}'` : ""}`
      );
    }

    const summary = bucket.shift() as ScenarioSummary<World>;
    if (bucket.length === 0) {
      this.summaryBuckets.delete(key);
    }
    return summary;
  }

  private registerExecution(execution: ScenarioExecution<World>): void {
    if (this.byId.has(execution.id)) {
      throw new Error(
        `Duplicate scenario identifier detected: '${execution.id}' for '${execution.qualifiedName}'`
      );
    }
    if (this.byQualifiedName.has(execution.qualifiedName)) {
      throw new Error(
        `Duplicate qualified scenario name detected: '${execution.qualifiedName}'`
      );
    }
    this.executions.push(execution);
    this.byId.set(execution.id, execution);
    this.byQualifiedName.set(execution.qualifiedName, execution);
  }

  private ensureAllSummariesConsumed(): void {
    const leftovers: string[] = [];
    for (const bucket of this.summaryBuckets.values()) {
      for (const summary of bucket) {
        leftovers.push(describeSummary(summary));
      }
    }

    if (leftovers.length > 0) {
      throw new Error(
        `The following scope scenarios were not matched to Gherkin nodes for feature '${this.feature.name}': ${leftovers.join(", ")}`
      );
    }
  }

  private getRuleScenarios(rule: RuleNode<World>): ScenarioNode<World>[] {
    const list = this.ruleScenarioMap.get(rule);
    if (!list) {
      throw new Error(`Rule '${rule.name}' has no associated scenario registry`);
    }
    return list;
  }

  private getRuleOutlines(rule: RuleNode<World>): ScenarioOutlineNode<World>[] {
    const list = this.ruleOutlineMap.get(rule);
    if (!list) {
      throw new Error(`Rule '${rule.name}' has no associated scenario outline registry`);
    }
    return list;
  }

  private getOutlineExamples(
    outline: ScenarioOutlineNode<World>
  ): ScenarioOutlineExample<World>[] {
    const list = this.outlineExamplesMap.get(outline);
    if (!list) {
      throw new Error(
        `Scenario outline '${outline.name}' has no associated example registry`
      );
    }
    return list;
  }

  private resolveStepDefinitions(
    summary: ScenarioSummary<World>,
    gherkinSteps: readonly SimpleStep[],
    context: StepResolutionContext
  ): StepDefinition<World>[] {
    const recorded = this.featureScope.bindings;
    if (recorded) {
      return this.executeRecordedBindings(recorded, summary, gherkinSteps, context);
    }

    if (summary.steps.length === 0) {
      if (gherkinSteps.length === 0) {
        return [];
      }

      return gherkinSteps.map((step, index) =>
        this.createMissingStepDefinition(summary, context, step, index)
      );
    }

    const ordered: StepDefinition<World>[] = [];
    const matchers = new Map<StepDefinition<World>, StepMatcher>();
    let encounteredMissing = false;

    for (const step of gherkinSteps) {
      const matched = this.findMatchingStepDefinition(
        step,
        summary.steps,
        matchers
      );

      if (!matched) {
        ordered.push(
          this.createMissingStepDefinition(
            summary,
            context,
            step,
            ordered.length
          )
        );
        encounteredMissing = true;
        continue;
      }

      ordered.push(matched);
    }

    // Note: It's normal for some step definitions to remain unused in a scenario.
    // Each scenario only uses the steps it needs, so we don't throw an error for unused steps.

    if (encounteredMissing) {
      return ordered;
    }

    return ordered;
  }

  /**
   * Runs the bindings the plan recorded for this feature, and matches nothing. Each step gets the
   * definition the plan chose, or the usual undefined step when the plan found none.
   *
   * - A step the plan has no binding for means the feature changed after the plan was made. That is
   *   AM1010, thrown while the feature is registered, like a stale manifest.
   * - A binding the scenario cannot honour is AM1018: the definition is not one this scenario's steps
   *   environment holds (the plan counts a step visible that the environment never registered, or the
   *   adapter did not import its file), its keyword is not the step's (a Given changed to a Then), or its expression does not match the text. The step fails with
   *   the code when the scenario reaches it, so one scenario fails and the rest of the file runs, as an
   *   undefined step always has. It is never matched again: a second match would pick a definition the
   *   plan, and so the other workers and the Messages stream, did not.
   */
  private executeRecordedBindings(
    recorded: RecordedBindings,
    summary: ScenarioSummary<World>,
    gherkinSteps: readonly SimpleStep[],
    context: StepResolutionContext
  ): StepDefinition<World>[] {
    const uri = this.feature.uri ?? this.feature.name;
    // Shown to people, so with forward slashes on every platform.
    const source = recorded.source?.replace(/\\/gu, "/");
    const where = (step: SimpleStep): string =>
      `"${(step.keyword ?? "").trim()} ${step.text}" (${uri}${step.location?.line !== undefined ? `:${step.location.line}` : ""})`;
    const details = (step: SimpleStep) => ({
      ...(source !== undefined ? { manifestPath: source } : {}),
      uri,
      ...(step.location?.line !== undefined ? { line: step.location.line } : {}),
    });
    const manifest = source ? `the manifest at "${source}"` : "the manifest";
    const rerun = "Run the command through `autometa run` again to write a new manifest.";

    const byId = new Map(summary.steps.map((definition) => [definition.id, definition] as const));
    const matchers = new Map<StepDefinition<World>, StepMatcher>();
    return gherkinSteps.map((step, index) => {
      const line = step.location?.line;
      const entry = line !== undefined ? recorded.lines[line] : undefined;
      if (entry !== undefined && "unrecorded" in entry) {
        // The plan saw only a sample of this outline step's rows, and says so: match it as a worker always has.
        return (
          this.findMatchingStepDefinition(step, summary.steps, matchers) ??
          this.createMissingStepDefinition(summary, context, step, index)
        );
      }
      const id = entry === undefined ? undefined : "rows" in entry ? entry.rows[step.text] : entry.step;
      if (id === undefined && entry !== undefined && "rows" in entry && entry.skipped?.includes(step.text)) {
        // A row of an Examples block the selection excludes: the plan bound nothing for it because it does not
        // run. If it does run (the worker's selection is not the manifest's), it fails loudly rather than
        // being matched, or reported undefined.
        return this.createRecordedFailure(
          summary,
          step,
          index,
          new RecordedBindingError(
            "AM1018",
            `${manifest} records no binding for ${where(step)}, because the manifest was written for a selection that does not run this example row. The selection of this run differs from it: ${rerun.toLowerCase()}`,
            details(step)
          )
        );
      }
      if (id === undefined) {
        throw new RecordedBindingError(
          "AM1010",
          `${manifest} is stale: it records no binding for ${where(step)}, so the feature changed after it was written. ${rerun}`,
          details(step)
        );
      }
      if (id === null) {
        // The plan found no definition this feature runs: undefined, or defined where it cannot see it.
        return this.createMissingStepDefinition(summary, context, step, index, recordedOutOfScope(entry, step.text));
      }
      const definition = byId.get(id);
      if (!definition) {
        return this.createRecordedFailure(
          summary,
          step,
          index,
          new RecordedBindingError(
            "AM1018",
            `${manifest} binds ${where(step)} to the step definition ${id}, but the steps environment of scenario '${context.scenario}' does not have it: ` +
              `its file was not imported by this runner, or the environment does not register it. If the file was added or moved since the manifest was written, ${rerun.toLowerCase()}`,
            details(step)
          )
        );
      }
      if (!this.keywordAccepts(step, definition)) {
        return this.createRecordedFailure(
          summary,
          step,
          index,
          new RecordedBindingError(
            "AM1018",
            `${manifest} binds ${where(step)} to ${this.describeStepDefinition(definition)} (${id}), which is a ${definition.keyword} step, but the step is now written with ${(step.keyword ?? "").trim()}: the feature file has changed since the manifest was written. ${rerun}`,
            details(step)
          )
        );
      }
      if (!this.matchesStepExpression(definition, step, matchers)) {
        return this.createRecordedFailure(
          summary,
          step,
          index,
          new RecordedBindingError(
            "AM1018",
            `${manifest} binds ${where(step)} to ${this.describeStepDefinition(definition)} (${id}), which does not match that text: the feature file has changed since the manifest was written. ${rerun}`,
            details(step)
          )
        );
      }
      return definition;
    });
  }

  /** A step that fails with `error` when the scenario reaches it; the scenario runs up to there. */
  private createRecordedFailure(
    summary: ScenarioSummary<World>,
    step: SimpleStep,
    index: number,
    error: RecordedBindingError
  ): StepDefinition<World> {
    return {
      id: `${summary.id}:unbound-step:${index}`,
      keyword: this.resolveStepKeyword(step),
      expression: step.text,
      handler: () => {
        throw error;
      },
      options: this.createFallbackStepOptions(summary.scenario.mode),
    } satisfies StepDefinition<World>;
  }

  /**
   * Resolves every step against all visible definitions (without early exit) and reports
   * undefined and ambiguous steps. No handlers are invoked.
   */
  private analyzeStepResolution(
    summary: ScenarioSummary<World>,
    gherkinSteps: readonly SimpleStep[],
    context: StepResolutionContext
  ): StepResolutionIssue[] {
    const issues: StepResolutionIssue[] = [];
    const matchers = new Map<StepDefinition<World>, StepMatcher>();

    gherkinSteps.forEach((step, index) => {
      const keyword = (step.keyword ?? "").trim();
      const location = {
        ...(step.location?.line !== undefined ? { line: step.location.line } : {}),
        ...(step.location?.column !== undefined ? { column: step.location.column } : {}),
      };
      const base = {
        index,
        ...(keyword.length > 0 ? { keyword } : {}),
        text: step.text,
        ...location,
      };

      const matches = this.findStepDefinitionCandidates(step, summary.steps).filter(
        (definition) => this.matchesStepExpression(definition, step, matchers)
      );

      if (matches.length === 1) {
        return;
      }

      if (matches.length === 0) {
        issues.push({
          ...base,
          kind: "undefined",
          message: `${UNDEFINED_STEP_CODE}: ${this.buildMissingStepDefinitionMessage(context, step, summary.steps)}`,
          suggestions: this.resolveClosestStepDefinitionSuggestions(step, summary.steps),
          candidates: [],
        });
        return;
      }

      const candidates = matches.map((definition) => {
        const source = definition.source;
        const where = source?.file
          ? ` (${source.file}${source.line !== undefined ? `:${source.line}` : ""})`
          : "";
        return `${this.describeStepDefinition(definition)}${where}`;
      });
      issues.push({
        ...base,
        kind: "ambiguous",
        message: [
          "Ambiguous step, multiple definitions matched:",
          "",
          `'${keyword.length > 0 ? `${keyword} ` : ""}${step.text}'`,
          "",
          this.buildMissingStepContextLine(context),
          "",
          ...candidates.map((candidate) => `  - ${candidate}`),
        ].join("\n"),
        suggestions: { sameType: [], differentType: [] },
        candidates,
      });
    });

    return issues;
  }

  private findStepDefinitionCandidates(
    step: SimpleStep,
    definitions: readonly StepDefinition<World>[]
  ): StepDefinition<World>[] {
    return definitions.filter((definition) => this.keywordAccepts(step, definition));
  }

  /**
   * Whether a definition's keyword fits a step's: `And`, `But` and `*` take any definition, any other
   * keyword takes only a definition of its own. One rule, used by matching and by a recorded binding.
   */
  private keywordAccepts(step: SimpleStep, definition: StepDefinition<World>): boolean {
    const keyword = resolveGherkinStepKeyword(step);
    return keyword === undefined || definition.keyword === keyword;
  }

  private findMatchingStepDefinition(
    step: SimpleStep,
    definitions: readonly StepDefinition<World>[],
    matchers: Map<StepDefinition<World>, StepMatcher>
  ): StepDefinition<World> | undefined {
    const candidates = this.findStepDefinitionCandidates(step, definitions);

    for (const definition of candidates) {
      if (this.matchesStepExpression(definition, step, matchers)) {
        return definition;
      }
    }

    return undefined;
  }

  private matchesStepExpression(
    definition: StepDefinition<World>,
    step: SimpleStep,
    matchers: Map<StepDefinition<World>, StepMatcher>
  ): boolean {
    let matcher = matchers.get(definition);
    if (!matcher) {
      try {
        matcher = this.createMatcher(definition.expression);
      } catch (error) {
        throw this.atStep(error, step);
      }
      matchers.set(definition, matcher);
    }
    return matcher(step.text);
  }

  /** A pattern clash, with the step that was being matched; any other error as it is. */
  private atStep(error: unknown, step: SimpleStep): unknown {
    if (!isParameterPatternError(error)) {
      return error;
    }
    const uri = this.feature.uri ?? "";
    const line = step.location?.line !== undefined ? `:${step.location.line}` : "";
    return new ParameterPatternError(
      `${error.detail} (matching the step "${(step.keyword ?? "").trim()} ${step.text}" of feature "${this.feature.name}"` +
        `${uri ? `, ${uri.replace(/\\/gu, "/")}${line}` : ""})`
    );
  }

  private createMatcher(expression: StepExpression): StepMatcher {
    if (expression instanceof RegExp) {
      if (hasStringGroups(expression)) {
        // A suite-tree step matches with its own pattern: no parameter type is consulted (D-100 1.2).
        return (text: string) => expression.exec(text) !== null;
      }
      const regex = new RegExp(expression.source, expression.flags);
      const evaluator = new RegularExpression(regex, this.parameterRegistry);
      return (text: string) => evaluator.match(text) !== null;
    }

    try {
      const cucumberExpression = new CucumberExpression(
        expression,
        this.parameterRegistry
      );
      return (text: string) => cucumberExpression.match(text) !== null;
    } catch (error) {
      // An expression that cannot be compiled reads as literal text; one whose patterns clash says why instead.
      if (isParameterPatternError(error)) {
        throw error;
      }
      const literal = expression;
      return (text: string) => text === literal;
    }
  }

  /**
   * The text of AM2101, without the code (the error adds it). A close match is named only when it is a near
   * match: the nearest definition below the threshold is a guess, and it is usually the wrong one (a step in the
   * same file that shares only a keyword), so it is left out and the message says no more than what is true.
   */
  private buildMissingStepDefinitionMessage(
    context: StepResolutionContext,
    step: SimpleStep,
    definitions: readonly StepDefinition<World>[]
  ): string {
    const keyword = (step.keyword ?? "").trim();
    const display = keyword.length > 0 ? `${keyword} ${step.text}` : step.text;
    const lines: string[] = [
      "No step definition matched:",
      "",
      `'${display}'`,
      "",
      this.buildMissingStepContextLine(context),
    ];

    const suggestions = this.resolveClosestStepDefinitionSuggestions(step, definitions);
    const sameType = suggestions.weakMatch ? [] : suggestions.sameType;
    if (sameType.length === 0 && suggestions.differentType.length === 0) {
      return lines.join("\n");
    }

    lines.push("", "Some close matches were found:");

    if (sameType.length > 0) {
      lines.push("  Close matches with the same step type:");
      for (const suggestion of sameType) {
        lines.push(`  - ${suggestion}`);
      }
    }

    if (suggestions.differentType.length > 0) {
      lines.push("  Close matches with different step type:");
      for (const suggestion of suggestions.differentType) {
        lines.push(`  - ${suggestion}`);
      }
    }

    return lines.join("\n");
  }

  private buildMissingStepContextLine(context: StepResolutionContext): string {
    const parts = [`in scenario '${context.scenario}'`];
    if (context.outline) {
      parts.push(`of outline '${context.outline}'`);
    }
    if (context.rule) {
      parts.push(`within rule '${context.rule}'`);
    }
    parts.push(`for feature '${this.feature.name}'.`);
    return parts.join(" ");
  }

  private buildUnusedStepDefinitionsMessage(
    context: StepResolutionContext,
    extras: readonly string[]
  ): string {
    const segments = [
      `The following step definitions were not matched to Gherkin steps in scenario '${context.scenario}'`,
    ];
    if (context.outline) {
      segments.push(`of outline '${context.outline}'`);
    }
    if (context.rule) {
      segments.push(`within rule '${context.rule}'`);
    }
    segments.push(`for feature '${this.feature.name}': ${extras.join(", ")}`);
    return segments.join(" ");
  }

  private describeStepDefinition(definition: StepDefinition<World>): string {
    return `${definition.keyword} ${formatExpression(definition.expression)}`;
  }

  /**
   * The step for one that no definition runs. It fails when the scenario reaches it, with AM2103 (AM2104) when the
   * plan found a definition the feature cannot see, naming it, and with AM2101 otherwise.
   */
  private createMissingStepDefinition(
    summary: ScenarioSummary<World>,
    context: StepResolutionContext,
    step: SimpleStep,
    index: number,
    outOfScope?: RecordedOutOfScope
  ): StepDefinition<World> {
    const error = outOfScope
      ? new DiagnosticError(outOfScope.code, outOfScope.message)
      : new DiagnosticError(
          UNDEFINED_STEP_CODE,
          this.buildMissingStepDefinitionMessage(context, step, summary.steps)
        );

    return {
      id: `${summary.id}:missing-step:${index}`,
      keyword: this.resolveStepKeyword(step),
      expression: step.text,
      handler: () => {
        throw error;
      },
      options: this.createFallbackStepOptions(summary.scenario.mode),
    } satisfies StepDefinition<World>;
  }

  private resolveStepKeyword(step: SimpleStep): StepKeyword {
    try {
      return resolveGherkinStepKeyword(step) ?? "And";
    } catch {
      return "Given";
    }
  }

  private createFallbackStepOptions(mode: ExecutionMode): NormalizedStepOptions {
    return {
      tags: [],
      mode,
    } satisfies NormalizedStepOptions;
  }

  private resolveClosestStepDefinitionSuggestions(
    step: SimpleStep,
    definitions: readonly StepDefinition<World>[]
  ): StepResolutionIssue["suggestions"] {
    if (definitions.length === 0) {
      return { sameType: [], differentType: [] };
    }

    const desiredKeyword = this.tryNormalizeKeyword(step);

    const candidates = definitions
      .map((definition) => ({
        definition,
        description: this.describeStepDefinition(definition),
        ...scoreStepAgainstExpression(step.text, definition.expression),
      }))
      .sort(
        (a, b) =>
          b.similarity - a.similarity ||
          b.specificity - a.specificity ||
          a.distance - b.distance ||
          a.description.localeCompare(b.description)
      );

    const sameType: string[] = [];
    const differentType: string[] = [];
    let bestSameType: string | undefined;

    for (const candidate of candidates) {
      const isSameType =
        !desiredKeyword || candidate.definition.keyword === desiredKeyword;

      if (isSameType) {
        bestSameType ??= candidate.description;
        if (
          candidate.similarity >=
            TestPlanBuilder.SUGGESTION_MIN_SIMILARITY_SAME_TYPE &&
          sameType.length < TestPlanBuilder.SUGGESTION_LIMIT_PER_GROUP
        ) {
          sameType.push(candidate.description);
        }
        continue;
      }

      if (
        candidate.similarity >=
          TestPlanBuilder.SUGGESTION_MIN_SIMILARITY_DIFFERENT_TYPE &&
        differentType.length < TestPlanBuilder.SUGGESTION_LIMIT_PER_GROUP
      ) {
        differentType.push(candidate.description);
      }
    }

    // Never leave the user empty-handed: surface the best same-keyword candidate
    // even when it is below the similarity threshold, and say so.
    if (sameType.length === 0 && bestSameType !== undefined) {
      return { sameType: [bestSameType], differentType, weakMatch: true };
    }

    return { sameType, differentType };
  }

  private tryNormalizeKeyword(step: SimpleStep): StepKeyword | undefined {
    if (!step.keyword && !step.keywordType) {
      return undefined;
    }

    try {
      return resolveGherkinStepKeyword(step);
    } catch {
      return undefined;
    }
  }
}

class TestPlanImpl<World> implements TestPlan<World> {
  constructor(
    readonly feature: FeatureNode<World>,
    private readonly executions: readonly ScenarioExecution<World>[],
    private readonly byId: ReadonlyMap<string, ScenarioExecution<World>>,
    private readonly byQualifiedName: ReadonlyMap<string, ScenarioExecution<World>>
  ) {}

  listExecutables(): readonly ScenarioExecution<World>[] {
    return this.executions;
  }

  listFailed(): readonly ScenarioExecution<World>[] {
    return this.executions.filter((execution) => execution.result.status === "failed");
  }

  findById(id: string): ScenarioExecution<World> | undefined {
    return this.byId.get(id);
  }

  findByQualifiedName(name: string): ScenarioExecution<World> | undefined {
    return this.byQualifiedName.get(name);
  }
}

type StepMatcher = (text: string) => boolean;

/** The plan's finding that a recorded step's definition exists out of scope, for the step's text; none for an undefined step. */
function recordedOutOfScope(entry: RecordedStepBinding | undefined, text: string): RecordedOutOfScope | undefined {
  if (entry === undefined || "unrecorded" in entry) {
    return undefined;
  }
  return "rows" in entry ? entry.outOfScope?.[text] : entry.outOfScope;
}

interface StepResolutionContext {
  readonly scenario: string;
  readonly outline?: string;
  readonly rule?: string;
}

function resolveParameterRegistry(
  parameterRegistry: ParameterRegistryLike | undefined
): ParameterTypeRegistry {
  if (!parameterRegistry) {
    return new ParameterTypeRegistry();
  }
  if (isParameterTypeRegistry(parameterRegistry)) {
    return parameterRegistry;
  }
  const candidate = (parameterRegistry as { registry?: ParameterTypeRegistry }).registry;
  if (isParameterTypeRegistry(candidate)) {
    return candidate;
  }
  return new ParameterTypeRegistry();
}

function isParameterTypeRegistry(value: unknown): value is ParameterTypeRegistry {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (value instanceof ParameterTypeRegistry) {
    return true;
  }
  const registry = value as ParameterTypeRegistry;
  return (
    typeof registry.lookupByTypeName === "function" &&
    typeof registry.defineParameterType === "function"
  );
}

/**
 * The kind of definition a Gherkin step asks for, or `undefined` when it takes any: `And`, `But` and
 * `*`, and their translations. The parser classifies a keyword in the feature's own language
 * (`Dado` is a context, `E` a conjunction), so that classification decides when the step carries it.
 * A step built by hand, without one, is read as the English keyword it names.
 */
function resolveGherkinStepKeyword(step: SimpleStep): StepKeyword | undefined {
  switch (step.keywordType) {
    case "context":
      return "Given";
    case "action":
      return "When";
    case "outcome":
      return "Then";
    case "conjunction":
    case "unknown":
      return undefined;
    default: {
      const raw = normalizeKeyword(step.keyword ?? "");
      return isFlexibleKeyword(raw) ? undefined : normalizeGherkinStepKeyword(raw);
    }
  }
}

function normalizeGherkinStepKeyword(keyword: string): StepKeyword {
  const trimmed = normalizeKeyword(keyword).replace(/:$/, "");
  const mapped = STEP_KEYWORD_MAP[trimmed.toLowerCase()];
  if (!mapped) {
    throw new Error(`Unsupported Gherkin step keyword '${keyword}'`);
  }
  return mapped;
}

function isFlexibleKeyword(keyword: string): boolean {
  const normalized = normalizeKeyword(keyword).replace(/:$/, "").toLowerCase();
  return FLEXIBLE_KEYWORDS.has(normalized);
}

function formatExpression(expression: StepExpression): string {
  return typeof expression === "string" ? expression : expression.toString();
}

const STEP_KEYWORD_MAP: Record<string, StepKeyword> = {
  given: "Given",
  when: "When",
  then: "Then",
  and: "And",
  but: "But",
};

const FLEXIBLE_KEYWORDS = new Set<string>(["and", "but", "*"]);
