import { HTTPError } from "@autometa/http";
import { ensure } from "@autometa/autometa";

import { recall, type ScenarioState } from "../../../world";
import type { Order, OrderInput } from "../../../../../.api/src/types/domain.js";

import { HttpHistoryService } from "../../http/http-history.service";
import { BrewBuddyMemoryService } from "../../state/memory.service";
import { OrderClient } from "../../domain/clients/order-client";

import {
  buildOrderItem,
  buildPaymentDetails,
  resolveDrink,
} from "./order-builders";
import {
  pickOrderItemOverrides,
  readOrderOverrides,
  type OrderDetailsTable,
} from "./order-overrides";
import { parseOrder } from "./order-parsers";

export interface PlaceOrderResult {
  readonly order?: Order;
  readonly errorStatus?: number;
}

/** Orders: placing them, and checking what the API recorded (the `ordering` fixture of `suite.ts`). */
export class OrdersService {
  constructor(
    private readonly history: HttpHistoryService,
    private readonly memory: BrewBuddyMemoryService,
    private readonly orders: OrderClient,
    private readonly state: ScenarioState
  ) {}

  /** Places an order for `drink`, with the details the feature gave it, if it gave any. */
  placeOrderForDrink(drink: string, details?: OrderDetailsTable): Promise<void> {
    const overrides = details ? readOrderOverrides(details) : {};

    const itemOverrides = pickOrderItemOverrides(overrides);

    return this.submitOrder({
      drink,
      itemOverrides,
      includeLoyalty: false,
    });
  }

  placeAndPayFromTable(details: OrderDetailsTable): Promise<void> {
    const overrides = readOrderOverrides(details);
    const drink = resolveDrink(undefined, overrides);
    const itemOverrides = pickOrderItemOverrides(overrides);
    const payment = buildPaymentDetails(overrides);

    ensure(payment?.method, {
      label: "Payment method must be provided when placing and paying for an order.",
    }).toBeDefined();

    return this.submitOrder({
      drink,
      itemOverrides,
      includeLoyalty: true,
      payment,
    });
  }

  rememberTicketFromLastResponse(): void {
    ensure(recall(this.state, "lastOrderError"), {
      label: "Expected the most recent order request to succeed but an error was recorded.",
    }).toBeUndefined();

    const order = parseOrder(this.history.lastResponseBody);

    const ticket = ensure(order.ticket, {
      label: "Order response did not include a preparation ticket.",
    })
      .toBeDefined()
      .value;
    ensure(ticket.trim().length, {
      label: "Order response did not include a preparation ticket.",
    }).toBeGreaterThan(0);

    this.recordOrder({ ...order, ticket: ticket.trim() });
  }

  async assertOrderStatus(expectedStatus: string): Promise<void> {
    const order = await this.fetchOrder(this.requireRecordedOrder().ticket);
    // Status assertions can be expressed directly via base `ensure(...)` without
    // a dedicated domain facet.
    ensure(order.status, { label: "order status" }).toStrictEqual(expectedStatus);
  }

  /**
   * Fetches the recorded order again, so the scenario's `order` is what the API holds now. The preference checks
   * (`ensure.order.milkIs`, `ensure.order.sweetenerIs`) read it from there.
   */
  async refreshRecordedOrder(): Promise<void> {
    await this.fetchOrder(this.requireRecordedOrder().ticket);
  }

  recordExpectedOrderFailure(): void {
    this.state.expectOrderFailure = true;
  }

  requireLastOrderError(): { status: number | undefined; body: unknown } {
    return ensure(recall(this.state, "lastOrderError"), {
      label: "No order error has been recorded for the current scenario.",
    })
      .toBeDefined()
      .value;
  }

  assertRejectedStatus(expected: number): void {
    const error = this.requireLastOrderError();
    ensure(error.status, {
      label: `Expected rejection status ${expected} but received ${error.status ?? "unknown"}.`,
    }).toStrictEqual(expected);
  }

  assertRejectedReason(expected: string): void {
    const error = this.requireLastOrderError();
    const body = ensure(error.body, {
      label: "Order rejection reason is unavailable.",
    }).toBeDefined().value;

    ensure(body !== null && typeof body === "object", {
      label: "Order rejection reason is unavailable.",
    }).toBeTruthy();

    const dict = body as Record<string, unknown>;
    const actualReason = String(dict.reason ?? "").trim();
    const actualCode = String(dict.code ?? "").trim();

    ensure(actualReason === expected || actualCode === expected, {
      label: `Expected rejection reason to be "${expected}" but found "${actualReason}" (code: "${actualCode}").`,
    }).toBeTruthy();
  }

  private async submitOrder(args: {
    readonly drink: string;
    readonly itemOverrides: Record<string, unknown>;
    readonly includeLoyalty: boolean;
    readonly payment?: OrderInput["payment"];
  }): Promise<void> {
    const item = buildOrderItem(args.drink, args.itemOverrides);
    const payload: OrderInput = { items: [item] };

    if (args.payment) {
      payload.payment = args.payment;
    }

    if (args.includeLoyalty) {
      const loyaltyEmail = recall(this.state, "loyaltyAccount")?.email;
      if (loyaltyEmail) {
        payload.loyaltyEmail = loyaltyEmail;
      }
    }

    this.state.lastOrderError = undefined;

    try {
      await this.history.track(this.orders.create(payload));
      ensure(this.history.lastResponse?.status, {
        label: `Expected order creation to return 201 but was ${this.history.lastResponse?.status ?? "unknown"}.`,
      }).toStrictEqual(201);
    } catch (error) {
      const status =
        error instanceof HTTPError ? error.response?.status : undefined;
      this.state.lastOrderError = {
        status,
        body: this.history.lastResponseBody,
      };

      if (!recall(this.state, "expectOrderFailure") || status === undefined) {
        throw error;
      }

      this.state.expectOrderFailure = false;
      return;
    }

    const order = parseOrder(this.history.lastResponseBody);
    this.recordOrder(order);
    this.state.expectOrderFailure = false;
  }

  private recordOrder(order: Order): void {
    this.memory.rememberOrder(order);
    this.memory.setTicketAlias("latest", order.ticket);
  }

  private requireRecordedOrder(): Order {
    return ensure(recall(this.state, "order"), {
      label: "No order has been recorded for the current scenario.",
    })
      .toBeDefined()
      .value;
  }

  private async fetchOrder(ticket: string): Promise<Order> {
    await this.history.track(this.orders.get(ticket));
    ensure(this.history.lastResponse?.status, {
      label: `Expected order fetch to return 200 but was ${this.history.lastResponse?.status ?? "unknown"}.`,
    }).toStrictEqual(200);

    const order = parseOrder(this.history.lastResponseBody);
    this.recordOrder(order);
    return order;
  }
}
