import type { SimpleStep, SimpleStepKeywordType, SimpleStepType } from './types';

/**
 * The role of a keyword for a step built by hand, which carries no classification from the parser: its English or French
 * word says it. A parsed step has its `keywordType`, in the feature's own language.
 */
export function keywordTypeOf(keyword: string): SimpleStepKeywordType {
  const word = keyword.trim().toLowerCase();

  if (word.startsWith('given') || word.startsWith('soit')) {
    return 'context';
  }
  if (word.startsWith('when') || word.startsWith('quand')) {
    return 'action';
  }
  if (word.startsWith('then') || word.startsWith('alors')) {
    return 'outcome';
  }
  if (word.startsWith('and') || word.startsWith('et') || word.startsWith('but') || word.startsWith('mais')) {
    return 'conjunction';
  }

  return 'unknown';
}

/**
 * What each step is, by Cucumber's pickle rule: a conjunction (And, But, and a language's own words for them) takes the
 * type of the step before it, and `*` is `unknown`. `steps` is everything that runs, in order: the Background steps, then
 * the scenario's own.
 */
export function resolveStepTypes(steps: readonly Pick<SimpleStep, 'keyword' | 'keywordType'>[]): SimpleStepType[] {
  let previous: SimpleStepType = 'unknown';
  return steps.map((step) => {
    const keywordType = step.keywordType ?? keywordTypeOf(step.keyword);
    if (keywordType !== 'conjunction') {
      previous = keywordType;
    }
    return previous;
  });
}
