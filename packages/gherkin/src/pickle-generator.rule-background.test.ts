import { AstBuilder, GherkinClassicTokenMatcher, Parser, compile } from '@cucumber/gherkin';
import { IdGenerator } from '@cucumber/messages';
import { describe, expect, it } from 'vitest';
import { parseGherkin } from './parsers';
import { generatePickleById, generatePickles } from './pickle-generator';
import type { SimplePickle } from './types';

const FEATURE = `Feature: Till
  Background:
    Given a shop

  Scenario: outside any rule
    When the till opens

  Rule: card payments
    Background:
      And a card reader
      Given the reader is charged

    Scenario: paying
      And a basket
      When the customer taps
      Then a receipt is printed

    Scenario Outline: paying <amount>
      And a basket worth <amount>
      When the customer taps
      Examples:
        | amount |
        | 5      |
        | 9      |

    Scenario: nothing written yet

  Rule: cash payments
    Scenario: paying in cash
      When the customer pays cash
`;

/** The text and type of every step of every pickle. */
const shape = (pickles: readonly SimplePickle[]) =>
  pickles.map((pickle) => pickle.steps.map((step) => `${step.type}: ${step.text}`));

/** The same, as Cucumber's own pickle compiler has it. */
const cucumberShape = (text: string) => {
  const newId = IdGenerator.incrementing();
  const document = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text);
  return compile(document, 'till.feature', newId).map((pickle) =>
    pickle.steps.map((step) => `${String(step.type).toLowerCase()}: ${step.text}`)
  );
};

describe("a Rule's Background", () => {
  it("is in the pickles of the rule's scenarios, after the feature's, as Cucumber's compiler has it", () => {
    expect(shape(generatePickles(parseGherkin(FEATURE)))).toEqual(cucumberShape(FEATURE));
  });

  it('is in a pickle asked for by id, for a scenario and for an outline row', () => {
    const feature = parseGherkin(FEATURE);
    for (const pickle of generatePickles(feature).slice(1, 4)) {
      const scenarioId = pickle.id.startsWith('pickle-') ? pickle.scenario.id : pickle.id;
      expect(generatePickleById(feature, scenarioId)?.steps.map((step) => step.text)).toEqual(
        pickle.steps.map((step) => step.text)
      );
      expect(pickle.steps.map((step) => step.text).slice(0, 3)).toEqual(['a shop', 'a card reader', 'the reader is charged']);
    }
  });
});
