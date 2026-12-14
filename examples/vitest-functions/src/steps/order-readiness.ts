/**
 * Waiting for asynchronously brewed orders with `HTTP.poll`.
 *
 * Brewing is accepted at once (202, status "brewing") and the order only reaches
 * its final status later. Instead of sleeping for a fixed time, the steps poll
 * `GET /orders/:ticket` until the order reaches a final status. See
 * `waitForOrderStatus` for the polling recipe.
 */
import { HTTPPollTimeoutError } from "@autometa/http";
import type { Order, OrderStatus } from "../../../.api/src/types/domain.js";
import { Then, When } from "../suite";
import { ensure } from "@autometa/autometa";
import { performRequest } from "../utils/http";
import type { World } from "../suite";
import { recall, type OrderWaitState } from "../world";
import { requireResponse } from "../utils/assertions";

/** Statuses a brewing order can end in. */
const FINAL_BREW_STATUSES: ReadonlySet<OrderStatus> = new Set(["ready", "cancelled"]);

/** Raised from the poll predicate when the order ends in a different final status. */
class OrderEndedInOtherStatusError extends Error {
  constructor(readonly expected: OrderStatus, readonly actual: OrderStatus) {
    super(`Expected the order to become "${expected}" but it ended as "${actual}".`);
    this.name = "OrderEndedInOtherStatusError";
  }
}

interface WaitBudget {
  /** Maximum number of status checks. */
  readonly attempts?: number;
  /** Overall time budget in milliseconds. */
  readonly timeout?: number;
}

/**
 * Polls the recorded order until its status is `expected`.
 *
 * - `poll` re-sends the same GET every `interval` ms until `until` returns true,
 *   and fails with `HTTPPollTimeoutError` (carrying the last response) once the
 *   budget is spent.
 * - `until` throws when the order ends in another final status, so a cancelled
 *   order fails at once instead of waiting for the whole timeout.
 * - `throwOnServerError` + `retry` re-send a status lookup that answered 5xx,
 *   inside the same poll attempt, with exponential backoff (50ms, 100ms, 200ms).
 * - Everything is configured on a derived client, so the shared Brew Buddy
 *   client used by other steps is not changed.
 */
async function waitForOrderStatus(
  world: World,
  expected: OrderStatus,
  budget: WaitBudget = { timeout: 10_000 }
): Promise<Order> {
  const ticket = requireTicket(world);
  let attempts = 0;
  let requests = 0;

  try {
    const response = await world.app.client.http
      .route("orders", ticket)
      .onSend("count order status requests", () => {
        requests += 1;
      })
      .throwOnServerError(true)
      .retry({ attempts: 3, delay: 50, backoff: "exponential" })
      .poll<Order>({
        until: (res, { attempt }) => {
          attempts = attempt;
          const { status } = res.data;
          if (status === expected) {
            return true;
          }
          if (FINAL_BREW_STATUSES.has(status)) {
            throw new OrderEndedInOtherStatusError(expected, status);
          }
          return false;
        },
        interval: 100,
        ...budget,
      });

    world.state.orderWait = { attempts, requests };
    world.app.memory.rememberOrder(response.data);
    return response.data;
  } catch (error) {
    world.state.orderWait = { attempts, requests, error };
    throw error;
  }
}

When(
  "the barista starts brewing the order, ready after {int} status checks",
  async (checks: number, world: World) => {
    await startBrewing(world, { checksUntilDone: checks, outcome: "ready" });
  }
);

When(
  "the barista starts brewing the order but cancels it after {int} status checks",
  async (checks: number, world: World) => {
    await startBrewing(world, { checksUntilDone: checks, outcome: "cancelled" });
  }
);

When(
  "the order status is unavailable for the next {int} checks",
  async (checks: number, world: World) => {
    const ticket = requireTicket(world);
    await performRequest(world, "post", `/admin/orders/${encodeURIComponent(ticket)}/status-outage`, {
      body: { checks },
    });
    world.ensure(requireResponse(world.app.client)).toHaveStatus(204);
  }
);

