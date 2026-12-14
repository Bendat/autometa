/**
 * Playbook: matcher values (`is.*`), `ensure.soft` and `ensure.all` on real
 * Brew Buddy API responses.
 *
 * Scenarios: features/assertions/ensure-matcher-values.feature
 *
 * The passing steps show each feature the way a suite would use it. The
 * failure steps capture the error a failed assertion raises and check the
 * message a reader would see.
 */
import { EnsureAggregateError, is } from "@autometa/autometa/assert";

import { Then } from "../suite";
import { ensure } from "@autometa/autometa";
import { requireResponse } from "../utils/assertions";
import {
  assertFailureShape,
  captureEnsureFailure,
  stripAnsi,
} from "../utils/expect-failure";
import type { World } from "../suite";

// --- matcher values -----------------------------------------------------------

Then(
  "the order body matches the queued shape described with matcher values",
  (world: World) => {
    // id, ticket, total and the timestamp change on every run. Each matcher
    // value says what the field has to look like instead of its exact value.
    ensure(world.app.client.lastResponseBody, { label: "order body" }).toMatchObject({
      id: is.stringMatching(/^[0-9a-f-]{36}$/),
      ticket: is.stringMatching(/^TCK-\d+$/),
      status: "queued",
      total: is.any(Number),
      loyaltyEmail: null,
      history: [{ status: "queued", at: is.stringContaining("T") }],
    });
  }
);

Then(
  "the order body has a Flat White line inside an array matcher",
  (world: World) => {
    // is.arrayContaining compares items by equality (as in Jest), so a partial
    // item is written is.objectContaining({ ... }). Matcher values nest freely.
    const body = world.app.client.lastResponseBody as { total: number };
    ensure(body).toMatchObject({
      items: is.arrayContaining([
        is.objectContaining({ name: "Flat White", milk: is.stringMatching(/^(oat|soy)$/) }),
      ]),
      total: is.closeTo(body.total, 2),
    });
    ensure(body).toHaveProperty("items[0]", is.objectContaining({ name: "Flat White" }));
  }
);

Then(
  "expecting a ticket that starts with {string} fails showing the matcher value",
  (prefix: string, world: World) => {
    const failure = captureEnsureFailure(() =>
      ensure(world.app.client.lastResponseBody, { label: "order body" }).toMatchObject({
        status: "queued",
        ticket: is.stringMatching(new RegExp(`^${prefix}`)),
        total: is.any(Number),
      })
    );

    assertFailureShape(failure, {
      matcher: "toMatchObject",
      includes: [
        "Object does not match the provided subset",
        `StringMatching /^${prefix}/`,
        "Any<Number>",
        // the field that really differs is a -/+ pair
        `-   "ticket": StringMatching /^${prefix}/,`,
        '+   "ticket": "TCK-',
      ],
    });
    // total matched its matcher value, so it is not a +/- line
    const message = stripAnsi(failure.message);
    if (/^[-+]\s+"total"/m.test(message)) {
      throw new Error(`The diff lists a field that matched:\n${message}`);
    }
  }
);

// --- ensure.soft ---------------------------------------------------------------

Then(
  "the order is checked softly: status {string}, {int} item, ticket TCK-nnnn",
  (status: string, itemCount: number, world: World) => {
    const order = world.app.client.lastResponseBody as {
      status: string;
      items: unknown[];
      ticket: string;
    };
    // Every check runs even if an earlier one fails. If any failed, the step
    // fails when it ends, listing all of them.
    ensure.soft(order.status, { label: "order.status" }).toBe(status);
    ensure.soft(order.items, { label: "order.items" }).toHaveLength(itemCount);
    ensure.soft(order.ticket, { label: "order.ticket" }).toMatch(/^TCK-\d+$/);
  }
);

Then(
  "reading the last response throws {string}, checked softly",
  (message: string, world: World) => {
    // A function subject: a soft check of a throw.
    ensure.soft(() => requireResponse(world.app.client)).toThrow(message);
    ensure.soft(() => requireResponse(world.app.client)).toThrow(/for the current scenario\.$/);
  }
);

// --- ensure.all -----------------------------------------------------------------

Then(
  "expecting wrong status {string} and wrong item count {int} fails with both listed",
  (status: string, itemCount: number, world: World) => {
    const order = world.app.client.lastResponseBody as { status: string; items: unknown[] };
    let aggregate: unknown;
    try {
      // Hard assertions inside the block are collected, and the block throws
      // one aggregated error at its end.
      ensure.all(() => {
        ensure(order.status, { label: "order.status" }).toBe(status);
        ensure(order.items, { label: "order.items" }).toHaveLength(itemCount);
        ensure(order.items, { label: "order.items" }).toBeInstanceOf(Array); // passes
      });
    } catch (error) {
      aggregate = error;
    }

    if (!(aggregate instanceof EnsureAggregateError)) {
      throw new Error(`Expected an EnsureAggregateError, got ${String(aggregate)}`);
    }
    const message = stripAnsi(aggregate.message);
    const problems: string[] = [];
    const expectFragment = (fragment: string): void => {
      if (!message.includes(fragment)) {
        problems.push(`message is missing ${JSON.stringify(fragment)}`);
      }
    };
    expectFragment("2 assertions failed");
    expectFragment("1) toBe [order.status]");
    expectFragment("2) toHaveLength [order.items]");
    if (aggregate.failures.map((failure) => failure.matcher).join() !== "toBe,toHaveLength") {
      problems.push("failures are not [toBe, toHaveLength]");
    }
    if (problems.length > 0) {
      throw new Error(`Aggregated error not in the expected shape:\n- ${problems.join("\n- ")}\n\n${message}`);
    }
  }
);
