/**
 * A hook handler that stands for a hook run elsewhere, or run already, only passes on what became of it. It says so
 * here, and then runs with no hook event: the hook is written and reported once, for the one time it ran.
 */
const RELAY = Symbol.for("@autometa/executor/hook-relay");

/** Marks `handler` as a relay whenever `relaying` says so, which is asked each time, before the hook's events. */
export function relayingHook<H extends object>(handler: H, relaying: () => boolean): H {
  return Object.defineProperty(handler, RELAY, { value: relaying });
}

/** Whether this run of `handler` only relays. */
export function isRelaying(handler: unknown): boolean {
  const relaying = typeof handler === "function" ? (handler as unknown as { readonly [RELAY]?: () => boolean })[RELAY] : undefined;
  return relaying?.() === true;
}
