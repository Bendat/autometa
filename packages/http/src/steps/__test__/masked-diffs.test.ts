import { ensure } from "@autometa/assertions";
import { clearSecrets, registerSecrets } from "@autometa/env";
import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { pubsubPush } from "../../envelopes";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";
import { runFeature } from "./run-feature";

/*
 * The Expected/Received diff of a failed check hides what a field or header mask hides everywhere else, on both sides,
 * and stays a diff of everything that is not masked.
 */

const TOKEN = "tok-received-4f9a2c";
const WANTED = "tok-expected-77b1e0";
const SECRET = "synthetic-secret-token-123";
const push = pubsubPush({ subscription: "projects/shop-project/subscriptions/catalogue" });
const base64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64");

let answer: unknown = {};
let answerHeaders: Record<string, string> = {};

const transport: HTTPTransport = {
  async send<TRequest, TResponse>(_request: HTTPRequest<TRequest>): Promise<HTTPTransportResponse<TResponse>> {
    return { status: 200 as StatusCode, statusText: "OK", headers: { "content-type": "application/json", ...answerHeaders }, data: answer as TResponse };
  },
};

const MASK = { fields: ["**.token", "**.card"], headers: ["x-session-id"] };

const suite = (use: readonly unknown[], mask: object = MASK): AnyNode =>
  defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://shop.test", mask }) };
    },
    use,
  } as never) as unknown as AnyNode;

const technical = (mask?: object): AnyNode => suite([httpSteps.with({ envelope: push })], mask);

const doc = (step: string, content: unknown): string =>
  `${step}\n      """json\n      ${typeof content === "string" ? content : JSON.stringify(content)}\n      """`;

async function failureOf(root: AnyNode, ...steps: string[]): Promise<string> {
  const text = `Feature: Diffs\n  Scenario: diffs\n${["When I POST /orders", ...steps].map((step) => `    ${step}\n`).join("")}`;
  const [failure = ""] = await runFeature(root, text);
  expect(failure).not.toBe("");
  return failure;
}

/** The part of a failure above the exchange it happened in: the check's own words and its diff. */
const diffOf = (failure: string): string => failure.slice(0, failure.indexOf("\n  → "));

const hidesBoth = (failure: string): void => {
  expect(leaks(failure, TOKEN)).toBe(false);
  expect(leaks(failure, WANTED)).toBe(false);
};

const headingOf = (mode: string): string =>
  mode === "matches" ? "Expected the received value to match" : "Expected the received value to contain the expected values";

beforeEach(() => {
  resetRegistry();
  answer = {};
  answerHeaders = {};
  registerSecrets({ SHOP_TOKEN: SECRET });
});
afterEach(() => clearSecrets());

describe.each(["matches", "contains"])("a failed `the response %s:` diff", (mode) => {
  const step = `Then the response ${mode}:`;

  it("hides a masked field on both sides and still diffs the others", async () => {
    answer = { id: 7, token: TOKEN };
    const failure = await failureOf(technical(), doc(step, { id: 8, token: WANTED }));
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("‹masked›");
    expect(diffOf(failure)).toMatch(/-\s+"id": 8/);
    expect(diffOf(failure)).toMatch(/\+\s+"id": 7/);
    expect(failure).toContain("a masked field differs: $.token");
  });

  it("says only that a masked field differs when nothing else does", async () => {
    answer = { id: 7, token: TOKEN };
    const failure = await failureOf(technical(), doc(step, { id: 7, token: WANTED }));
    hidesBoth(failure);
    expect(failure).toContain(`${headingOf(mode)}\n\na masked field differs: $.token`);
    expect(diffOf(failure)).not.toContain("Received:");
  });

  it("does not report a masked field that is equal", async () => {
    answer = { id: 7, token: TOKEN };
    const failure = await failureOf(technical(), doc(step, { id: 8, token: TOKEN }));
    hidesBoth(failure);
    expect(failure).not.toContain("a masked field differs");
  });

  it("hides a field the expected payload has and the response does not", async () => {
    answer = { id: 7 };
    const failure = await failureOf(technical(), doc(step, { id: 7, token: WANTED }));
    hidesBoth(failure);
    expect(diffOf(failure)).toMatch(/-\s+"token": "‹masked›"/);
  });

  it("keeps a marker that a masked field does not fit", async () => {
    answer = { token: TOKEN };
    const failure = await failureOf(technical(), doc(step, { token: "#notpresent" }));
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("‹masked›");
    expect(failure).not.toContain("a masked field differs:\n");
  });

  it("masks inside base64 data", async () => {
    answer = { id: 7, data: base64({ card: TOKEN, note: SECRET }) };
    const failure = await failureOf(technical(), doc(step, { id: 8, data: base64({ card: WANTED }) }));
    hidesBoth(failure);
    expect(leaks(failure, SECRET)).toBe(false);
    expect(diffOf(failure)).toMatch(/\+\s+"id": 7/);
  });

  it("holds no declared secret from inside base64 data, with no field mask", async () => {
    answer = { id: 7, data: base64({ note: SECRET }) };
    const failure = await failureOf(technical({}), doc(step, { id: 8, data: "#string" }));
    expect(leaks(failure, SECRET)).toBe(false);
    expect(diffOf(failure)).toMatch(/\+\s+"id": 7/);
  });
});

