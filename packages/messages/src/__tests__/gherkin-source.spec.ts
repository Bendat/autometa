import { IdGenerator } from "@cucumber/messages";
import { describe, expect, it } from "vitest";

import { loadFeature, loadedFeatureOf, matchPickle, synthesizePickle } from "../gherkin-source.js";

const SOURCE = `Feature: Ordering coffee
  Rule: One barista
    Scenario Outline: Order a drink
      Given the order
        | drink | <drink> |
      And the note
        """
        <note>
        """

      Examples:
        | drink    | note   |
        | espresso | no lid |
        | latte    | to go  |
`;

const simple = (drink: string, note: string, line: number) =>
  ({
    name: "Order a drink",
    language: "en",
    tags: ["@hot"],
    scenario: { location: { line } },
    steps: [
      { text: "the order", dataTable: [["drink", drink]] },
      { text: "the note", docString: note },
    ],
  }) as never;

describe("finding the Cucumber pickle of one of Autometa's", () => {
  const feature = loadFeature("order.feature", SOURCE, IdGenerator.incrementing());

  it("tells apart outline rows that differ only in a table or a doc string", () => {
    expect(matchPickle(feature, simple("latte", "to go", 3), new Set())?.id).toBe(feature.pickles[1]?.id);
  });

  it("falls back to the text when no arguments match, and reuses a claimed pickle when it is the only kind", () => {
    const everyPickle = new Set(feature.pickles.map((pickle) => pickle.id));

    expect(matchPickle(feature, simple("tea", "no lid", 3), everyPickle)?.id).toBe(feature.pickles[0]?.id);
  });

  it("places no scenario when there is no document to read lines from", () => {
    const pickles = feature.envelopes.filter((envelope) => envelope.pickle);

    expect(loadedFeatureOf("order.feature", pickles).scenarioLines.size).toBe(0);
  });

  it("builds a pickle of its own, with no AST ids, when the file could not be read", () => {
    const pickle = synthesizePickle(simple("latte", "to go", 3), "order.feature", IdGenerator.incrementing());

    expect(pickle.steps.map((step) => step.text)).toEqual(["the order", "the note"]);
    expect(pickle.tags).toEqual([{ name: "@hot", astNodeId: "" }]);
    expect(pickle.astNodeIds).toEqual([]);
  });
});
