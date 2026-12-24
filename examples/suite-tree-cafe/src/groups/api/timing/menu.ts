import { defineFacet, type FacetContext } from "@autometa/autometa";
import type { toBeOnTheMenu } from "../../../suite";

/**
 * `ensure.menu.serves([...])`: every drink listed is on the menu, and `ensure.not.menu.serves([...])`: one of them is not.
 * The context's second type argument names the root's matcher, so the callback's chain has it, and a node without it could
 * not declare this facet. `log` is the world's own, which the context hands over.
 */
export const menu = defineFacet(({ ensure, log }: FacetContext<{}, { toBeOnTheMenu: typeof toBeOnTheMenu }>) => ({
  serves(drinks: readonly string[]): void {
    log.debug(`checking the menu for: ${drinks.join(", ")}`);
    ensure(drinks).toSatisfyAll((drink) => drink.toBeOnTheMenu());
  },
}));
