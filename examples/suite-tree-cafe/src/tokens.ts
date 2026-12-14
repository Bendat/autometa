import { named } from "@autometa/autometa";
import type { root } from "./suite";

/**
 * What the cafe's classes depend on by name: the root's fixtures and the members of a factory's world, typed from the root. The
 * node is imported as a type only, so this file can be imported by the classes the nodes provide without an import cycle.
 * A class lists them in `static deps`, in the order of its constructor's parameters.
 */
// #region tokens
export const http = named<typeof root>()("http");
export const env = named<typeof root>()("env");
export const stub = named<typeof root>()("stub");
export const scenario = named<typeof root>()("scenario");
// #endregion tokens
