import { sharedState } from "@autometa/errors";

/**
 * Names that Autometa masks wherever it records an HTTP exchange, declared by name rather than by value
 * (`reporting.mask` in the config). Headers are matched without regard to case and query parameters by name; `fields` are
 * JSON paths (`data.card.number`, `**.password`) that `@autometa/http` reads in request and response bodies.
 */
export interface MaskNames {
  readonly headers?: readonly string[];
  readonly query?: readonly string[];
  readonly fields?: readonly string[];
}

/** The names a run has registered, each list in the order it was added and without repeats. */
export interface RegisteredMaskNames {
  readonly headers: readonly string[];
  readonly query: readonly string[];
  readonly fields: readonly string[];
}

interface MaskNameState {
  headers: string[];
  query: string[];
  fields: string[];
}

/**
 * Shared state (D-114), so every copy of `@autometa/http` reads the names one copy of this package registered. A change to
 * the shape raises its version.
 */
const namesState = sharedState<MaskNameState>("@autometa/http/mask-names", 1, "@autometa/env");

const names = (): MaskNameState => namesState.getOrCreate(() => ({ headers: [], query: [], fields: [] }));

const add = (into: string[], given: readonly string[] | undefined, normalise: (name: string) => string): void => {
  for (const entry of given ?? []) {
    if (typeof entry !== "string" || entry.trim() === "") {
      continue;
    }
    const name = normalise(entry.trim());
    if (!into.includes(name)) {
      into.push(name);
    }
  }
};

/**
 * Adds names to the process-wide list that every HTTP client masks (the config's `reporting.mask`). It only adds: a
 * client's own `mask` can reveal a name this list masks, but nothing here can be taken back by a later call. Header names are
 * lower-cased, as headers are matched without regard to case.
 */
export const registerMaskNames = (given: MaskNames): void => {
  const state = names();
  add(state.headers, given.headers, (name) => name.toLowerCase());
  add(state.query, given.query, (name) => name);
  add(state.fields, given.fields, (name) => name);
};

/** The names registered so far. */
export const registeredMaskNames = (): RegisteredMaskNames => {
  const state = namesState.read();
  return state === undefined
    ? { headers: [], query: [], fields: [] }
    : { headers: [...state.headers], query: [...state.query], fields: [...state.fields] };
};

/** Forgets every registered name. For tests, and for a host that loads another project. Not supported: it may change or go in any release. */
export const clearMaskNames = (): void => {
  namesState.clear();
};
