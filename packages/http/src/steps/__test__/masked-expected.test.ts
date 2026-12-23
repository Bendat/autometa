import { ensure, is } from "@autometa/assertions";
import { defineMatcher, defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { pubsubPush } from "../../envelopes";
import { httpClient } from "../../runner";
import type { HTTPTransport } from "../../transport";
import { defineHttpSteps, httpSteps } from "../index";
import { runFeature } from "./run-feature";

/*
 * What a failed check expected at a masked place is hidden too, whatever was received there, and in whatever form it was
 * written.
 */

const WANTED = "tok-expected-77b1e0";

let answer: unknown = {};
let answerHeaders: Record<string, string> = {};

const transport = {
  async send() {
    return { status: 200, statusText: "OK", headers: { "content-type": "application/json", ...answerHeaders }, data: answer };
  },
} as unknown as HTTPTransport;

const MASKS = { fields: ["**.token", "data.secretive.pin"], headers: ["x-session-id"] };

const suite = (use: readonly unknown[], mask: object = MASKS): AnyNode =>
  defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://shop.test", mask }) };
    },
    use,
  } as never) as unknown as AnyNode;

async function failureOf(root: AnyNode, steps: readonly string[]): Promise<string> {
  const [failure = ""] = await runFeature(root, `Feature: Expected\n  Scenario: expected\n${steps.map((step) => `    ${step}\n`).join("")}`);
  expect(failure).not.toBe("");
  return failure;
}

async function mapped(check: object, mask?: object): Promise<string> {
  const pack = defineHttpSteps("orders", {
    responses: { placed: "order answer" },
    actions: { "an order is placed": { request: "POST /orders", storeAs: "placed" } },
    checks: { "the order is right": { response: "placed", ...check } },
  } as never);
  return failureOf(suite([pack], mask), ["When an order is placed", "Then the order is right"]);
}

type Res = { data: Record<string, unknown>; headers: Record<string, string> };
type Check = (res: Res) => unknown;
type Sent = { request: { message: { payload: unknown } } };

class Session {
  constructor(readonly token: string) {}
}

beforeEach(() => {
  resetRegistry();
  answer = { id: 7, items: [{ id: 1 }] };
  answerHeaders = {};
});

describe("a custom check that expects a masked field the response does not have", () => {
  it.each<[string, Check]>([
    ["toEqual", (res) => ensure(res.data).toEqual({ token: WANTED })],
    ["toStrictEqual", (res) => ensure(res.data).toStrictEqual({ id: 7, token: WANTED })],
    ["toMatchObject", (res) => ensure(res.data).toMatchObject({ token: WANTED })],
    ["objectContaining", (res) => ensure(res.data).toEqual(is.objectContaining({ token: WANTED }))],
    ["a part of the body", (res) => ensure((res.data["items"] as object[])[0]).toEqual({ id: 1, token: WANTED })],
    ["toContainEqual", (res) => ensure(res.data["items"]).toContainEqual({ id: 1, token: WANTED })],
    ["toContainExactly", (res) => ensure(res.data["items"] as object[]).toContainExactly([{ token: WANTED }])],
    ["toHaveProperty", (res) => ensure(res.data).toHaveProperty("token", WANTED)],
    ["toHaveProperty of a list item", (res) => ensure(res.data).toHaveProperty("items.0.token", WANTED)],
    ["the whole response", (res) => ensure(res).toMatchObject({ data: { token: WANTED } } as never)],
    ["a copy of the body", (res) => ensure({ ...res.data }).toEqual({ token: WANTED })],
    ["a table", (res) => ensure(res.data["items"] as object[]).toMatchTable([{ token: WANTED }])],
    ["the headers", (res) => ensure(res.headers).toEqual({ "x-session-id": WANTED })],
    ["a header property", (res) => ensure(res.headers).toHaveProperty("x-session-id", WANTED)],
    ["an ensure.all", (res) => ensure.all(() => void ensure(res.data).toEqual({ token: WANTED }))],
    ["a list", (res) => ensure(res.data["items"]).toEqual([{ token: WANTED }])],
    ["a class instance", (res) => ensure(res.data).toEqual(new Session(WANTED))],
    ["a map", (res) => ensure(res.data).toEqual(new Map([["token", WANTED]]))],
    ["a set", (res) => ensure(res.data["items"]).toEqual(new Set([{ token: WANTED }]))],
    ["a toJSON", (res) => ensure(res.data).toEqual({ toJSON: () => ({ token: WANTED }) })],
    ["arrayOf", (res) => ensure(res.data["items"]).toEqual(is.arrayOf(is.objectContaining({ token: WANTED })))],
    ["nullable", (res) => ensure(res.data).toEqual(is.nullable(is.objectContaining({ token: WANTED })))],
  ])("does not print it (%s)", async (_what, check) => {
    const failure = await mapped({ check });
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain("custom check failed");
    expect(failure).not.toContain("RangeError");
  });

  it.each<[string, Check]>([
    ["an unmasked field", (res) => ensure(res.data).toEqual({ id: 8 })],
    ["an unmasked property", (res) => ensure(res.data).toHaveProperty("id", 8)],
    ["a table of unmasked columns", (res) => ensure(res.data["items"] as object[]).toMatchTable([{ id: 8 }])],
    ["a copy", (res) => ensure({ ...res.data }).toEqual({ id: 8 })],
  ])("still shows what was expected of %s", async (_what, check) => {
    expect(await mapped({ check })).toMatch(/\b8\b/);
  });

  it.each<[string, Check]>([
    ["toMatchTable", (res) => ensure(res.data["rows"] as object[]).toMatchTable([{ id: 1, token: WANTED }])],
    ["toContainTableRows", (res) => ensure(res.data["rows"] as object[]).toContainTableRows([{ token: WANTED }])],
  ])("does not print the expected cells of a masked column (%s)", async (_what, check) => {
    answer = { rows: [{ id: 1, token: "" }] };
    const failure = await mapped({ check });
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain("token");
  });

  it("does not print an expected cell that holds a masked field under another column", async () => {
    answer = { rows: [{ user: { name: "maya", token: "" } }] };
    const failure = await mapped({ check: (res: Res) => ensure(res.data["rows"] as object[]).toMatchTable([{ user: { token: WANTED } }]) });
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain("toMatchTable");
  });

  it.each<[string, Check]>([
    ["toBeGreaterThan", (res) => ensure(res.data["token"] as number).toBeGreaterThan(987654321)],
    ["toBeCloseTo", (res) => ensure(res.data["token"] as number).toBeCloseTo(987654321)],
  ])("does not print a bound a masked number was held to (%s)", async (_what, check) => {
    answer = { token: 1234567 };
    const failure = await mapped({ check });
    expect(failure).not.toContain("987654321");
    expect(failure).not.toContain("1234567");
    expect(failure).toContain("$.token");
  });

  it("still shows the other fields of the comparison it hides from", async () => {
    const failure = await mapped({ check: (res: Res) => ensure(res.data).toEqual({ id: 8, items: [], token: WANTED }) });
    expect(failure).toContain('"token": "‹masked›"');
    expect(failure).toMatch(/-\s+"id": 8/);
  });
});

