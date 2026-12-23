import { ensure, is } from "@autometa/assertions";
import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { httpClient } from "../../runner";
import type { HTTPTransport } from "../../transport";
import { defineHttpSteps } from "../index";
import { runFeature } from "./run-feature";

/* What `toHaveProperty` expects stands where its path leads, and is masked as that place is. */

const WANTED = "tok-expected-77b1e0";

let answer: unknown = {};

const transport = {
  async send() {
    return { status: 200, statusText: "OK", headers: { "content-type": "application/json" }, data: answer };
  },
} as unknown as HTTPTransport;

type Res = { data: { order: Record<string, unknown> } };

async function mapped(check: (res: Res) => unknown): Promise<string> {
  const pack = defineHttpSteps("orders", {
    responses: { placed: "order answer" },
    actions: { "an order is placed": { request: "POST /orders", storeAs: "placed" } },
    checks: { "the order is right": { response: "placed", check } },
  } as never);
  const root = defineSuite({
    fixtures() {
      const mask = { fields: ["card.token", "order.card.token", "items.card.token"] };
      return { http: httpClient({ transport, baseUrl: "https://shop.test", mask }) };
    },
    use: [pack],
  } as never) as unknown as AnyNode;
  const [failure = ""] = await runFeature(
    root,
    "Feature: Property\n  Scenario: property\n    When an order is placed\n    Then the order is right\n"
  );
  expect(failure).toContain("custom check failed");
  return failure;
}

beforeEach(() => {
  resetRegistry();
  answer = { order: {}, items: [{}] };
});

describe("what toHaveProperty expects at a path", () => {
  const card = { token: WANTED };

  it.each<[string, (res: Res) => unknown]>([
    ["a missing parent", (res) => ensure(res.data).toHaveProperty("card", card)],
    ["a dotted path", (res) => ensure(res.data).toHaveProperty("order.card", card)],
    ["an array path", (res) => ensure(res.data).toHaveProperty(["order", "card"], card)],
    ["a path through a list", (res) => ensure(res.data).toHaveProperty("items[0].card", card)],
    ["a path from a part of the body", (res) => ensure(res.data.order).toHaveProperty("card", card)],
    ["a path from the response", (res) => ensure(res).toHaveProperty("data.order.card", card)],
    ["a matcher at the path", (res) => ensure(res.data).toHaveProperty("order.card", is.objectContaining(card))],
    ["a negated check", (res) => ensure(Object.assign(res.data, { card })).not.toHaveProperty("card", card)],
  ])("is not printed (%s)", async (_what, check) => {
    const failure = await mapped(check);
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain("toHaveProperty");
  });

  it("is printed where the path leads to nothing a mask names", async () => {
    expect(await mapped((res) => ensure(res.data).toHaveProperty("order.note", { text: "extra-shot" }))).toContain("extra-shot");
  });
});
