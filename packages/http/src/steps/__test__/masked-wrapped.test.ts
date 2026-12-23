import * as assertions from "@autometa/assertions";
import { defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import { leaks } from "../../__test__/leaks";
import { HTTPResponse } from "../../http-response";
import { clientMaskLayers, Masking } from "../../masking";
import { httpClient } from "../../runner";
import type { HTTPTransport } from "../../transport";
import { defineHttpSteps } from "../index";
import { failureWords } from "../held-failures";
import { maskedCheckFailure } from "../masked-comparison";
import { runFeature } from "./run-feature";

/* A failure that holds another is masked all the way down, and keeps what it says of itself. */

const { ensure, is, EnsureError, EventuallyError, MatcherDefinitionError, UnawaitedAssertionError } = assertions;

const WANTED = "tok-expected-77b1e0";
const RECEIVED = "tok-received-4f9a2c";

let answer: unknown = {};

const transport = {
  async send() {
    return { status: 200, statusText: "OK", headers: { "content-type": "application/json" }, data: answer };
  },
} as unknown as HTTPTransport;

type Res = HTTPResponse<{ id: number; user: Record<string, unknown>; items: object[] }>;
type Check = (res: Res) => unknown;

async function mapped(check: Check): Promise<string> {
  const pack = defineHttpSteps("orders", {
    responses: { placed: "order answer" },
    actions: { "an order is placed": { request: "POST /orders", storeAs: "placed" } },
    checks: { "the order is right": { response: "placed", check } },
  } as never);
  const root = defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://shop.test", mask: { fields: ["**.token"] } }) };
    },
    use: [pack],
  } as never) as unknown as AnyNode;
  const [failure = ""] = await runFeature(
    root,
    "Feature: Wrapped\n  Scenario: wrapped\n    When an order is placed\n    Then the order is right\n"
  );
  expect(failure).toContain("custom check failed");
  return failure;
}

const TWICE = { attempts: 2, interval: 0 };
const wanted = { user: { name: "maya", token: WANTED } };
const inner = (res: Res): void => void ensure(res.data).toEqual(wanted);
const thrownBy = (run: () => unknown): Error => {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a failure");
};

beforeEach(() => {
  resetRegistry();
  answer = { id: 7, user: { name: "maya" }, items: [{ id: 1 }] };
});

