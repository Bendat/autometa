import { defineParameterType, defineSuite, resetRegistry, type AnyNode } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it } from "vitest";

import { httpClient } from "../../runner";
import type { HTTPTransport } from "../../transport";
import { defineHttpSteps } from "../index";
import { parseStepTable } from "../tables";
import { runFeature } from "./run-feature";

/* A mapped table's column type with `resolve`: its fixtures are ready for it, and it is not called once its step ended. */

const later = (milliseconds: number) => new Promise<void>((done) => setTimeout(done, milliseconds));

const sent: unknown[] = [];
const transport = {
  async send(request: { data?: unknown; body?: unknown }) {
    sent.push(request.data ?? request.body);
    return { status: 200, statusText: "OK", headers: { "content-type": "application/json" }, data: { who: 7 } };
  },
} as unknown as HTTPTransport;

const member = (transformer: (text: string) => unknown, resolve: (text: string, world: { app: { members: Map<string, number> } }) => unknown) =>
  defineParameterType({ name: "member", regexp: /[A-Z]\w+/, transformer: transformer as (text: string) => string, resolve });

const suite = (type: unknown): AnyNode => {
  const pack = defineHttpSteps("orders", {
    responses: { placed: "order answer" },
    actions: { "an order is placed": { request: "POST /orders", storeAs: "placed", table: { types: { who: "member" } } } },
    checks: { "the order is theirs": { response: "placed", table: { types: { who: "member" } }, matches: "#(table)" } },
  } as never);
  return defineSuite({
    fixtures: () => ({
      http: httpClient({ transport, baseUrl: "https://shop.test" }),
      members: async () => new Map([["Johnny", 7]]),
    }),
    parameterTypes: [type],
    use: [pack],
  } as never) as unknown as AnyNode;
};

const run = (root: AnyNode, ...steps: string[]) => runFeature(root, `Feature: F\n  Scenario: S\n${steps.map((step) => `    ${step}\n`).join("")}`);
const table = "      | who | Johnny |";

beforeEach(() => {
  resetRegistry();
  sent.length = 0;
});

describe("a mapped table's column type whose resolve reads an async fixture", () => {
  const byName = () => member((name) => name, (name, world) => world.app.members.get(name));

  it("is ready for an action's table", async () => {
    expect(await run(suite(byName()), "When an order is placed", table)).toEqual([]);
    expect(sent).toEqual([{ who: 7 }]);
  });

  it("is ready for a check's table", async () => {
    expect(await run(suite(byName()), "When an order is placed", table, "Then the order is theirs", table)).toEqual([]);
  });
});

describe("a table read whose step ended", () => {
  // A mapped step has no timeout of its own, so the read is given a world whose signal the test aborts.
  const read = (types: Record<string, unknown>[], signal: AbortSignal) =>
    parseStepTable([["who", "Johnny"]], {
      stepLabel: "an order is placed",
      config: { types: { who: "member" } },
      parameterTypes: types as never,
      world: { signal },
    }) as unknown;

  it("calls no resolve once the step ended while the transformer was still running", async () => {
    const calls: string[] = [];
    const ended = new AbortController();
    const slow = member(
      async (name) => (await later(20), name),
      (name) => calls.push(name)
    );
    const result = Promise.resolve(read([slow as never], ended.signal));
    ended.abort();

    await expect(result).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("calls no resolve when the step had ended before the table was read", async () => {
    const calls: string[] = [];
    const ended = new AbortController();
    ended.abort();
    const type = member((name) => name, (name) => calls.push(name));

    await expect((async () => read([type as never], ended.signal))()).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
