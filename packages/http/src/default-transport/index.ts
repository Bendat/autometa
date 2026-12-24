/**
 * The default transport (D-213): what `HTTP.create()` sends with when it is given no `transport`. Nothing installs one
 * otherwise, and such a client uses `fetch` as before. A client given its own transport always keeps it.
 *
 * `autometa perf` installs the undici transport around a load, in each process that runs one, and restores `fetch` after
 * (D-210): a load's figures then do not depend on the generator's CPU per request as much.
 *
 * Kept in the process's shared state (`@autometa/http/default-transport`, version 1), so every copy of `@autometa/http`
 * in the process builds with the same one.
 *
 * @internal For Autometa's own runtimes: `autometa perf` installs it. A suite does not use it, and it is not a setting.
 */
import { sharedState } from "@autometa/errors";

import type { HTTPTransport } from "../transport";

/** Builds the transport for a client created without one. */
export type TransportFactory = () => HTTPTransport;

const defaultState = sharedState<TransportFactory>("@autometa/http/default-transport", 1, "@autometa/http");

/** Installs `factory` in place of any there was. Returns the function that puts the one before it back. */
export function installDefaultTransport(factory: TransportFactory): () => void {
  const previous = defaultState.read();
  defaultState.set(factory);
  return () => {
    if (previous === undefined) {
      defaultState.clear();
    } else {
      defaultState.set(previous);
    }
  };
}

/** The installed factory's transport, or `undefined` when none is installed. */
export function installedTransport(): HTTPTransport | undefined {
  return defaultState.read()?.();
}
