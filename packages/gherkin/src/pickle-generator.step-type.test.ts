import { AstBuilder, GherkinClassicTokenMatcher, Parser, compile } from '@cucumber/gherkin';
import { IdGenerator } from '@cucumber/messages';
import { describe, expect, it } from 'vitest';
import { parseGherkin } from './parsers';
import { generatePickles } from './pickle-generator';
import { resolveStepTypes } from './step-type';

const FEATURE = `Feature: Types
  Background:
    Given a background step

  Scenario: every word
    And a conjunction after the background
    When an action
    And a conjunction after an action
    Then an outcome
    But a conjunction after an outcome
    * a bullet
    And a conjunction after a bullet

  Scenario Outline: a row
    Given a <thing>
    And another <thing>
    Examples:
      | thing |
      | cup   |
`;

const PORTUGUESE = `# language: pt
Funcionalidade: Tipos
  Cenário: em português
    Dado um passo
    E outro
    Quando algo
    Mas não isto
    Então um resultado
    E outro resultado
`;

/** What Cucumber's own pickle compiler says each step of the feature is. */
const cucumberTypes = (text: string): string[][] => {
  const newId = IdGenerator.incrementing();
  const document = new Parser(new AstBuilder(newId), new GherkinClassicTokenMatcher()).parse(text);
  return compile(document, 'types.feature', newId).map((pickle) => pickle.steps.map((step) => String(step.type).toLowerCase()));
};

describe('pickle step types', () => {
  it("gives a conjunction the type of the step before it, and * none, as Cucumber's compiler does", () => {
    const types = generatePickles(parseGherkin(FEATURE)).map((pickle) => pickle.steps.map((step) => step.type));
    expect(types).toEqual([
      ['context', 'context', 'action', 'action', 'outcome', 'outcome', 'unknown', 'unknown'],
      ['context', 'context', 'context'],
    ]);
    expect(types).toEqual(cucumberTypes(FEATURE));
  });

  it("reads the classification of the feature's own language", () => {
    const types = generatePickles(parseGherkin(PORTUGUESE)).map((pickle) => pickle.steps.map((step) => step.type));
    expect(types).toEqual([['context', 'context', 'action', 'action', 'outcome', 'outcome']]);
    expect(types).toEqual(cucumberTypes(PORTUGUESE));
  });

  it('reads the English word of a step built by hand, which carries no classification', () => {
    const steps = ['Given ', 'And ', 'Then ', 'But ', '* ', 'And '].map((keyword) => ({ keyword }));
    expect(resolveStepTypes(steps)).toEqual(['context', 'context', 'outcome', 'outcome', 'unknown', 'unknown']);
  });
});
