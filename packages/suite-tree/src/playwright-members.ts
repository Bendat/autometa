// Playwright's fixtures on a scenario's world (D-191, D-192): `page`, `context`, `request` and `browserName`, under
// those names. The host gives each test its own, and the world only reads them. `page` and `context` are there when the
// scenario's node, or a node above it, lists them in `playwright`: Playwright sets a test's fixtures up before it
// starts, and a browser is launched only for who asked.
import type { HostFixtures } from "@autometa/executor/internal";

import { playwrightOnly, playwrightUndeclared } from "./errors";
import type { NodeMeta } from "./registry";
import type { PlaywrightFixtureName, PlaywrightMember } from "./types";

/** The order a list of them is written in. */
const DECLARABLE: readonly PlaywrightFixtureName[] = ["page", "context"];

const MEMBERS: readonly PlaywrightMember[] = ["page", "context", "request", "browserName"];

/** What a chain of nodes, root first, asks for: the union of what each lists in `playwright`. */
export const playwrightFixturesOf = (chain: readonly NodeMeta[]): readonly PlaywrightFixtureName[] =>
  Object.freeze(DECLARABLE.filter((name) => chain.some((node) => node.own.playwright?.includes(name))));

/**
 * The four members on the world of a scenario of `featureChain`. Each reads the running test's fixtures, and says what
 * to do where there is none. Not enumerable: spreading or printing a world must not throw.
 */
export const definePlaywrightMembers = (
  world: object,
  featureChain: readonly NodeMeta[],
  current: () => HostFixtures | undefined
): void => {
  for (const name of MEMBERS) {
    Object.defineProperty(world, name, {
      enumerable: false,
      configurable: false,
      get: () => {
        const fixtures = current();
        if (fixtures === undefined) {
          throw playwrightOnly(name);
        }
        if (name in fixtures) {
          return fixtures[name];
        }
        const node = featureChain[featureChain.length - 1] as NodeMeta;
        const own = DECLARABLE.filter((each) => each === name || node.own.playwright?.includes(each));
        throw playwrightUndeclared(name, node.path, own);
      },
    });
  }
};
