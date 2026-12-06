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