Then("the order should eventually be {string}", async (status: string, world: World) => {
  const order = await waitForOrderStatus(world, status as OrderStatus);
  ensure(order.status, {
    label: `Expected the order to be "${status}" but it was "${order.status}".`,
  }).toStrictEqual(status);
});

Then(
  "waiting for the order to be {string} should fail because it was {string}",
  async (expected: string, actual: string, world: World) => {
    const error = await waitForOrderStatus(world, expected as OrderStatus).then(
      () => undefined,
      (thrown: unknown) => thrown
    );

    if (!(error instanceof OrderEndedInOtherStatusError)) {
      throw new Error(
        `Expected waiting to fail because the order ended as "${actual}", but got: ${String(error)}`
      );
    }
    ensure(error.actual, {
      label: `Expected the order to have ended as "${actual}" but it ended as "${error.actual}".`,
    }).toStrictEqual(actual);
  }
);

Then(
  "waiting at most {int} status checks for the order to be {string} should time out",
  async (attempts: number, expected: string, world: World) => {
    const error = await waitForOrderStatus(world, expected as OrderStatus, { attempts }).then(
      () => undefined,
      (thrown: unknown) => thrown
    );

    if (!(error instanceof HTTPPollTimeoutError)) {
      throw new Error(`Expected an HTTPPollTimeoutError but got: ${String(error)}`);
    }
    ensure(error.reason, {
      label: `Expected the poll to run out of attempts but it stopped because of "${error.reason}".`,
    }).toStrictEqual("attempts");
  }
);

Then(
  "the timeout error should report {int} attempts and the last status {string}",
  (attempts: number, status: string, world: World) => {
    const error = requireWait(world).error;
    if (!(error instanceof HTTPPollTimeoutError)) {
      throw new Error("No poll timeout was recorded for the current scenario.");
    }
    // The error carries the attempt count and the last response it saw.
    ensure(error.attempts, {
      label: `Expected the timeout to report ${attempts} attempts but it reported ${error.attempts}.`,
    }).toStrictEqual(attempts);
    ensure(error.message.includes(`after ${attempts} attempt(s)`), {
      label: `Expected the timeout message to mention ${attempts} attempts: ${error.message}`,
    }).toBe(true);
    const lastStatus = (error.response?.data as Order | undefined)?.status;
    ensure(lastStatus, {
      label: `Expected the last response to show status "${status}" but it showed "${lastStatus}".`,
    }).toStrictEqual(status);
  }
);

Then(
  "waiting should have taken {int} status checks and {int} requests",
  (checks: number, requests: number, world: World) => {
    const wait = requireWait(world);
    ensure(wait.attempts, {
      label: `Expected ${checks} status checks (poll attempts) but there were ${wait.attempts}.`,
    }).toStrictEqual(checks);
    ensure(wait.requests, {
      label: `Expected ${requests} status requests but ${wait.requests} were sent.`,
    }).toStrictEqual(requests);
  }
);

async function startBrewing(
  world: World,
  body: { checksUntilDone: number; outcome: "ready" | "cancelled" }
): Promise<void> {
  const ticket = requireTicket(world);
  await performRequest(world, "post", `/orders/${encodeURIComponent(ticket)}/brew`, { body });
  // Accepted, not finished: the final status is only visible by polling.
  world.ensure(requireResponse(world.app.client)).toHaveStatus(202);
  const order = world.app.client.lastResponseBody as Order;
  ensure(order.status, {
    label: `Expected the accepted order to be "brewing" but it was "${order.status}".`,
  }).toStrictEqual("brewing");
  world.app.memory.rememberOrder(order);
}

function requireTicket(world: World): string {
  const ticket = recall(world.state, "order")?.ticket;
  if (!ticket) {
    throw new Error("No order has been placed in the current scenario.");
  }
  return ticket;
}

function requireWait(world: World): OrderWaitState {
  const wait = recall(world.state, "orderWait");
  if (!wait) {
    throw new Error("No order wait has been recorded for the current scenario.");
  }
  return wait;
}
