/**
 * A stand-in for the cafe's database. Opening one is the expensive part, so the tree opens one per worker (see
 * `suite.ts`): `opened` says how many this process has opened, and `id` which one a scenario got.
 */
let opened = 0;

export interface Database {
  readonly id: number;
  closed: boolean;
}

export const openDatabase = (): Database => {
  opened += 1;
  return { id: opened, closed: false };
};

/** What the scenarios of the tabs module saw: the database each tab used, and the tabs that were closed. */
export const sightings = {
  used: new Map<string, number>(),
  closedTabs: [] as string[],
};
