/**
 * Pickle generation for test execution context
 */

import { 
  SimpleFeature, 
  SimpleScenario, 
  SimpleScenarioOutline, 
  SimpleRule,
  SimpleStep,
  SimplePickle,
  SimplePickleStep,
  SimplePickleFeatureRef,
  SimplePickleScenarioRef,
  SimplePickleRuleRef,
  SimpleCompiledScenario,
  SimpleStepType
} from './types';
import { keywordTypeOf, resolveStepTypes } from './step-type';
import { generateId } from './utils';

/**
 * Generates pickle-like structures for test execution with full context
 */
export class PickleGenerator {
  constructor(private feature: SimpleFeature) {}

  /**
   * Generate all pickles from the feature
   */
  generatePickles(): SimplePickle[] {
    const pickles: SimplePickle[] = [];

    // Generate feature reference
    const featureRef = this.createFeatureRef();

    // Generate pickles from all elements in order
    for (const element of this.feature.elements || []) {
      if ('exampleGroups' in element) {
        // Scenario outline
        const expandedPickles = this.generatePicklesFromOutline(element, featureRef);
        pickles.push(...expandedPickles);
      } else if ('steps' in element) {
        // Scenario
        const pickle = this.generatePickleFromScenario(element, featureRef);
        pickles.push(pickle);
      } else {
        // Rule
        const rulePickles = this.generatePicklesFromRule(element, featureRef);
        pickles.push(...rulePickles);
      }
    }

    return pickles;
  }

  /**
   * Generate pickle by scenario ID
   */
  generatePickleById(scenarioId: string): SimplePickle | null {
    const featureRef = this.createFeatureRef();

    // Check feature-level elements
    for (const element of this.feature.elements || []) {
      if ('steps' in element && element.id === scenarioId) {
        // Found scenario
        return this.generatePickleFromScenario(element, featureRef);
      } else if ('exampleGroups' in element) {
        // Check compiled scenarios in outline
        const compiledScenario = element.compiledScenarios?.find((cs: SimpleCompiledScenario) => cs.id === scenarioId);
        if (compiledScenario) {
          return this.generatePickleFromCompiledScenario(compiledScenario, element, featureRef);
        }
      } else if ('elements' in element) {
        // It's a rule, check its elements
        for (const ruleElement of element.elements || []) {
          if ('steps' in ruleElement && ruleElement.id === scenarioId) {
            // Found scenario in rule
            return this.generatePickleFromScenario(ruleElement, featureRef, element);
          } else if ('exampleGroups' in ruleElement) {
            // Check compiled scenarios in rule outline
            const compiledScenario = ruleElement.compiledScenarios?.find((cs: SimpleCompiledScenario) => cs.id === scenarioId);
            if (compiledScenario) {
              return this.generatePickleFromCompiledScenario(compiledScenario, ruleElement, featureRef, element);
            }
          }
        }
      }
    }

    return null;
  }

  private createFeatureRef(): SimplePickleFeatureRef {
    return {
      id: this.feature.id,
      ...(this.feature.keyword ? { keyword: this.feature.keyword } : {}),
      name: this.feature.name,
      ...(this.feature.uri ? { uri: this.feature.uri } : {}),
      location: this.feature.location || { line: 1, column: 1 },
      tags: this.feature.tags,
      comments: this.feature.comments?.map(c => c.text)
    };
  }

  private createRuleRef(rule: SimpleRule): SimplePickleRuleRef {
    return {
      id: rule.id,
      ...(rule.keyword ? { keyword: rule.keyword } : {}),
      name: rule.name,
      location: rule.location || { line: 1, column: 1 },
      tags: rule.tags
      // Rules don't have comments in current structure
    };
  }

  private createScenarioRef(scenario: SimpleScenario | SimpleScenarioOutline, type: 'scenario' | 'scenario_outline' | 'background' = 'scenario'): SimplePickleScenarioRef {
    return {
      id: scenario.id,
      ...(scenario.keyword ? { keyword: scenario.keyword } : {}),
      name: scenario.name,
      location: scenario.location || { line: 1, column: 1 },
      tags: scenario.tags,
      type
      // Scenarios don't have comments in current structure
    };
  }

  private generatePickleFromScenario(
    scenario: SimpleScenario, 
    featureRef: SimplePickleFeatureRef, 
    rule?: SimpleRule
  ): SimplePickle {
    const ruleRef = rule && this.createRuleRef(rule);
    const allSteps = this.combineBackgroundAndScenarioSteps(scenario.steps, rule);
    const allTags = this.combineAllTags(featureRef.tags, ruleRef?.tags, scenario.tags);
    const scenarioRef = this.createScenarioRef(scenario);

    const pickle: SimplePickle = {
      id: generateId({ name: `pickle-${scenario.name}` }),
      name: scenario.name,
      language: this.feature.language,
      steps: this.convertToPickleSteps(allSteps, featureRef, scenarioRef, ruleRef, allTags),
      tags: allTags,
      feature: featureRef,
      scenario: scenarioRef
    };

    if (this.feature.uri) {
      pickle.uri = this.feature.uri;
    }

    if (ruleRef) {
      pickle.rule = ruleRef;
    }

    return pickle;
  }

  private generatePicklesFromOutline(
    outline: SimpleScenarioOutline, 
    featureRef: SimplePickleFeatureRef, 
    rule?: SimpleRule
  ): SimplePickle[] {
    if (!outline.compiledScenarios || outline.compiledScenarios.length === 0) {
      return [];
    }

    return outline.compiledScenarios.map(compiled => 
      this.generatePickleFromCompiledScenario(compiled, outline, featureRef, rule)
    );
  }

