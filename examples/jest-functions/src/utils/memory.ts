import type {
  InventoryItem,
  LoyaltyAccount,
  MenuItem,
  Order,
  Recipe,
} from "../../../.api/src/types/domain";
import type { Aliases, ScenarioState } from "../world";

/**
 * Remembers what a scenario's steps found (in the scenario's state slots) and the aliases the scenarios of a feature
 * share. It is the `memory` fixture of the suite: built with the scenario's `state` and the feature's `aliases`.
 */
export class BrewBuddyMemoryService {
  constructor(
    private readonly state: ScenarioState,
    private readonly aliases: Aliases
  ) {}

  rememberMenuSnapshot(items: MenuItem[]): void {
    this.state.menuSnapshot = items;
  }

  rememberLastMenuItem(item: MenuItem): void {
    this.state.lastMenuItem = item;
  }

  rememberOrder(order: Order): void {
    this.state.order = order;
    this.aliases.orders.set(order.ticket, order);
  }

  setTicketAlias(alias: string, ticket: string): void {
    this.aliases.tickets.set(alias, ticket);
  }

  resolveTicket(reference: string): string {
    return this.aliases.tickets.get(reference) ?? reference;
  }

  rememberLoyalty(account: LoyaltyAccount): void {
    this.state.loyaltyAccount = account;
  }

  rememberInventory(inventory: InventoryItem): void {
    this.state.lastInventory = inventory;
  }

  rememberRecipeSlug(name: string, slug: string): void {
    this.aliases.recipes.set(name.toLowerCase(), slug);
  }

  resolveRecipeSlug(name: string): string {
    return this.aliases.recipes.get(name.toLowerCase()) ?? name;
  }

  rememberRecipes(recipes: Recipe[]): void {
    for (const recipe of recipes) {
      this.rememberRecipeSlug(recipe.name, recipe.slug);
    }
  }

  rememberBrewRatio(ratio: string): void {
    this.state.brewRatio = ratio;
  }
}
