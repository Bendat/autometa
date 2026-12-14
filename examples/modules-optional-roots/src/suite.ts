import { defineSuite } from "@autometa/autometa";

/**
 * The root of the tree. Nothing is declared on it: the group's node imports it, which is what loads this file. The
 * config names no `roots`, so this import is the only way it is reached.
 */
export const root = defineSuite();
