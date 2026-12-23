import { ensure } from "@autometa/assertions";
import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { httpClient } from "../../runner";
import type { HTTPTransport } from "../../transport";
import { defineHttpSteps } from "../index";
import { runFeature } from "./run-feature";

/* A table's heading finds its field as the table matcher finds it, and is masked as that field is. */

const WANTED = "tok-expected-77b1e0";

let answer: unknown = {};

const transport = {
  async send() {
    return { status: 200, statusText: "OK", headers: { "content-type": "application/json" }, data: answer };
  },
} as unknown as HTTPTransport;

type Res = { data: { rows: object[] } };
type Check = (res: Res) => unknown;

async function mapped(check: Check): Promise<string> {
  const pack = defineHttpSteps("orders", {
    responses: { placed: "order answer" },
    actions: { "an order is placed": { request: "POST /orders", storeAs: "placed" } },
    checks: { "the order is right": { response: "placed", check } },
  } as never);
  const root = defineSuite({
    fixtures() {
      const mask = { fields: ["**.accessToken", "**.pin"] };
      return { http: httpClient({ transport, baseUrl: "https://shop.test", mask }) };
    },
    use: [pack],
  } as never) as unknown as AnyNode;
  const [failure = ""] = await runFeature(
    root,
    "Feature: Columns\n  Scenario: columns\n    When an order is placed\n    Then the order is right\n"
  );
  expect(failure).toContain("custom check failed");
  return failure;
}

const written = (heading: string, cell: string) => ({ raw: () => [[heading], [cell]] });

beforeEach(() => {
  resetRegistry();
  answer = { rows: [{ id: 1, accessToken: "", card: { pin: "" } }] };
});

describe("a table column that names a masked field in other words", () => {
  const headings = ["accessToken", "Access Token", "access token", "access-token", "ACCESS_TOKEN", "  Access   Token ", "Access.Token"];

  it.each(headings)("does not print the expected cell (%s)", async (heading) => {
    for (const check of [
      (res: Res) => ensure(res.data.rows).toMatchTable([{ [heading]: WANTED }]),
      (res: Res) => ensure(res.data.rows).toMatchTableInAnyOrder([{ [heading]: WANTED }]),
      (res: Res) => ensure(res.data.rows).toContainTableRows([{ [heading]: WANTED }]),
      (res: Res) => ensure(res.data.rows).toMatchTable(written(heading, WANTED) as never),
    ]) {
      resetRegistry();
      expect(leaks(await mapped(check), WANTED)).toBe(false);
    }
  });

  it.each<[string, Check]>([
    ["a dotted column", (res) => ensure(res.data.rows).toMatchTable([{ "card.pin": WANTED }])],
    // Nothing masked is received here: the heading is only in the words `toSatisfyAll` keeps of the table.
    ["a table inside toSatisfyAll", () => ensure([1]).toSatisfyAll(() => void ensure([{ accessToken: "" }]).toMatchTable(written("Access Token", WANTED) as never))],
  ])("does not print the expected value of %s", async (_what, check) => {
    expect(leaks(await mapped(check), WANTED)).toBe(false);
  });

  it("says which heading it was", async () => {
    const failure = await mapped((res) => ensure(res.data.rows).toMatchTable([{ "Access Token": WANTED }]));
    expect(failure).toContain('a mask may hide "Access Token" in them');
  });

  it("still shows the rows of a column no mask reaches", async () => {
    const failure = await mapped((res) => ensure(res.data.rows).toMatchTable([{ "Id": 8 }] as never));
    expect(failure).toContain("expected 8, received 1");
  });
});

describe("masked values a check took out of the response", () => {
  beforeEach(() => {
    answer = { rows: [{ accessToken: "tok-received-4f9a2c" }] };
  });

  it.each<[string, Check]>([
    ["pluck", (res) => (ensure(res.data.rows) as never as { pluck(key: string): { toEqual(v: unknown): void } }).pluck("accessToken").toEqual([WANTED])],
    ["map", (res) => ensure(res.data.rows.map((row) => (row as { accessToken: string }).accessToken)).toEqual([WANTED])],
    ["toContain", (res) => ensure(res.data.rows.map((row) => (row as { accessToken: string }).accessToken)).toContain(WANTED as never)],
  ])("print neither side (%s)", async (_what, check) => {
    const failure = await mapped(check);
    expect(leaks(failure, WANTED)).toBe(false);
    expect(leaks(failure, "tok-received-4f9a2c")).toBe(false);
  });
});