describe("a failed text check", () => {
  it("hides a masked field of a JSON body read as text", async () => {
    answerHeaders = { "content-type": "text/plain" };
    answer = JSON.stringify({ id: 7, token: TOKEN });
    const failure = await failureOf(technical(), 'Then the response contains:\n      """text\n      nothing like this\n      """');
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("nothing like this");
  });
});

describe("a failed check of a message", () => {
  const published = (payload: unknown, attributes: Record<string, string> = {}) => ({
    receivedMessages: [{ message: { data: base64(payload), attributes } }],
  });

  it("hides a masked field of the payload on both sides", async () => {
    answer = published({ id: 7, token: TOKEN });
    const failure = await failureOf(technical(), doc('Then the message at "receivedMessages[0]" matches:', { id: 8, token: WANTED }));
    hidesBoth(failure);
    expect(failure).toContain("a masked field differs: $.token");
    expect(diffOf(failure)).toMatch(/\+\s+"id": 7/);
  });

  it("shows no change where a declared secret is what was expected", async () => {
    answer = published({ id: 7, auth: SECRET });
    const failure = await failureOf(technical(), doc('Then the message at "receivedMessages[0]" matches:', { id: 8, auth: SECRET }));
    expect(leaks(failure, SECRET)).toBe(false);
    expect(diffOf(failure)).not.toMatch(/^[-+]\s+"auth"/m);
  });

  it("keeps the words of a marker that fits, beside a cookie the response set", async () => {
    answerHeaders = { "set-cookie": "session=abcdef; Path=/" };
    answer = published({ id: 7, tags: ["a"] });
    const failure = await failureOf(technical(), doc('Then the message at "receivedMessages[0]" matches:', { id: 8, tags: "#array" }));
    // The marker accepted the list, so the list is written as received and is no part of the difference.
    expect(diffOf(failure)).toContain('"tags": ["a"]');
    expect(diffOf(failure)).not.toMatch(/^[-+]\s+"tags"/m);
  });

  it.each([
    ["matches", { pin: WANTED }],
    ["contains", { pin: WANTED }],
    ["contains", [WANTED]],
  ])("hides what a mask of the wire hides (%s %j)", async (mode, expected) => {
    answer = { message: { data: base64(Array.isArray(expected) ? [TOKEN] : { pin: TOKEN }) } };
    const failure = await failureOf(technical({ fields: ["message.data"] }), doc(`Then the response message ${mode}:`, expected));
    hidesBoth(failure);
    expect(failure).toContain(`${headingOf(mode)}\n\na masked field differs: $`);
  });

  it("hides a masked attribute", async () => {
    answer = published({ id: 7 }, { token: TOKEN, origin: "binlog" });
    const failure = await failureOf(
      technical(),
      `Then the message attributes at "receivedMessages[0]" contain:\n      | token  | ${WANTED} |\n      | origin | outbox |`
    );
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("outbox");
    expect(diffOf(failure)).toContain("binlog");
    expect(failure).toContain("a masked field differs: $.token");
  });

  it("does not quote a masked text where a message could not be read", async () => {
    answer = { token: TOKEN };
    const failure = await failureOf(technical(), doc('Then the message at "token" matches:', {}));
    hidesBoth(failure);
    expect(failure).toContain("AM4509");
  });
});

describe("a failed header check", () => {
  it.each([
    ["x-session-id", TOKEN, WANTED],
    ["authorization", `Bearer ${TOKEN}`, `Bearer ${WANTED}`],
  ])("says only that the masked %s header differs", async (name, received, wanted) => {
    answerHeaders = { [name]: received };
    const failure = await failureOf(technical(), `Then the response header "${name}" is "${wanted}"`);
    hidesBoth(failure);
    expect(failure).toContain(`Expected values to be deeply equal\n\na masked header differs: ${name}`);
  });

  it("hides a cookie on both sides, however the expected text is written", async () => {
    answerHeaders = { "set-cookie": `session=${TOKEN}; Path=/` };
    const failure = await failureOf(technical(), `Then the response header "Set-Cookie" is "${WANTED}"`);
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("‹masked›");
    expect(diffOf(failure)).toContain("Path=/");
  });

  it("still diffs a header no mask names", async () => {
    answerHeaders = { "x-shop": "north" };
    const failure = await failureOf(technical(), 'Then the response header "x-shop" is "south"');
    expect(diffOf(failure)).toContain("north");
    expect(diffOf(failure)).toContain("south");
  });
});