describe("a custom check of the whole response", () => {
  beforeEach(() => {
    answer = { id: 7, token: "tok-received-4f9a2c" };
  });

  it.each<[string, Check]>([
    ["toMatchObject", (res) => ensure(res).toMatchObject({ status: 201 } as never)],
    ["toEqual", (res) => ensure(res).toEqual({ status: 201 } as never)],
  ])("still shows an unmasked difference, with the masked fields hidden (%s)", async (_what, check) => {
    const failure = await mapped({ check });
    expect(failure).toContain("201");
    expect(failure).not.toContain("a masked field differs");
    expect(leaks(failure, "tok-received-4f9a2c")).toBe(false);
  });

  it.each<[string, Check]>([
    ["the whole response", (res) => ensure(res).toEqual({ status: 201 } as never)],
    ["the message itself", (res) => ensure((res as unknown as Sent).request.message.payload).toEqual({ id: 1 })],
    ["a property of the message", (res) => ensure((res as unknown as Sent).request.message).toHaveProperty("payload.id", 1)],
  ])("does not print what was masked of the message a request was written from (%s)", async (_what, check) => {
    const card = "4111-2222-3333-4444";
    const pack = defineHttpSteps("orders", {
      responses: { placed: "order answer" },
      actions: {
        "an order is placed": {
          request: "POST /orders",
          envelope: pubsubPush({ subscription: "projects/shop-project/subscriptions/orders" }),
          message: { token: card },
          storeAs: "placed",
        },
      },
      checks: { "the order is right": { response: "placed", check } },
    } as never);
    const failure = await failureOf(suite([pack]), ["When an order is placed", "Then the order is right"]);
    expect(leaks(failure, card)).toBe(false);
    expect(failure).toContain("custom check failed");
  });
});

describe("the HTTP matchers in a custom check", () => {
  type Matchers = { toHaveHeader(name: string, expected?: unknown): void };
  type Context = { ensure(value: unknown): unknown };
  const headerCheck = (name: string, expected: unknown) => (res: Res, ctx: Context) =>
    (ctx.ensure(res) as Matchers).toHaveHeader(name, expected);

  it.each<[string, unknown]>([
    ["a text", WANTED],
    ["a RegExp", new RegExp(WANTED)],
    ["a list", [WANTED]],
    ["a function", Object.assign((value: string) => value === WANTED, { toString: () => WANTED })],
  ])("hide what a masked header was expected to be (%s)", async (_what, expected) => {
    for (const headers of [{ "x-session-id": "tok-received-4f9a2c" }, {}]) {
      resetRegistry();
      answerHeaders = headers as Record<string, string>;
      const failure = await mapped({ check: headerCheck("x-session-id", expected) });
      expect(leaks(failure, WANTED)).toBe(false);
      expect(leaks(failure, "tok-received-4f9a2c")).toBe(false);
      expect(failure).toContain("x-session-id");
    }
  });

  it("still show what another header was expected to be", async () => {
    answerHeaders = { "x-shop": "harbour" };
    const failure = await mapped({ check: headerCheck("x-shop", "cellar") });
    expect(failure).toContain("cellar");
    expect(failure).toContain("harbour");
  });
});

