import { getOrder, updateOrderStatus } from "./database.js";
import type { Order } from "../types/domain.js";

/**
 * Asynchronous brewing.
 *
 * Starting a brew is accepted at once (202), but the order only reaches its
 * final status after it has been looked up a number of times. Clients therefore
 * have to poll `GET /orders/:id` rather than expect the final status straight
 * away. Progress is counted in status checks rather than wall-clock time so that
 * scenarios behave the same on fast and slow machines.
 *
 * A temporary status outage can also be simulated: the next N lookups of an
 * order answer 503, which lets scenarios exercise retrying transient failures
 * while polling.
 */
export type BrewOutcome = "ready" | "cancelled";

export interface BrewPlan {
  /** Status checks until the order reaches `outcome` (the Nth check returns it). */
  readonly checksUntilDone: number;
  readonly outcome: BrewOutcome;
}

interface ActiveBrew {
  checksRemaining: number;
  outcome: BrewOutcome;
}

const brews = new Map<string, ActiveBrew>();
const outages = new Map<string, number>();

export type StartBrewResult =
  | { kind: "started"; order: Order }
  | { kind: "not-found" }
  | { kind: "conflict"; status: Order["status"] };

const BREWABLE: ReadonlyArray<Order["status"]> = ["queued", "paid"];

export function startBrew(ticketOrId: string, plan: BrewPlan): StartBrewResult {
  const order = getOrder(ticketOrId);
  if (!order) {
    return { kind: "not-found" };
  }
  if (!BREWABLE.includes(order.status) || brews.has(order.ticket)) {
    return { kind: "conflict", status: order.status };
  }
  brews.set(order.ticket, { checksRemaining: plan.checksUntilDone, outcome: plan.outcome });
  const brewing = updateOrderStatus(order.ticket, "brewing");
  return { kind: "started", order: brewing ?? order };
}

/** Makes the next `checks` status lookups of an order answer 503. */
export function simulateStatusOutage(ticketOrId: string, checks: number): boolean {
  const order = getOrder(ticketOrId);
  if (!order) {
    return false;
  }
  outages.set(order.ticket, checks);
  return true;
}

export type StatusCheck = { kind: "unavailable" } | { kind: "order"; order: Order };

/**
 * Records one status lookup of `order` and returns what the caller should see.
 * Orders that are not brewing and have no outage are returned unchanged.
 */
export function checkOrderStatus(order: Order): StatusCheck {
  const outage = outages.get(order.ticket) ?? 0;
  if (outage > 0) {
    if (outage === 1) {
      outages.delete(order.ticket);
    } else {
      outages.set(order.ticket, outage - 1);
    }
    return { kind: "unavailable" };
  }

  const brew = brews.get(order.ticket);
  if (!brew) {
    return { kind: "order", order };
  }

  brew.checksRemaining -= 1;
  if (brew.checksRemaining > 0) {
    return { kind: "order", order };
  }

  brews.delete(order.ticket);
  return { kind: "order", order: updateOrderStatus(order.ticket, brew.outcome) ?? order };
}

export function resetBrewing(): void {
  brews.clear();
  outages.clear();
}
