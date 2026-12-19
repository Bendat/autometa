import { named, type Provided } from "@autometa/autometa";
import type { root } from "./suite";

/**
 * What the cafe's classes depend on by name: the root's fixtures and the members of a factory's world, typed from the root. The
 * node is imported as a type only, so this file can be imported by the classes the nodes provide without an import cycle.
 */
// #region tokens
// One line a name: the token goes in a class's `static deps`, its type is what the constructor takes.
export const http = named<typeof root>()("http");
export type Http = Provided<typeof http>;
export const env = named<typeof root>()("env");
export type Env = Provided<typeof env>;
export const stub = named<typeof root>()("stub");
export type Stub = Provided<typeof stub>;
export const scenario = named<typeof root>()("scenario");
export type Scenario = Provided<typeof scenario>;
// #endregion tokens