describe("a failure that holds another, in a custom check", () => {
  it.each<[string, Check, string]>([
    ["ensure.eventually", (res) => ensure.eventually(() => res.data, TWICE).toEqual(wanted), "after 2 attempts"],
    ["ensure.eventually negated", (res) => ensure.eventually(() => res.data, TWICE).not.toMatchObject({ user: { name: "maya", token: is.absent() } }), "after 2 attempts"],
    ["a producer that fails an assertion", (res) => ensure.eventually(() => inner(res), TWICE).toBe(1), "Last attempt threw: EnsureError"],
    ["a producer that fails an ensure.all", (res) => ensure.eventually(() => ensure.all(() => inner(res)), TWICE).toBe(1), "Last attempt threw: EnsureAggregateError"],
    ["a producer that fails an eventually", (res) => ensure.eventually(() => ensure.eventually(() => res.data, TWICE).toEqual(wanted), TWICE).toBe(1), "Last attempt threw: EventuallyError"],
    ["a producer that wraps a failure as a cause", (res) => ensure.eventually(() => { const held = thrownBy(() => inner(res)); throw new Error(`while reading: ${held.message}`, { cause: held }); }, TWICE).toBe(1), "while reading"],
    ["an eventually in an ensure.all", (res) => ensure.all(async () => void (await ensure.eventually(() => res.data, { ...TWICE, label: "the order" }).toEqual(wanted))), "toEqual [the order]"],
    ["not.toThrow", (res) => ensure(() => inner(res)).not.toThrow(), "toThrow"],
    ["toThrow of another message", (res) => ensure(() => inner(res)).toThrow("nothing of the sort"), "toThrow"],
    ["resolves of a rejection", async (res) => ensure(async () => inner(res)).resolves.toBe(1), "resolves"],
    ["rejects.toThrow of another message", async (res) => ensure(async () => inner(res)).rejects.toThrow("nothing of the sort"), "rejects"],
    ["a list that holds a failure", (res) => ensure([thrownBy(() => inner(res))]).toEqual([]), "toEqual"],
    ["toSatisfyAll", (res) => ensure(res.data.items).toSatisfyAll((item) => item.toEqual({ id: 1, token: WANTED })), "1 of 1 element"],
    ["toSatisfyAll of a property", (res) => ensure(res.data.items).toSatisfyAll((item) => item.toHaveProperty("token", WANTED)), "toSatisfyAll"],
    ["toSatisfyAll of a matcher", (res) => ensure(res.data.items).toSatisfyAll(is.objectContaining({ token: WANTED })), "toSatisfyAll"],
    ["toSatisfyAny", (res) => ensure(res.data.items).toSatisfyAny((item) => item.toEqual({ token: WANTED })), "toSatisfyAny"],
    ["a cause", (res) => { const held = thrownBy(() => inner(res)); throw new Error(`while checking: ${held.message}`, { cause: held }); }, "while checking"],
    ["a thrown error whose cause is a failure", (res) => ensure(() => { throw new Error("outer", { cause: thrownBy(() => inner(res)) }); }).not.toThrow(), "What was compared holds another failure"],
    ["an AggregateError", (res) => { const held = thrownBy(() => inner(res)); throw new AggregateError([held], `both:\n${held.message}`); }, "both"],
  ])("is masked and keeps its own words (%s)", async (_what, check, own) => {
    const failure = await mapped(check);
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain(own);
  });

  it("shows the masked difference under the polling summary", async () => {
    const failure = await mapped((res) => ensure.eventually(() => res.data, TWICE).toEqual({ ...wanted, id: 8 }));
    expect(failure).toContain("ensure.eventually: toEqual did not pass after 2 attempts");
    expect(failure).toContain('"token": "‹masked›"');
    expect(failure).toMatch(/-\s+"id": 8/);
  });

  it("keeps a failure with nothing masked in it as it was", async () => {
    const failure = await mapped((res) => ensure.eventually(() => res.data, TWICE).toMatchObject({ id: 8 }));
    expect(failure).toContain("Last value: ");
    expect(failure).toContain("The matcher failed on it with:");
    expect(failure).not.toContain("‹masked›");
  });

  it.each<[string, Check]>([
    ["a value the producer built", (res) => ensure.eventually(() => ({ id: res.data.id, token: RECEIVED }), TWICE).toEqual({ id: 8 })],
    ["a response the producer asked again", (res) => ensure.eventually(() => Object.assign(HTTPResponse.fromRaw(res), { data: { token: RECEIVED } }), TWICE).toMatchObject({ status: 201 })],
    ["a value built in the check", () => ensure({ id: 7, token: RECEIVED }).toEqual({ id: 8 })],
    ["a value another matcher compared", () => ensure({ token: RECEIVED }).toBeNull()],
  ])("does not print what a mask names in %s", async (_what, check) => {
    expect(leaks(await mapped(check), RECEIVED)).toBe(false);
  });

  it("masks a failure left un-awaited, and the one the step failed with", () => {
    const toHaveToken = `expect(received).toHaveToken({ token: '${WANTED}' })`;
    const error = new UnawaitedAssertionError([{ matcher: "eventually.toHaveToken", state: "failed", failure: toHaveToken }], {
      cause: new EnsureError({ matcher: "toHaveToken", message: toHaveToken }),
    });
    const failure = masked(error);
    expect(leaks(failure, WANTED)).toBe(false);
    expect(failure).toContain("un-awaited assertion 'eventually.toHaveToken'");
    expect(failure).toContain("The step also failed with");
  });

  it.each<[string, () => unknown]>([
    ["something that is no error", () => { throw "out of beans"; }],
    ["an error with nothing to mask", () => { throw new RangeError("out of beans"); }],
  ])("keeps a poll whose producer threw %s as it was", async (_what, producer) => {
    const failure = await mapped(() => ensure.eventually(producer, TWICE).toBe(1));
    expect(failure).toContain("Last attempt threw: ");
    expect(failure).toContain("out of beans");
  });

  it("keeps a poll that never asked its producer as it was", () => {
    const error = new EventuallyError({ matcher: "toBe", negated: false, attempts: 0, elapsedMs: 0, reason: "timeout", timeoutMs: 1, last: { kind: "none" } });
    expect(masked(error)).toBe(error.message);
  });

  it("keeps the failure where writing it again throws", () => {
    const error = new EnsureError({ matcher: "toBe", message: "a failed check" });
    const broken = (): never => {
      throw new Error("the writer broke");
    };
    const writers = { matcher: broken, words: (text: string) => `less: ${text}`, names: () => false, value: broken };
    expect(failureWords(error, writers)).toBe(`less: ${error.message}`);
    expect(failureWords(error, { ...writers, words: broken })).toBe(error.message);
  });

  it("ends on a failure that holds itself", () => {
    const error = new Error("round and round") as Error & { cause?: unknown };
    error.cause = error;
    expect(masked(error)).toBe("round and round");
  });
});

const masking = new Masking(clientMaskLayers({ fields: ["**.token"] }));
const masked = (error: unknown): string => maskedCheckFailure(error, () => ({ readable: [], headers: [] }), masking);

describe("every error class the assertion library exports", () => {
  const held = (): assertions.EnsureError => thrownBy(() => ensure({ id: 1 }).toEqual(wanted)) as assertions.EnsureError;

  // One failure of each class, holding one that expected a masked value wherever the class can hold another.
  const samples: Record<string, () => Error | Promise<Error>> = {
    EnsureError: held,
    EventuallyError: () =>
      ensure.eventually(() => ({ id: 1 }), TWICE).toEqual(wanted).then(
        () => new Error("passed"),
        (error: Error) => error
      ),
    EnsureAggregateError: () => thrownBy(() => ensure.all(() => void ensure({ id: 1 }).toEqual(wanted))),
    UnawaitedAssertionError: () => new UnawaitedAssertionError([{ matcher: "resolves.toEqual", state: "pending" }], { cause: held() }),
    MatcherDefinitionError: () => new MatcherDefinitionError("toBeSignedIn", "it is not a function"),
  };

  const exported = Object.entries(assertions as Record<string, unknown>)
    .filter(([, value]) => typeof value === "function" && (value as { prototype?: unknown }).prototype instanceof Error)
    .map(([name]) => name);

  it("has a sample here: a new class needs one, and masking of whatever it holds", () => {
    expect(Object.keys(samples).sort()).toEqual([...exported].sort());
  });

  it.each(Object.keys(samples))("is masked (%s)", async (name) => {
    const error = await (samples[name] as () => Error | Promise<Error>)();
    expect(error).toBeInstanceOf((assertions as Record<string, unknown>)[name]);
    expect(leaks(masked(error), WANTED)).toBe(false);
  });
});
