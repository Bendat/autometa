/**
 * A hook Autometa registers for itself, such as the one that runs a suite's cleanups. It says so here, and its events
 * carry `builtIn`, so a reader of them can tell it from the suite's own.
 */
const BUILT_IN = Symbol.for("@autometa/executor/built-in-hook");

/** Marks `handler` as a hook of Autometa's own. */
export function builtInHook<H extends object>(handler: H): H {
  return Object.defineProperty(handler, BUILT_IN, { value: true });
}

/** Whether `handler` is a hook of Autometa's own. */
export function isBuiltIn(handler: unknown): boolean {
  return typeof handler === "function" && (handler as unknown as { readonly [BUILT_IN]?: boolean })[BUILT_IN] === true;
}
