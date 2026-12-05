import { AstBuilder, GherkinClassicTokenMatcher, Parser, compile } from '@cucumber/gherkin';
import { IdGenerator } from '@cucumber/messages';
import { describe, expect, it } from 'vitest';
import { parseGherkin } from './parsers';
import { generatePickles } from './pickle-generator';

const SOURCE = `@shop
Feature: Ordering drinks

  Background:
    Given the till is open

  @weekday
  Rule: Weekday prices

    @sizes
    Scenario Outline: Pricing a <size> drink
      When a customer orders a <size> latte
      Then they are charged <price>

      @small
      Examples: Small drinks
        | size  | price |
        | small | 3.20  |
        | tiny  | 2.90  |

      @large
      Examples: Large drinks
        | size  | price |
        | large | 4.30  |

    Scenario: A plain scenario after the outline
      When a customer orders a latte
      Then they are charged 3.60
`;

describe('Scenario Outline inside a Rule', () => {
  const feature = parseGherkin(SOURCE);
  const pickles = generatePickles(feature);

  it('produces one pickle per Examples row, in order, then the plain scenario', () => {
    expect(pickles.map((pickle) => pickle.name)).toEqual([
      'Pricing a small drink',
      'Pricing a tiny drink',
      'Pricing a large drink',
      'A plain scenario after the outline',
    ]);
  });

  it('gives each row its own id, its interpolated steps and the background', () => {
    const [small, tiny, large] = pickles;
    expect(new Set(pickles.map((pickle) => pickle.id)).size).toBe(pickles.length);
    expect(small?.steps.map((step) => step.text)).toEqual([
      'the till is open',
      'a customer orders a small latte',
      'they are charged 3.20',
    ]);
    expect(tiny?.steps[2]?.text).toBe('they are charged 2.90');
    expect(large?.steps[1]?.text).toBe('a customer orders a large latte');
  });

  it('marks the pickles as outline rows that belong to the rule', () => {
    for (const pickle of pickles.slice(0, 3)) {
      expect(pickle.scenario.type).toBe('scenario_outline');
      expect(pickle.rule?.name).toBe('Weekday prices');
      expect(pickle.steps.every((step) => step.rule?.name === 'Weekday prices')).toBe(true);
    }
    expect(pickles[3]?.scenario.type).toBe('scenario');
  });

  it('inherits the feature, Rule, outline and Examples tags, and no other Examples tags', () => {
    const [small, tiny, large, plain] = pickles;
    expect(small?.tags).toEqual(['@shop', '@weekday', '@sizes', '@small']);
    expect(tiny?.tags).toEqual(['@shop', '@weekday', '@sizes', '@small']);
    expect(large?.tags).toEqual(['@shop', '@weekday', '@sizes', '@large']);
    expect(plain?.tags).toEqual(['@shop', '@weekday']);
  });

  it('matches the tags, names and step texts of the Cucumber pickle compiler', () => {
    const parser = new Parser(new AstBuilder(IdGenerator.uuid()), new GherkinClassicTokenMatcher());
    const document = parser.parse(SOURCE);
    const reference = compile(document, 'features/ordering.feature', IdGenerator.uuid());
    const summarize = (list: { name: string; tags: readonly string[] | readonly { name: string }[]; steps: readonly { text: string }[] }[]) =>
      list.map((pickle) => ({
        name: pickle.name,
        tags: pickle.tags.map((tag) => (typeof tag === 'string' ? tag : tag.name)),
        steps: pickle.steps.map((step) => step.text),
      }));
    expect(summarize(pickles)).toEqual(summarize([...reference]));
  });

  it('expands an outline that is the only child of a rule, and one with a single Examples row', () => {
    const only = generatePickles(
      parseGherkin(`Feature: F
  Rule: R
    Scenario Outline: Order <n>
      Given <n> drinks
      Examples:
        | n |
        | 2 |
`)
    );
    expect(only.map((pickle) => pickle.name)).toEqual(['Order 2']);
    expect(only[0]?.rule?.name).toBe('R');
  });

  it('still expands an outline directly under the feature the same way', () => {
    const top = generatePickles(
      parseGherkin(`@f
Feature: F
  @o
  Scenario Outline: Order <n>
    Given <n> drinks
    @e
    Examples:
      | n |
      | 1 |
      | 2 |
`)
    );
    expect(top.map((pickle) => pickle.name)).toEqual(['Order 1', 'Order 2']);
    expect(top[0]?.tags).toEqual(['@f', '@o', '@e']);
  });
});
