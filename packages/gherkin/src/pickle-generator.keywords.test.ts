import { describe, expect, it } from 'vitest';
import { parseGherkin } from './parsers';
import { generatePickles } from './pickle-generator';

const ENGLISH = `Feature: Ordering drinks

  Rule: Weekday prices

    Scenario Outline: Pricing a <size> drink
      When a customer orders a <size> latte

      Examples:
        | size  |
        | small |

    Example: A plain scenario
      When a customer orders a latte
`;

const GERMAN = `# language: de
Funktionalität: Getränke bestellen

  Regel: Wochentagspreise

    Szenario: Ein Latte
      Wenn ein Kunde einen Latte bestellt
`;

describe('keywords on the pickle refs', () => {
  it('carries the keyword as written in an English feature', () => {
    const [outline, plain] = generatePickles(parseGherkin(ENGLISH));
    expect(outline?.feature.keyword).toBe('Feature');
    expect(outline?.rule?.keyword).toBe('Rule');
    expect(outline?.scenario.keyword).toBe('Scenario Outline');
    expect(plain?.scenario.keyword).toBe('Example');
  });

  it("carries the keyword in the feature's own language", () => {
    const [pickle] = generatePickles(parseGherkin(GERMAN));
    expect(pickle?.feature.keyword).toBe('Funktionalität');
    expect(pickle?.rule?.keyword).toBe('Regel');
    expect(pickle?.scenario.keyword).toBe('Szenario');
  });
});
