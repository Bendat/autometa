/**
 * What the scenario has done so far, in order. A tree project keeps no world of its own, so a scenario's shared
 * state lives in a module like this one; the first Before hook empties it.
 */
const entries: string[] = [];

export const journal = {
  record: (entry: string): void => {
    entries.push(entry);
  },
  clear: (): void => {
    entries.length = 0;
  },
  entries: (): readonly string[] => [...entries],
};

/**
 * What the rule hooks did, in order. A rule hook has no scenario to keep state in, so the hooks of the rules example
 * write here; the feature's `BeforeFeature` hook empties it.
 */
const ruleEntries: string[] = [];

export const ruleJournal = {
  record: (entry: string): void => {
    ruleEntries.push(entry);
  },
  clear: (): void => {
    ruleEntries.length = 0;
  },
  entries: (): readonly string[] => [...ruleEntries],
};
