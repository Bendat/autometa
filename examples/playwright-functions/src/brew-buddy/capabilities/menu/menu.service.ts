import type { MenuItem } from "../../../../../.api/src/types/domain.js";
import { recall, type ScenarioState } from "../../../world";
import { normalizeRegion, type MenuRegion } from "../../../utils/regions";
import type { MenuClient, CreateMenuItemInput } from "../../domain/clients/menu-client";
import type { HttpHistoryService } from "../../http/http-history.service";
import type { BrewBuddyMemoryService } from "../../state/memory.service";

export interface MenuFieldInput {
  readonly field: string;
  readonly value: string;
}

export interface MenuPriceUpdate {
  readonly name: string;
  readonly price: number;
}

/**
 * Menu capability: a small, scenario-scoped service used by steps (the `menu` fixture of `suite.ts`).
 *
 * Goal: keep step definitions focused on intent, not HTTP plumbing.
 */
export class MenuService {
  constructor(
    private readonly history: HttpHistoryService,
    private readonly menuClient: MenuClient,
    private readonly memory: BrewBuddyMemoryService,
    private readonly state: ScenarioState
  ) {}

  async requestListing(region?: MenuRegion): Promise<MenuItem[]> {
    const query = region
      ? { region: normalizeRegion(region)?.toLowerCase() ?? region.toLowerCase() }
      : undefined;
    await this.history.track(this.menuClient.get(query));
    const items = this.extractFromLastResponse();
    this.memory.rememberMenuSnapshot(items);
    return items;
  }

  async requestListingForRegion(region: MenuRegion): Promise<MenuItem[]> {
    const normalized = normalizeRegion(region);
    if (!normalized) {
      throw new Error(`Invalid region: ${String(region)}`);
    }
    this.state.region = normalized;
    return await this.requestListing(normalized);
  }

  async createSeasonalDrink(name: string, fields: readonly MenuFieldInput[]): Promise<MenuItem> {
    const payload = this.buildMenuPayload(name, fields);
    await this.history.track(this.menuClient.create(payload));
    // The calling step typically asserts status with ensure(requireResponse(world)).toHaveStatus(...).
    const created = this.parseLastMenuItem();
    this.memory.rememberLastMenuItem(created);
    this.state.createdItems.push(created.name);
    return created;
  }

  async retireDrink(name: string): Promise<void> {
    await this.history.track(this.menuClient.delete(name));
  }

  async applyBulkPriceUpdate(updates: readonly MenuPriceUpdate[]): Promise<MenuItem[]> {
    await this.history.track(this.menuClient.updatePrices(updates));
    const updated = this.extractFromLastResponse();
    this.memory.rememberMenuSnapshot(updated);
    return updated;
  }

  snapshot(): MenuItem[] {
    const existing = recall(this.state, "menuSnapshot");
    if (existing) {
      return existing;
    }

    const extracted = this.extractFromLastResponse();
    this.memory.rememberMenuSnapshot(extracted);
    return extracted;
  }

  rememberLast(item: MenuItem): void {
    this.memory.rememberLastMenuItem(item);
  }

  private extractFromLastResponse(): MenuItem[] {
    const body = this.history.lastResponseBody as
      | { items?: MenuItem[] }
      | MenuItem[]
      | undefined;

    if (Array.isArray(body)) {
      return body.map((item) => ({ ...item }));
    }

    const items = Array.isArray(body?.items) ? body.items ?? [] : [];
    return items.map((item) => ({ ...item }));
  }

  private parseLastMenuItem(): MenuItem {
    const body = this.history.lastResponseBody as MenuItem | undefined;
    if (!body || typeof body !== "object") {
      throw new Error("Menu creation response is missing");
    }
    return {
      name: (body as MenuItem).name ?? "",
      price: (body as MenuItem).price ?? 0,
      size: (body as MenuItem).size ?? "",
      seasonal: (body as MenuItem).seasonal ?? false,
      description: (body as MenuItem).description ?? null,
      season: (body as MenuItem).season ?? null,
    } as MenuItem;
  }

  private buildMenuPayload(
    name: string,
    fields: readonly MenuFieldInput[]
  ): CreateMenuItemInput {
    const payload: {
      name: string;
      price?: number;
      size?: string;
      description?: string;
      season?: string;
      seasonal?: boolean;
    } = { name };

    for (const row of fields) {
      const field = String(row.field).toLowerCase();
      const value = row.value;

      if (field === "price") {
        payload.price = Number(value);
        continue;
      }

      if (field === "size") {
        payload.size = String(value);
        continue;
      }

      if (field === "description") {
        payload.description = String(value);
        continue;
      }

      if (field === "season") {
        const season = String(value);
        payload.season = season;
        payload.seasonal = season.trim().length > 0;
      }
    }

    payload.seasonal = payload.seasonal ?? true;
    payload.size = payload.size ?? "12oz";
    payload.price = payload.price ?? 6;

    return payload as CreateMenuItemInput;
  }
}
