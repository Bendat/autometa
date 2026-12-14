import type { HTTP } from "@autometa/autometa";

import type { BrewBuddyStreamManager } from "../../services/stream-manager";
import type { TagRegistryService } from "../../services/tag-registry.service";
import type { BrewBuddyMemoryService } from "../../state/memory.service";
import type { MenuService } from "../../capabilities/menu/menu.service";
import type { MenuClient } from "./menu-client";
import type { RecipeClient } from "./recipe-client";
import type { OrderClient } from "./order-client";
import type { LoyaltyClient } from "./loyalty-client";
import type { InventoryClient } from "./inventory-client";
import type { AdminClient } from "./admin-client";
import type { HttpHistoryService } from "../../http/http-history.service";
import type { RecipeArrangerService } from "../../recipes/recipe-arranger.service";
import type { OrdersService } from "../../capabilities/orders/orders.service";

export type HttpMethod = "GET" | "POST" | "PATCH" | "DELETE" | "PUT";
export type HttpMethodInput = HttpMethod | Lowercase<HttpMethod>;

export interface RequestOptions {
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, unknown>;
  readonly updateHistory?: boolean;
}

/**
 * Brew Buddy API facade.
 *
 * Composes domain HTTP clients and the scenario's services. It is the `client` fixture of `suite.ts`: a step reaches
 * everything it needs through `app.client`, and each part is a fixture of its own that the facade is built from.
 */
export class BrewBuddyClient {
  constructor(
    readonly http: HTTP,
    readonly memory: BrewBuddyMemoryService,
    readonly history: HttpHistoryService,

    // Domain HTTP clients
    readonly menuClient: MenuClient,
    readonly recipes: RecipeClient,
    readonly orders: OrderClient,
    readonly loyalty: LoyaltyClient,
    readonly inventory: InventoryClient,
    readonly admin: AdminClient,

    // Orchestrations (keep app methods reserved for these)
    readonly arrangeRecipes: RecipeArrangerService,

    // Scenario services and capabilities
    readonly streamManager: BrewBuddyStreamManager,
    readonly tags: TagRegistryService,
    readonly menu: MenuService,
    readonly ordering: OrdersService
  ) {}

  // Intentionally no generic request helper here.
  // Steps should use domain clients; if a verb must be dynamic, prefer the HTTP
  // fluent surface: http.fetchWith('POST').
}
