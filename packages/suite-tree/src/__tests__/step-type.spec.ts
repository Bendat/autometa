import { beforeEach, describe, expect, it } from "vitest";

import { defineSuite, resetRegistry, type StepInfo, type StepType } from "../index";
import { runFeature } from "./run-feature";

/*
 * `world.step.type` says what a step is, whatever word it is written with: a conjunction (And, But, and a language's own
 * words for them) takes the type of the step before it, and `*` has none (Cucumber's pickle rule, D-189).
 */

/** One step per keyword, so a feature can put any of them after any word: And, But and * take a definition of any keyword. */
const recordingSuite = () => {
  const seen: string[] = [];
  const record = ({ step }: { readonly step: StepInfo }): void => {
    const type: StepType = step.type;
    seen.push(`${step.keyword} ${step.text}: ${type}`);
  };
  const root = defineSuite({});
  root.Given("given {word}", (_word: string, world) => record(world));
  root.When("when {word}", (_word: string, world) => record(world));
  root.Then("then {word}", (_word: string, world) => record(world));
  return { root, seen };
};

beforeEach(() => resetRegistry());

describe("world.step.type", () => {
  it("is the written keyword's own type, and the type before it for And and But", async () => {
    const { root, seen } = recordingSuite();
    const failures = await runFeature(
      root,
      `Feature: Types
  Scenario: every word
    Given given a
    And given b
    But given c
    When when d
    And when e
    Then then f
    But then g
`
    );
    expect(failures).toEqual([]);
    expect(seen).toEqual([
      "Given given a: context",
      "And given b: context",
      "But given c: context",
      "When when d: action",
      "And when e: action",
      "Then then f: outcome",
      "But then g: outcome",
    ]);
  });

  it("is unknown for *, for an And after it, and for an And with no step before it", async () => {
    const { root, seen } = recordingSuite();
    const failures = await runFeature(
      root,
      `Feature: Types
  Scenario: a bullet
    Given given a
    * given b
    And given c
  Scenario: a leading conjunction
    And given d
`
    );
    expect(failures).toEqual([]);
    expect(seen).toEqual(["Given given a: context", "* given b: unknown", "And given c: unknown", "And given d: unknown"]);
  });

  it("carries from the Feature Background, then the Rule Background, into the scenario", async () => {
    const { root, seen } = recordingSuite();
    const failures = await runFeature(
      root,
      `Feature: Types
  Background:
    Given given a

  Rule: after an action
    Background:
      And given b
      When when c

    Scenario: inherits the Rule Background
      And when d

    Scenario Outline: and so does a row
      And when <word>
      Examples:
        | word |
        | e    |
`
    );
    expect(failures).toEqual([]);
    expect(seen).toEqual([
      "Given given a: context",
      "And given b: context",
      "When when c: action",
      "And when d: action",
      "Given given a: context",
      "And given b: context",
      "When when c: action",
      "And when e: action",
    ]);
  });

  it("is read from the parser's classification in the feature's own language", async () => {
    const { root, seen } = recordingSuite();
    const failures = await runFeature(
      root,
      `# language: pt
Funcionalidade: Tipos
  Cenário: em português
    Dado given a
    E given b
    Quando when c
    Mas when d
    Então then e
    E then f
`
    );
    expect(failures).toEqual([]);
    expect(seen).toEqual([
      "Dado given a: context",
      "E given b: context",
      "Quando when c: action",
      "Mas when d: action",
      "Então then e: outcome",
      "E then f: outcome",
    ]);
  });

  it("is there in BeforeStep and AfterStep", async () => {
    const { root, seen } = recordingSuite();
    root.BeforeStep(({ step }) => void seen.push(`before ${step.keyword}: ${step.type}`));
    root.AfterStep(({ step }) => void seen.push(`after ${step.keyword}: ${step.type}`));
    const failures = await runFeature(
      root,
      `Feature: Types
  Scenario: hooks
    Given given a
    And given b
`
    );
    expect(failures).toEqual([]);
    expect(seen).toEqual([
      "before Given: context",
      "Given given a: context",
      "after Given: context",
      "before And: context",
      "And given b: context",
      "after And: context",
    ]);
  });
});
