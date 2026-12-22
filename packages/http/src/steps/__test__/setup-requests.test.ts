import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";
import { runFeature } from "./run-feature";

/* A request made as setup must succeed (D-171): a Given that is answered 500 fails there, not three steps later. */

/** Answers by the last part of the path: `/answers/409` is answered 409, anything else 200. */
function answering(): { readonly transport: HTTPTransport; readonly sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    transport: {
      async send<TRequest, TResponse>(
        request: HTTPRequest<TRequest>,
        _options: HTTPAdditionalOptions<Record<string, unknown>>
      ): Promise<HTTPTransportResponse<TResponse>> {
        const path = `/${request.route.join("/")}`;
        sent.push(`${request.method} ${path}`);
        const asked = Number(path.split("/").pop());
        const status = (Number.isInteger(asked) ? asked : 200) as StatusCode;
        return { status, statusText: status < 300 ? "OK" : "Refused", headers: {}, data: {} as TResponse };
      },
    },
  };
}

const orderSteps = defineHttpSteps("orders", {
  responses: { order: "Create Order" },
  actions: {
    "an order answered {int}": {
      args: ["status"],
      keyword: ["Given", "When"],
      request: "POST /answers/{status}",
      storeAs: "order",
    },
    "I order with an answer of {int}": { args: ["status"], request: "POST /answers/{status}", storeAs: "order" },
    "an order that is refused": { keyword: "Given", request: "POST /answers/409", mustSucceed: false, storeAs: "order" },
    "I order what must be accepted": { request: "POST /answers/409", mustSucceed: true, storeAs: "order" },
    "an order that is queued": { keyword: "Given", request: "POST /answers/202", succeeds: 201, storeAs: "order" },
    "an order placed in code, answered {int}": {
      args: ["status"],
      keyword: "Given",
      call: ({ args, http }) => (http as ReturnType<typeof httpClient>).route("answers", String(args["status"])).post(),
      storeAs: "order",
    },
  },
  checks: {
    "the order was answered {int}": { args: ["status"], response: "order", check: (res, ctx) => ctx.ensure(res.status).toBe(ctx.args["status"]) },
  },
});

let after: string[] = [];
const suite = (use: readonly unknown[], assertions?: "soft") => {
  const { transport, sent } = answering();
  const root = defineSuite({
    ...(assertions ? { assertions: { mode: assertions } } : {}),
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
    },
    use,
  } as never) as unknown as AnyNode;
  root.Then("the scenario goes on", () => void after.push("went on"));
  return { root, sent };
};

const scenario = (...steps: string[]): string => `Feature: Setup\n  Scenario: setup\n${steps.map((step) => `    ${step}\n`).join("")}`;

beforeEach(() => {
  resetRegistry();
  after = [];
});

