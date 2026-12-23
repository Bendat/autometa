import { ensure, is } from "@autometa/assertions";
import { describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { Masking, clientMaskLayers, requestMaskLayers } from "../../masking";
import { expectedValues } from "../expected-net";
import { scrub } from "../masked-comparison";

/*
 * The last pass, alone: each failure here is the assertion's own unmasked words, so nothing but the pass keeps what was
 * expected out of them.
 */

const WANTED = "tok-expected-77b1e0";
const masking = new Masking(clientMaskLayers({ fields: ["**.token", "data.card.number"], headers: ["x-session-id"] }));

const thrown = async (check: () => unknown): Promise<Error> => {
  try {
    await check();
  } catch (error) {
    return error as Error;
  }
  throw new Error("the check passed");
};

const netted = async (check: () => unknown, mask: Masking = masking): Promise<{ raw: string; net: string }> => {
  const error = await thrown(check);
  return { raw: error.message, net: scrub(error.message, expectedValues(error, mask)) };
};

const base64 = Buffer.from(JSON.stringify({ token: WANTED })).toString("base64");

describe("what was expected under a key a mask could name", () => {
  it.each<[string, () => unknown]>([
    ["a regular expression sample", () => ensure({}).toEqual({ token: new RegExp(WANTED) })],
    ["a matcher sample", () => ensure({ token: 1 }).toEqual({ token: is.stringContaining(WANTED) })],
    ["a matcher around the object", () => ensure([]).toContainEqual(is.objectContaining({ token: WANTED }))],
    ["a list of matchers", () => ensure({ cards: [] }).toEqual({ cards: is.arrayContaining([{ token: WANTED }]) })],
    ["a missing parent", () => ensure({}).toMatchObject({ card: { token: WANTED } })],
    ["a missing parent of a property", () => ensure({}).toHaveProperty("card", { token: WANTED })],
    ["the property itself", () => ensure({}).toHaveProperty("card.token", WANTED)],
    ["a property given as keys", () => ensure({ card: {} }).toHaveProperty(["card", "token"], WANTED)],
    ["a table column", () => ensure([{ token: "shown" }]).toMatchTable([{ token: WANTED }])],
    ["a table heading written as words", () => ensure([{ accessToken: "x" }]).toMatchTable([{ "Access Token": WANTED }])],
    ["a polled check", () => ensure.eventually(() => ({}), { timeout: 10, interval: 5 }).toEqual({ token: WANTED })],
    ["gathered checks", () => ensure.all(() => void ensure({}).toEqual({ token: WANTED }))],
    ["an error holding a failure", async () => {
      const inner = await thrown(() => ensure({}).toEqual({ token: WANTED }));
      throw new Error(`while paying: ${inner.message}`, { cause: inner });
    }],
    ["base64 of JSON", () => ensure({}).toEqual({ data: base64 })],
  ])("is taken out of the words (%s)", async (what, check) => {
    const mask = new Masking(clientMaskLayers({ fields: ["**.token", "**.accessToken"] }));
    const { raw, net } = await netted(check, mask);
    const value = what === "base64 of JSON" ? base64 : WANTED;
    expect(leaks(raw, value)).toBe(true);
    expect(leaks(net, value)).toBe(false);
  });

  it.each<[string, () => unknown, string | number]>([
    ["a field under a root anchored mask, seen from inside the body", () => ensure({}).toEqual({ number: 41112222 }), 41112222],
    ["a field under a root anchored mask, seen from the response", () => ensure({}).toEqual({ data: { card: { number: WANTED } } }), WANTED],
    ["a masked header", () => ensure({}).toMatchObject({ "x-session-id": WANTED }), WANTED],
    ["a masked header of a response", () => ensure({}).toMatchObject({ headers: { "X-Session-Id": WANTED } }), WANTED],
  ])("is taken out wherever it may stand (%s)", async (_what, check, value) => {
    const { raw, net } = await netted(check);
    expect(raw).toContain(String(value));
    expect(net).not.toContain(String(value));
  });

  it.each<[string, () => unknown]>([
    ["a key no mask names", () => ensure({ note: "plain-note" }).toEqual({ note: "extra-shot" })],
    ["a key another anchor rules out", () => ensure({}).toEqual({ phone: { number: "extra-shot" } })],
    ["a value beside a masked one", () => ensure({}).toEqual({ token: WANTED, note: "extra-shot" })],
    ["a header name lower in a body", () => ensure({}).toEqual({ "x-session-id": { note: "extra-shot" } })],
    ["a property no mask names", () => ensure({}).toHaveProperty("order.note", "extra-shot")],
    ["a table column no mask names", () => ensure([]).toMatchTable([{ note: "extra-shot" }])],
  ])("leaves what no mask could name (%s)", async (_what, check) => {
    expect((await netted(check)).net).toContain("extra-shot");
  });

  it("takes every key for one a mask that ends in a wildcard could reach", async () => {
    const wild = new Masking(clientMaskLayers({ fields: ["data.card.*"] }));
    const { net } = await netted(() => ensure({}).toEqual({ note: "extra-shot" }), wild);
    expect(net).not.toContain("extra-shot");
  });

  it("leaves a field that a later scope shows again", async () => {
    const shown = new Masking([...clientMaskLayers({ fields: ["**.token"] }), ...requestMaskLayers({ reveal: { fields: ["**.token"] } })]);
    const { net } = await netted(() => ensure({}).toEqual({ token: WANTED }), shown);
    expect(net).toContain(WANTED);
  });

  it("changes nothing where there is nothing to take out", async () => {
    const { raw, net } = await netted(() => ensure({ status: "open" }).toEqual({ status: "paid" }));
    expect(net).toBe(raw);
  });

  it.each<[string, unknown, string]>([
    ["a Map", new Map([["token", WANTED]]), WANTED],
    ["a Set", { token: new Set([WANTED]) }, WANTED],
    ["a date", { token: new Date("2001-02-03T04:05:06.000Z") }, "2001-02-03T04:05:06.000Z"],
    ["a big integer", { token: 900719925474099312n }, "900719925474099312"],
    ["an object that writes itself", { token: { toJSON: () => WANTED } }, WANTED],
    ["a class instance", new (class Card { token = WANTED; })(), WANTED],
  ])("finds what %s holds", (_what, value, expected) => {
    expect(expectedValues(undefined, masking, [{ keys: [], value }])).toContainEqual(expect.objectContaining({ value: expected }));
  });

  it("reads a table cell written as JSON", async () => {
    const { net } = await netted(() => ensure([]).toContainTableRows([{ card: JSON.stringify({ token: WANTED }) }]));
    expect(leaks(net, WANTED)).toBe(false);
  });

  it("finds nothing in what is no value of its own", () => {
    expect(expectedValues("thrown words", masking, [{ keys: ["token"], value: new Date("never") }])).toEqual([]);
    expect(expectedValues(undefined, masking, [{ keys: ["data"], value: Buffer.from("plain").toString("base64") }])).toEqual([]);
  });

  it("walks a value that holds itself", () => {
    const loop: Record<string, unknown> = { token: WANTED };
    loop["self"] = loop;
    expect(expectedValues(undefined, masking, [{ keys: [], value: loop }])).toEqual([{ path: "$.token", value: WANTED }]);
  });
});