describe("a node's matcher in a custom check", () => {
  const toBeSignedIn = defineMatcher({ check: (_actual: unknown, _expected: unknown) => ({ pass: false }) });

  const signedIn = async (run: (ensured: { toBeSignedIn(expected: unknown): void }) => void): Promise<string> => {
    const pack = defineHttpSteps("orders", {
      responses: { placed: "order answer" },
      actions: { "an order is placed": { request: "POST /orders", storeAs: "placed" } },
      checks: {
        "the order is right": {
          response: "placed",
          check: (res: Res, ctx: { ensure(value: unknown): { toBeSignedIn(expected: unknown): void } }) => run(ctx.ensure(res.data)),
        },
      },
    } as never);
    const root = defineSuite({
      assertions: { matchers: { toBeSignedIn } },
      fixtures() {
        return { http: httpClient({ transport, baseUrl: "https://shop.test", mask: { fields: ["**.token"] } }) };
      },
      use: [pack],
    } as never) as unknown as AnyNode;
    return failureOf(root, ["When an order is placed", "Then the order is right"]);
  };

  it("does not print an argument that names a masked field", async () => {
    const failure = await signedIn((ensured) => ensured.toBeSignedIn({ token: WANTED }));
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain("toBeSignedIn");
  });

  it("still prints other arguments", async () => {
    expect(await signedIn((ensured) => ensured.toBeSignedIn({ role: "barista" }))).toContain("barista");
  });
});

describe("a failed table under a mask with wildcards", () => {
  it.each(["*", "**", "**.*", "rows.*", "**.rows.**", "*.token"])("does not print the expected cells (%s)", async (field) => {
    answer = { rows: [{ id: 1, token: "" }] };
    for (const check of [
      (res: Res) => ensure(res.data["rows"] as object[]).toMatchTable([{ token: WANTED }]),
      (res: Res) => ensure(res.data["rows"] as object[]).toContainTableRows([{ token: WANTED }]),
    ]) {
      resetRegistry();
      const failure = await mapped({ check }, { fields: [field] });
      expect(leaks(failure, WANTED)).toBe(false);
      expect(failure).toMatch(/a mask may hide "(id|token)" in them/);
    }
  });

  it("still shows the rows of a table no mask can reach", async () => {
    answer = { rows: [{ id: 1 }] };
    const failure = await mapped(
      { check: (res: Res) => ensure(res.data["rows"] as object[]).toMatchTable([{ id: 8 }]) },
      { fields: ["*.token", "**.pin"] }
    );
    expect(failure).toContain("expected 8, received 1");
  });
});

describe("a marker or matcher that quotes what was expected at a masked place", () => {
  it.each<[string, unknown]>([
    ["stringMatching", is.stringMatching(WANTED)],
    ["a RegExp", is.stringMatching(new RegExp(WANTED))],
    ["stringContaining", is.stringContaining(WANTED)],
    ["not.stringContaining", is.not.stringContaining("tok")],
    ["objectContaining", is.objectContaining({ value: WANTED })],
    ["arrayContaining", is.arrayContaining([WANTED])],
    [
      "a matcher of one's own",
      {
        $$typeof: Symbol.for("jest.asymmetricMatcher"),
        asymmetricMatch: () => false,
        toString: () => "Own",
        toAsymmetricMatcher: () => `is ${WANTED}`,
      },
    ],
  ])("is hidden (%s)", async (_what, matcher) => {
    answer = { token: "tok-received-4f9a2c" };
    const failure = await mapped({ check: (res: Res) => ensure(res.data).toEqual({ token: matcher }) });
    expect(leaks(failure, WANTED)).toBe(false);
    expect(leaks(failure, "tok-received-4f9a2c")).toBe(false);
    expect(failure).not.toContain('StringNotContaining "tok"');
    expect(failure).toContain("‹masked›");
  });

  it.each([
    ["a body", `Then the response matches:\n      """json\n      { "token": "#regex ${WANTED}" }\n      """`],
    ["a part of a body", `Then the response contains:\n      """json\n      { "token": "#regex ${WANTED}" }\n      """`],
    ["a header", `Then the response header "x-session-id" is "#regex ${WANTED}"`],
  ])("is hidden in the steps' check of %s", async (_what, step) => {
    answer = { token: "tok-received-4f9a2c" };
    answerHeaders = { "x-session-id": "tok-received-4f9a2c" };
    const failure = await failureOf(suite([httpSteps]), ["When I POST /orders", step]);
    expect(leaks(failure, WANTED)).toBe(false);
  });

  it("is hidden in a mapped header check, of a header the response has or has not", async () => {
    for (const headers of [{ "x-session-id": "tok-received-4f9a2c" }, {}]) {
      resetRegistry();
      answerHeaders = headers as Record<string, string>;
      expect(leaks(await mapped({ header: { "x-session-id": `#regex ${WANTED}` } }), WANTED)).toBe(false);
    }
  });
});
