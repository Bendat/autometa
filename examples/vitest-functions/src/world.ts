/**
 * What the Brew Buddy steps share, as the suite tree declares it.
 *
 * - `scenarioSlots` are the state slots of one scenario: every scenario starts with them empty (see `suite.ts`).
 * - `SharedState` is what the scenarios of one feature file share: the aliases a step remembered and the lifecycle
 *   record. It is a feature-scoped fixture (`app.shared`), built once per feature file.
 */
import { slot } from "@autometa/autometa";
import type { InventoryItem, LoyaltyAccount, MenuItem, Order, OrderInput } from "../../.api/src/types/domain.js";
import type { MenuRegion } from "./utils/regions";

export interface OrderErrorState {
  readonly status: number | undefined;
  readonly body: unknown;
}

/** What happened while polling an order for its final status. */
export interface OrderWaitState {
  /** Poll attempts: responses evaluated by the `until` predicate. */
  readonly attempts: number;
  /** HTTP requests sent, including those re-sent by the retry policy. */
  readonly requests: number;
  readonly error?: unknown;
}

/** The slots of a scenario. A slot is empty until a step or a hook sets it. */
export const scenarioSlots = {
  createdItems: slot<string[]>(),
  menuSnapshot: slot<MenuItem[]>(),
  lastMenuItem: slot<MenuItem>(),
  order: slot<Order>(),
  expectOrderFailure: slot<boolean>(),
  lastOrderError: slot<OrderErrorState | undefined>(),
  orderWait: slot<OrderWaitState>(),
  orders: slot<Map<string, { ticketId: string; status: string; events: unknown[] }>>(),
  loyaltyAccount: slot<LoyaltyAccount>(),
  lastInventory: slot<InventoryItem>(),
  brewRatio: slot<string>(),
  region: slot<MenuRegion>(),
  priceUpdates: slot<Array<{ readonly name: string; readonly price: number }>>(),
  recipes: slot<Array<{ name: string; base: string; additions: string }>>(),
  tastingNotes: slot<Map<string, string>>(),
  brewRatios: slot<Map<string, string>>(),
  expectedStatusSequence: slot<string[]>(),
  simulatedEvents: slot<Array<{ event: string; data: unknown }>>(),
  lastPickupCode: slot<string>(),
  /** features/tables/data-tables.feature: an order read from a vertical table. */
  playbookOrder: slot<{ readonly drink: string; readonly size: string; readonly shots: number }>(),
  /** features/tables/typed-tables.feature: the typed orders a step read from its declared table. */
  playbookTyped: slot<Array<{ drink: string; size: string; shots: number }>>(),
  /** features/dto-builder/order-request-builder.feature: the request body the scenario posted. */
  postedOrderBody: slot<OrderInput>(),
  /** features/dto-builder/order-request-builder.feature: the loyalty email of each order a table of members posted. */
  createdLoyaltyEmails: slot<string[]>(),
  /** features/tables/table-and-docstring.feature: the orders and the note one step carried. */
  notedOrders: slot<{ note: string; mediaType: string | undefined; orders: Record<string, string>[] }>(),
  /** features/tables/data-tables.feature: the queue the table matchers compare with. */
  playbookQueue: slot<Array<{ ticket: string; drink: string; size: string; shots: number }>>(),
};

/** The slots as a step reads them: `state.order`, and `state.has("order")` to ask before reading. */
export type ScenarioState = { -readonly [K in keyof typeof scenarioSlots]: (typeof scenarioSlots)[K]["~slot"] } & {
  has(key: keyof typeof scenarioSlots & string): boolean;
};

/** A slot that may be legitimately empty: the value, or `undefined` when nothing set it in this scenario. */
export function recall<K extends keyof typeof scenarioSlots & string>(
  state: ScenarioState,
  key: K
): ScenarioState[K] | undefined {
  return state.has(key) ? state[key] : undefined;
}

/** A step an `AfterStep` hook saw, and how it ended (`step.status`, as the tree's `AfterStep` world has it). */
export interface LifecycleStepRecord {
  readonly scenario: string;
  readonly step: string;
  readonly status: string;
}

export interface LifecycleMetrics {
  beforeFeatureRuns: number;
  afterFeatureRuns: number;
  scenarioOrder: string[];
  stepHistory: LifecycleStepRecord[];
}

export interface Aliases {
  readonly tickets: Map<string, string>;
  readonly orders: Map<string, Order>;
  readonly recipes: Map<string, string>;
}

/** What the scenarios of one feature file share. */
export interface SharedState {
  readonly aliases: Aliases;
  readonly lifecycle: LifecycleMetrics;
}

export function createSharedState(): SharedState {
  return {
    aliases: { tickets: new Map(), orders: new Map(), recipes: new Map() },
    lifecycle: { beforeFeatureRuns: 0, afterFeatureRuns: 0, scenarioOrder: [], stepHistory: [] },
  };
}