describe("a mapped action reached through Given", () => {
  it("fails at its own step, with the exchange, when the answer is not a success", async () => {
    const { root } = suite([orderSteps]);
    const failures = await runFeature(root, scenario("Given an order answered 500", "Then the scenario goes on"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("response 'Create Order' must have status");
    expect(failures[0]).toContain("received 500");
    expect(failures[0]).toContain("POST https://cafe.test/answers/500");
    expect(failures[0]).toContain("mustSucceed: false");
    expect(after).toEqual([]);
  });

  it("goes on when the answer is a success", async () => {
    const { root } = suite([orderSteps]);
    expect(await runFeature(root, scenario("Given an order answered 201", "Then the scenario goes on"))).toEqual([]);
    expect(after).toEqual(["went on"]);
  });

  it("is checked through And and But after a Given, also on an action that says no keyword", async () => {
    for (const word of ["And", "But"]) {
      after = [];
      resetRegistry();
      const { root, sent } = suite([orderSteps]);
      const failures = await runFeature(
        root,
        scenario("Given an order answered 200", `${word} I order with an answer of 409`, "Then the scenario goes on")
      );
      expect(failures, word).toHaveLength(1);
      expect(failures[0], word).toContain("received 409");
      expect(sent, word).toEqual(["POST /answers/200", "POST /answers/409"]);
      expect(after, word).toEqual([]);
    }
  });

  it("is not checked through When, an And after a When, or *", async () => {
    const { root } = suite([orderSteps]);
    const failures = await runFeature(
      root,
      scenario("When an order answered 500", "And I order with an answer of 409", "* an order answered 500", "Then the scenario goes on")
    );
    expect(failures).toEqual([]);
    expect(after).toEqual(["went on"]);
  });

  it("is left unchecked by mustSucceed: false, which keeps the response", async () => {
    const { root } = suite([orderSteps]);
    const failures = await runFeature(
      root,
      scenario("Given an order that is refused", "Then the order was answered 409", "And the scenario goes on")
    );
    expect(failures).toEqual([]);
    expect(after).toEqual(["went on"]);
  });

  it("is checked on a When that says mustSucceed: true", async () => {
    const { root } = suite([orderSteps]);
    const failures = await runFeature(root, scenario("When I order what must be accepted", "Then the scenario goes on"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("received 409");
    expect(failures[0]).toContain("mustSucceed: true");
    expect(after).toEqual([]);
  });

  it("is checked against the action's own `succeeds`", async () => {
    const { root } = suite([orderSteps]);
    const failures = await runFeature(root, scenario("Given an order that is queued", "Then the scenario goes on"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("received 202");
  });

  it("is checked for a `call` action too", async () => {
    const { root } = suite([orderSteps]);
    const failures = await runFeature(root, scenario("Given an order placed in code, answered 500", "Then the scenario goes on"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("received 500");
    expect(after).toEqual([]);
  });

  it("fails a soft node's step too, after that step, as a check does", async () => {
    const { root } = suite([orderSteps], "soft");
    const failures = await runFeature(root, scenario("Given an order answered 500", "Then the scenario goes on"));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("received 500");
    expect(after).toEqual([]);
  });

  it("refuses a mustSucceed that is not true or false", () => {
    expect(() =>
      defineHttpSteps("bad", {
        responses: { order: "Order" },
        actions: { "I order": { request: "GET /orders", mustSucceed: "no" as unknown as boolean, storeAs: "order" } },
      })
    ).toThrow(/'I order': "mustSucceed" must be true or false/);
  });
});

describe("`{METHOD} {word} succeeded`", () => {
  const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "QUERY"] as const;

  it("sends the request and goes on when it is answered with a 2xx, for every method", async () => {
    const { root, sent } = suite([httpSteps]);
    const failures = await runFeature(
      root,
      scenario(...METHODS.map((method) => `Given ${method} /answers/204 succeeded`), "Then the scenario goes on")
    );
    expect(failures).toEqual([]);
    expect(sent).toEqual(METHODS.map((method) => `${method} /answers/204`));
    expect(after).toEqual(["went on"]);
  });

  it("fails at its own step, with the exchange, on any other status, after a When too", async () => {
    for (const [before, status] of [[[], 500], [["When I POST /answers/200"], 409], [[], 302]] as const) {
      const word = before.length === 0 ? "Given" : "And";
      after = [];
      resetRegistry();
      const { root } = suite([httpSteps]);
      const failures = await runFeature(
        root,
        scenario(...before, `${word} POST /answers/${status} succeeded`, "Then the scenario goes on")
      );
      expect(failures, `${status}`).toHaveLength(1);
      expect(failures[0]).toContain("response 'the response' must have status 2xx");
      expect(failures[0]).toContain(`received ${status}`);
      expect(failures[0]).toContain(`POST https://cafe.test/answers/${status}`);
      expect(after).toEqual([]);
    }
  });

  it("sends the draft, and sets the response like `I POST`", async () => {
    const { root, sent } = suite([httpSteps]);
    const failures = await runFeature(
      root,
      scenario(
        'Given the query parameter "size" is "large"',
        "And POST /answers/201 succeeded",
        "Then the status is 201",
        "And the scenario goes on"
      )
    );
    expect(failures).toEqual([]);
    expect(sent).toEqual(["POST /answers/201"]);
    expect(after).toEqual(["went on"]);
  });

  it("leaves `When I POST` as it was, after a Given too", async () => {
    const { root } = suite([httpSteps]);
    const failures = await runFeature(
      root,
      scenario('Given the header "x-a" is "b"', "And I POST /answers/500", "Then the status is 500", "And the scenario goes on")
    );
    expect(failures).toEqual([]);
    expect(after).toEqual(["went on"]);
  });
});
