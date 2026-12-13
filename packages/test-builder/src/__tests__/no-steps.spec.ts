import { describe, expect, it } from "vitest";

import { parseGherkin } from "../../../gherkin/src";
import { createExecutionAdapter, createScopes } from "../../../scopes/src";
import { buildTestPlan } from "../build-test-plan";

/**
 * A scenario with no steps of its own gets none of the Backgrounds' steps either (D-117): it checks nothing,
 * and the executor skips it. Gherkin's pickle compiler does the same.
 */

const SOURCE = `
Feature: Drafts
  Background:
    Given a feature step

  Scenario: drafted

  Scenario: written
    Given a step

  Scenario Outline: drafted rows
    Examples:
      | n |
      | 1 |

  Scenario Outline: written rows
    Given a step
    Examples:
      | n |
      | 1 |

  Rule: parked
    Background:
      Given a rule step

    Scenario: drafted in a rule
    Scenario: written in a rule
      Given a step
`;

const plan = () => {
  const scopes = createScopes<unknown>();
  scopes.feature("Drafts", () => {
    scopes.scenario("drafted", () => undefined);
    scopes.scenario("written", () => {
      scopes.given(/^a step$/, () => undefined);
      scopes.given(/^a feature step$/, () => undefined);
    });
    scopes.scenarioOutline("drafted rows", () => undefined);
    scopes.scenarioOutline("written rows", () => {
      scopes.given(/^a step$/, () => undefined);
      scopes.given(/^a feature step$/, () => undefined);
    });
    scopes.rule("parked", () => {
      scopes.scenario("drafted in a rule", () => undefined);
      scopes.scenario("written in a rule", () => {
        scopes.given(/^a step$/, () => undefined);
        scopes.given(/^a feature step$/, () => undefined);
        scopes.given(/^a rule step$/, () => undefined);
      });
    });
  });
  const adapter = createExecutionAdapter(scopes.plan());
  return buildTestPlan({ feature: parseGherkin(SOURCE), adapter });
};

const stepsOf = (name: string): string[] | undefined =>
  plan()
    .listExecutables()
    .find((execution) => execution.name === name)
    ?.gherkinSteps.map((step) => step.text);

describe("a scenario with no steps of its own", () => {
  it("is given neither the feature's Background nor the rule's", () => {
    expect(stepsOf("drafted")).toEqual([]);
    expect(stepsOf("drafted in a rule")).toEqual([]);
  });

  it("is given no steps for an outline example either", () => {
    expect(stepsOf("drafted rows")).toEqual([]);
  });

  it("still gets the Background in front of its own steps when it has some", () => {
    expect(stepsOf("written")).toEqual(["a feature step", "a step"]);
    expect(stepsOf("written rows")).toEqual(["a feature step", "a step"]);
    expect(stepsOf("written in a rule")).toEqual(["a feature step", "a rule step", "a step"]);
  });
});
