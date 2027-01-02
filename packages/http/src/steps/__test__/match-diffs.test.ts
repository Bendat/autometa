import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";
import { runFeature } from "./run-feature";

/*
 * A failed `matches` or `contains` diffs only what its placeholders did not accept, and is headed as what it is.
 */

let answer: unknown = {};

const transport: HTTPTransport = {
  async send<TRequest, TResponse>(_request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "application/json" }, data: answer as TResponse };
  },
};

const ORDER = { id: "ord_1", drink: "mocha", meta: { till: 2 }, lines: [{ sku: "cup", qty: 1, note: "hot" }] };

async function mapped(check: { matches?: unknown; contains?: unknown }): Promise<string> {
  const pack = defineHttpSteps("orders", {
    responses: { order: "Order" },
    actions: { "I order": { request: "POST /orders", storeAs: "order" } },
    checks: { "the order is right": { response: "order", ...check } },
  });
  const root = defineSuite({
    fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
    use: [pack],
  } as never) as unknown as AnyNode;
  const [failure = ""] = await runFeature(root, "Feature: F\n  Scenario: s\n    When I order\n    Then the order is right\n");
  return failure.slice(0, failure.indexOf("\n  → "));
}

/** The lines of the diff that say something differs. */
const changed = (failure: string): string[] =>
  failure
    .slice(failure.indexOf("+ Received") + "+ Received".length)
    .split("\n")
    .filter((line) => /^[-+] /.test(line))
    .map((line) => line.replace(/\s+/g, " "));

beforeEach(() => {
  resetRegistry();
  answer = ORDER;
});

describe("a failed mapped `matches`", () => {
  it("diffs only the field its placeholders did not accept, headed as a match", async () => {
    const failure = await mapped({ matches: { id: "#string", drink: "latte", meta: "#object", lines: "#array" } });
    expect(failure).toContain("matches(expected)\nExpected the received value to match");
    expect(failure).not.toContain("deeply equal");
    expect(failure).not.toContain("toEqual");
    expect(failure).not.toContain("PlainObject");
    expect(failure).not.toContain("Any<");
    expect(changed(failure)).toEqual(['- "drink": "latte",', '+ "drink": "mocha",']);
  });

  it("still names a placeholder that refused its value", async () => {
    const failure = await mapped({ matches: { id: "#number", drink: "#string", meta: "#object", lines: "#array" } });
    expect(changed(failure)).toEqual(['- "id": Any<Number>,', '+ "id": "ord_1",']);
  });

  it("does not write a key that may be left out and was", async () => {
    const failure = await mapped({
      matches: { id: "#string", drink: "latte", meta: "#ignore", lines: "#array", discount: "#notpresent" },
    });
    expect(failure).not.toContain("discount");
  });
});

describe("a failed mapped `contains`", () => {
  it("diffs only the values not found, and is headed as containing", async () => {
    const failure = await mapped({ contains: { drink: "latte", id: "#string" } });
    expect(failure).toContain("contains(expected)\nExpected the received value to contain the expected values");
    expect(changed(failure)).toEqual(['- "drink": "latte",', '+ "drink": "mocha",']);
  });

  it("diffs an item of a list against the received item most like it", async () => {
    const failure = await mapped({ contains: { lines: [{ sku: "cup", qty: 2 }] } });
    expect(changed(failure)).toEqual(['- "qty": 2,', '+ "qty": 1,']);
  });

  it("adds an item that nothing received is like", async () => {
    const failure = await mapped({ contains: { lines: [{ sku: "lid" }] } });
    expect(failure).toContain('"sku": "lid"');
  });
});

describe("the technical steps", () => {
  it("head and diff `the response matches:` the same way", async () => {
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    } as never) as unknown as AnyNode;
    const expected = JSON.stringify({ id: "#string", drink: "latte", meta: "#object", lines: "#array" });
    const [failure = ""] = await runFeature(
      root,
      `Feature: F\n  Scenario: s\n    When I POST /orders\n    Then the response matches:\n      """json\n      ${expected}\n      """\n`
    );
    expect(failure).toContain("Expected the received value to match");
    expect(failure).not.toContain("PlainObject");
  });
});