  private generatePickleFromCompiledScenario(
    compiled: SimpleCompiledScenario, 
    outline: SimpleScenarioOutline, 
    featureRef: SimplePickleFeatureRef, 
    rule?: SimpleRule
  ): SimplePickle {
    const ruleRef = rule && this.createRuleRef(rule);
    const allSteps = this.combineBackgroundAndScenarioSteps(compiled.steps || [], rule);
    // A row inherits the feature, rule, outline and Examples tags; `compiled.tags` carries the Examples ones.
    const allTags = this.combineAllTags(featureRef.tags, ruleRef?.tags, outline.tags, compiled.tags);
    const scenarioRef = this.createScenarioRef(outline, 'scenario_outline');

    const pickle: SimplePickle = {
      id: compiled.id,
      name: compiled.name,
      language: this.feature.language,
      steps: this.convertToPickleSteps(allSteps, featureRef, scenarioRef, ruleRef, allTags),
      tags: allTags,
      feature: featureRef,
      scenario: scenarioRef
    };

    if (this.feature.uri) {
      pickle.uri = this.feature.uri;
    }

    if (ruleRef) {
      pickle.rule = ruleRef;
    }

    return pickle;
  }

  private generatePicklesFromRule(rule: SimpleRule, featureRef: SimplePickleFeatureRef): SimplePickle[] {
    const pickles: SimplePickle[] = [];
    // Process rule elements
    for (const element of rule.elements || []) {
      // An outline also has `steps`, so test for it first: it expands to one pickle per
      // Examples row, exactly as an outline directly under the feature does.
      if ('exampleGroups' in element) {
        const expandedPickles = this.generatePicklesFromOutline(element, featureRef, rule);
        pickles.push(...expandedPickles);
      } else if ('steps' in element) {
        const pickle = this.generatePickleFromScenario(element, featureRef, rule);
        pickles.push(pickle);
      }
    }

    return pickles;
  }

  /** Everything a scenario runs, in order: the Feature's Background, its Rule's Background, then its own steps. */
  private combineBackgroundAndScenarioSteps(scenarioSteps: SimpleStep[], rule: SimpleRule | undefined): SimpleStep[] {
    // A scenario with no steps of its own checks nothing, so it gets no Background either (as in Gherkin's own compiler).
    if (scenarioSteps.length === 0) {
      return [];
    }
    const backgroundSteps = this.feature.background?.steps || [];
    return [...backgroundSteps, ...(rule?.background?.steps || []), ...scenarioSteps];
  }

  private combineAllTags(
    featureTags: string[],
    ruleTags?: string[],
    scenarioTags?: string[],
    examplesTags?: string[]
  ): string[] {
    const allTags = [...featureTags];
    if (ruleTags) allTags.push(...ruleTags);
    if (scenarioTags) allTags.push(...scenarioTags);
    if (examplesTags) allTags.push(...examplesTags);
    return Array.from(new Set(allTags)); // Remove duplicates
  }

  /** The types are read over the whole list, since a conjunction takes its type from the step before it. */
  private convertToPickleSteps(
    steps: SimpleStep[],
    featureRef: SimplePickleFeatureRef,
    scenarioRef: SimplePickleScenarioRef,
    ruleRef: SimplePickleRuleRef | undefined,
    allTags: string[]
  ): SimplePickleStep[] {
    const types = resolveStepTypes(steps);
    return steps.map((step, index) =>
      this.convertToPickleStep(step, types[index] ?? 'unknown', featureRef, scenarioRef, ruleRef, allTags)
    );
  }

  private convertToPickleStep(
    step: SimpleStep,
    type: SimpleStepType,
    featureRef: SimplePickleFeatureRef,
    scenarioRef: SimplePickleScenarioRef,
    ruleRef: SimplePickleRuleRef | undefined,
    allTags: string[]
  ): SimplePickleStep {
    const pickleStep: SimplePickleStep = {
      id: step.id,
      text: step.text,
      keyword: step.keyword,
      keywordType: step.keywordType ?? keywordTypeOf(step.keyword),
      type,
      location: step.location || { line: 1, column: 1 },
      astNodeIds: [step.id],
      scenario: scenarioRef,
      feature: featureRef,
      tags: allTags,
      language: this.feature.language
    };

    // Add optional properties only if they exist
    if (step.dataTable) {
      pickleStep.dataTable = step.dataTable;
    }
    
    if (step.docString?.content) {
      pickleStep.docString = step.docString.content;
      if (step.docString.mediaType) {
        pickleStep.docStringMediaType = step.docString.mediaType;
      }
    }
    
    if (ruleRef) {
      pickleStep.rule = ruleRef;
    }
    
    if (this.feature.uri) {
      pickleStep.uri = this.feature.uri;
    }

    return pickleStep;
  }
}

/**
 * Convenience function to generate pickles from a feature
 */
export function generatePickles(feature: SimpleFeature): SimplePickle[] {
  const generator = new PickleGenerator(feature);
  return generator.generatePickles();
}

/**
 * Convenience function to generate a specific pickle by scenario ID
 */
export function generatePickleById(feature: SimpleFeature, scenarioId: string): SimplePickle | null {
  const generator = new PickleGenerator(feature);
  return generator.generatePickleById(scenarioId);
}