describe("a failed mapped check", () => {
  const mapped = (check: object): AnyNode =>
    suite(
      [
        defineHttpSteps("orders", {
          responses: { placed: "order answer" },
          actions: { "an order is placed": { request: "POST /orders", storeAs: "placed" } },
          checks: { "the order is right": { response: "placed", ...check } },
        } as never),
      ],
      MASK
    );

  const run = async (check: object): Promise<string> => {
    const root = mapped(check);
    const text = "Feature: Diffs\n  Scenario: diffs\n    When an order is placed\n    Then the order is right\n";
    const [failure = ""] = await runFeature(root, text);
    expect(failure).not.toBe("");
    return failure;
  };

  it.each(["matches", "contains"])("hides masked fields in its `%s` diff", async (mode) => {
    answer = { id: 7, items: [{ token: TOKEN }] };
    const failure = await run({ [mode]: { id: 8, items: [{ token: WANTED }] } });
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("‹masked›");
    expect(diffOf(failure)).toMatch(/\+\s+"id": 7/);
  });

  it("hides a masked header in its header diff", async () => {
    answerHeaders = { "x-session-id": TOKEN };
    const failure = await run({ header: { "x-session-id": WANTED } });
    hidesBoth(failure);
    expect(failure).toContain("a masked header differs: x-session-id");
  });

  it.each<[string, (res: { data: Record<string, unknown> }) => void]>([
    ["the masked value itself", (res) => ensure(res.data["token"]).toBe(WANTED)],
    ["a body that holds it", (res) => ensure(res.data).toEqual({ id: 7, token: WANTED })],
    ["part of the body", (res) => ensure(res.data).toMatchObject({ token: WANTED })],
  ])("hides %s when its own `check` compares it", async (_what, check) => {
    answer = { id: 7, token: TOKEN };
    const failure = await run({ check });
    hidesBoth(failure);
    expect(failure).toContain("a masked field differs: $.token");
  });

  it("hides a masked value its own `check` writes into an error", async () => {
    answer = { id: 7, token: TOKEN };
    const failure = await run({
      check: (res: { data: { token: string; id: number } }) => {
        throw new Error(`order ${res.data.id} came with ${res.data.token}`);
      },
    });
    hidesBoth(failure);
    expect(failure).toContain("order 7 came with ‹masked›");
  });

  it("masks each failure of an `ensure.all` in its own `check`", async () => {
    answer = { id: 7, token: TOKEN, card: "q7" };
    const failure = await run({
      check: (res: { data: Record<string, unknown> }) =>
        ensure.all(() => {
          ensure(res.data["token"]).toBe(WANTED);
          ensure(res.data["card"], { label: "card" }).toBe("zz");
          ensure(res.data).toEqual({ id: 7, token: WANTED, card: "q7" });
          ensure(res.data["id"]).toBe(8);
          throw new Error(`came with ${String(res.data["token"])}`);
        }),
    });
    hidesBoth(failure);
    expect(failure).not.toMatch(/["']q7["']/);
    expect(failure).toContain("5 assertions failed");
    expect(failure).toContain("1) toBe\n   ensure(received).toBe(expected)");
    expect(failure).toContain("a masked field differs: $.token");
    expect(failure).toContain("2) toBe [card]");
    expect(failure).toContain("a masked field differs: $.card");
    expect(failure).toContain("Expected: 8");
    expect(failure).toContain("5) unexpected error\n   Error: came with ‹masked›");
  });

  it("shows a circular expected value of its own `check`, with its masked fields hidden", async () => {
    answer = { id: 7, token: TOKEN };
    const expected: Record<string, unknown> = { id: 8, token: WANTED };
    expected["again"] = expected;
    const failure = await run({ check: (res: { data: unknown }) => ensure(res.data).toEqual(expected) });
    hidesBoth(failure);
    expect(failure).not.toContain("RangeError");
    expect(failure).not.toContain("Maximum call stack");
    expect(failure).toContain("[Circular]");
    expect(failure).toContain("a masked field differs: $.token");
  });

  it("keeps the diff of a field that is not masked in its own `check`", async () => {
    answer = { id: 7, token: TOKEN };
    const failure = await run({ check: (res: { data: { id: number } }) => ensure(res.data.id).toBe(8) });
    hidesBoth(failure);
    expect(diffOf(failure)).toContain("Expected: 8");
    expect(diffOf(failure)).toContain("Received: 7");
  });
});
