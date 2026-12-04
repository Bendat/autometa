import { describe, it, expect } from 'vitest';
import { parseGherkin } from './parsers';
import { simpleToAst, simpleToGherkin } from './converters';
import { generatePickles } from './pickle-generator';
import type { SimpleScenario, SimpleScenarioOutline } from './types';

describe('A step with both a data table and a doc string (Gherkin 42)', () => {
  const docStringThenTable = `
Feature: Both arguments
  Scenario: Doc string, then table
    Given an order with a note
      """json
      { "note": "no sugar" }
      """
      | drink      | size |
      | Flat White | M    |
      | Latte      | L    |
`;

  const tableThenDocString = `
Feature: Both arguments
  Scenario: Table, then doc string
    Given an order with a note
      | drink      | size |
      | Flat White | M    |
      | Latte      | L    |
      """json
      { "note": "no sugar" }
      """
`;

  const expectedTable = [
    ['drink', 'size'],
    ['Flat White', 'M'],
    ['Latte', 'L'],
  ];

  it.each([
    ['doc string first', docStringThenTable],
    ['table first', tableThenDocString],
  ])('parses with the %s and keeps both on the step', (_label, source) => {
    const feature = parseGherkin(source);
    const scenario = feature.elements[0] as SimpleScenario;
    const step = scenario.steps[0];

    expect(step?.dataTable).toEqual(expectedTable);
    expect(step?.docString).toEqual({
      content: '{ "note": "no sugar" }',
      mediaType: 'json',
    });
  });

  it('copies both arguments onto the pickle step', () => {
    const [pickle] = generatePickles(parseGherkin(docStringThenTable));
    const step = pickle?.steps[0];

    expect(step?.dataTable).toEqual(expectedTable);
    expect(step?.docString).toBe('{ "note": "no sugar" }');
    expect(step?.docStringMediaType).toBe('json');
  });

  it('keeps both arguments on every compiled row of a scenario outline', () => {
    const feature = parseGherkin(`
Feature: Both arguments
  Scenario Outline: Outline with both
    Given a <drink> order
      """
      note for <drink>
      """
      | drink   | size   |
      | <drink> | <size> |

    Examples:
      | drink      | size |
      | Flat White | M    |
      | Latte      | L    |
`);
    const outline = feature.elements[0] as SimpleScenarioOutline;
    const [first, second] = outline.compiledScenarios;

    expect(first?.steps[0]?.docString?.content).toBe('note for Flat White');
    expect(first?.steps[0]?.dataTable).toEqual([
      ['drink', 'size'],
      ['Flat White', 'M'],
    ]);
    expect(second?.steps[0]?.docString?.content).toBe('note for Latte');
    expect(second?.steps[0]?.dataTable).toEqual([
      ['drink', 'size'],
      ['Latte', 'L'],
    ]);
  });

  it('converts both arguments to a Cucumber AST step', () => {
    const document = simpleToAst(parseGherkin(docStringThenTable));
    const step = document.feature?.children[0]?.scenario?.steps[0];

    expect(step?.docString?.content).toBe('{ "note": "no sugar" }');
    expect(step?.docString?.mediaType).toBe('json');
    expect(step?.dataTable?.rows.map((row) => row.cells.map((cell) => cell.value))).toEqual(
      expectedTable
    );
  });

  it('writes both arguments back out and reads the same step again', () => {
    const original = parseGherkin(docStringThenTable);
    const text = simpleToGherkin(original);

    // The writer always puts the doc string first.
    expect(text.indexOf('"""json')).toBeLessThan(text.indexOf('| drink'));

    const step = (parseGherkin(text).elements[0] as SimpleScenario).steps[0];
    expect(step?.docString).toEqual({ content: '{ "note": "no sugar" }', mediaType: 'json' });
    expect(step?.dataTable).toEqual(expectedTable);
  });
});

describe('Comments inside descriptions (Gherkin 31)', () => {
  const source = `
Feature: Commented descriptions
  The first feature line.
  # A comment between feature description lines.
  The second feature line.

  Background: Setup
    First background line.
    # A comment in the background description.
    Second background line.
    Given a background step

  Scenario: Commented scenario
    First scenario line.
    # A comment in the scenario description.
    Second scenario line.
    Given a step

  Scenario Outline: Commented outline
    First outline line.
    # A comment in the outline description.
    Second outline line.
    Given a <value> step

    Examples: Commented examples
      First examples line.
      # A comment in the examples description.
      Second examples line.
      | value |
      | one   |

  Rule: Commented rule
    First rule line.
    # A comment in the rule description.
    Second rule line.

    Scenario: Scenario in the rule
      Given a rule step
`;

  it('parses and leaves the comment out of every description', () => {
    const feature = parseGherkin(source);
    const compact = (text: string | undefined) => text?.split('\n').map((line) => line.trim());

    expect(compact(feature.description)).toEqual([
      'The first feature line.',
      'The second feature line.',
    ]);
    expect(compact(feature.background?.description)).toEqual([
      'First background line.',
      'Second background line.',
    ]);

    const scenario = feature.elements[0] as SimpleScenario;
    expect(compact(scenario.description)).toEqual([
      'First scenario line.',
      'Second scenario line.',
    ]);

    const outline = feature.elements[1] as SimpleScenarioOutline;
    expect(compact(outline.description)).toEqual(['First outline line.', 'Second outline line.']);
    expect(compact(outline.exampleGroups[0]?.description)).toEqual([
      'First examples line.',
      'Second examples line.',
    ]);

    const rule = feature.elements[2];
    expect(rule && 'elements' in rule ? compact(rule.description) : undefined).toEqual([
      'First rule line.',
      'Second rule line.',
    ]);
  });

  it('still reports the comments with their line numbers', () => {
    const feature = parseGherkin(source);
    const texts = (feature.comments ?? []).map((comment) => comment.text.trim());

    expect(texts).toEqual([
      '# A comment between feature description lines.',
      '# A comment in the background description.',
      '# A comment in the scenario description.',
      '# A comment in the outline description.',
      '# A comment in the examples description.',
      '# A comment in the rule description.',
    ]);
    expect(feature.comments?.[0]?.location.line).toBe(4);
  });
});
