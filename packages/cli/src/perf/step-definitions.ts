/**
 * What a load reads of the run's step definitions (PF14, PF18): each definition's expression, by which steps are pooled
 * across scenarios and thresholds name a step, and whether it says `{ perf: "setup" }`.
 */
import type { CataloguePlan } from "../runtime/standalone-features";
import type { StepDefinitionInfo } from "./measurements";

/** A step definition as the plan holds it: the project's run step, with the options its registration was given. */
interface PlannedStep {
  readonly expression: string | RegExp;
  readonly options?: { readonly perf?: unknown };
}

/** The expression's text: a Cucumber expression as written, a RegExp as its source between slashes. */
const expressionText = (expression: string | RegExp): string =>
  typeof expression === "string" ? expression : `/${expression.source}/`;

/** The expressions of every step definition the plans hold, each once: what a threshold on a step may name. */
export function stepExpressionsOf(plans: readonly CataloguePlan[]): string[] {
  const expressions = new Set<string>();
  for (const plan of plans) {
    for (const step of plan.stepsById.values()) expressions.add(expressionText((step as PlannedStep).expression));
  }
  return [...expressions];
}

/** Looks a step event's `definitionId` up in the plans the features were registered with. */
export function stepDefinitionsOf(plans: readonly CataloguePlan[]): (definitionId: string) => StepDefinitionInfo | undefined {
  const byId = new Map<string, StepDefinitionInfo>();
  for (const plan of plans) {
    for (const [id, step] of plan.stepsById) {
      const planned = step as PlannedStep;
      byId.set(id, { expression: expressionText(planned.expression), setUp: planned.options?.perf === "setup" });
    }
  }
  return (definitionId) => byId.get(definitionId);
}
