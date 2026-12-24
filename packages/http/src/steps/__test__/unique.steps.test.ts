import { clearRunIdentity, setRunIdentity } from "@autometa/env";
import { setStepDocstringInfo } from "@autometa/executor";
import {
  createTreeEnvironment,
  defineSuite,
  getRegistry,
  readNode,
  resetRegistry,
  type HookRegistration,
  type NodeMeta,
  type StepRegistration,
} from "@autometa/suite-tree";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HTTPRequest } from "../../http-request";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { HTTPAdditionalOptions, StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";

/**
 * `#(unique('order'))` in a request is the scenario's `unique.id('order')` (U1): the same value in a step's code and in a
 * mapping, in one scenario, and a new one in the next. Run on real suite-tree worlds.
 */

const chainOf = (meta: NodeMeta): NodeMeta[] => (meta.parent ? [...chainOf(meta.parent), meta] : [meta]);

type BuiltStep = { expression: string; keyword: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> };

function buildEnv(node: unknown): { steps: readonly BuiltStep[] } {
  const meta = readNode(node) as NodeMeta;
  const chain = chainOf(meta);
  const chainPaths = new Set(chain.map((m) => m.path));
  const registrations = getRegistry().registrations.filter((entry) => chainPaths.has(entry.node));
  return createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as { steps: readonly BuiltStep[] };
}

const stepByExpr = (steps: readonly BuiltStep[], expression: string): BuiltStep => {
  const found = [...steps].reverse().find((s) => s.expression === expression);
  if (!found) {
    throw new Error(`Missing step "${expression}"`);
  }
  return found;
};

function mockTransport(): { readonly transport: HTTPTransport; readonly requests: HTTPRequest<unknown>[] } {
  const requests: HTTPRequest<unknown>[] = [];
  return {
    requests,
    transport: {
      async send<TRequest, TResponse>(request: HTTPRequest<TRequest>, _options: HTTPAdditionalOptions<Record<string, unknown>>): Promise<HTTPTransportResponse<TResponse>> {
        requests.push(request as HTTPRequest<unknown>);
        return { status: 201 as StatusCode, statusText: "Created", headers: { "content-type": "application/json" }, data: { ticket: "ord_1" } } as HTTPTransportResponse<TResponse>;
      },
    },
  };
}

beforeEach(() => {
  resetRegistry();
  setRunIdentity({ id: "run0test0001", worker: 1 });
});
afterEach(() => clearRunIdentity());

describe("#(unique) in the technical steps", () => {
  it("is the value the scenario's code reads by the same name, and a new one in the next scenario", async () => {
    const { transport, requests } = mockTransport();
    const read: string[] = [];
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    root.Given("the order id", ({ unique }: { unique: { id(name?: string): string } }) => {
      read.push(unique.id("order"));
    });
    const { steps } = buildEnv(root);

    const send = async (raw: object): Promise<HTTPRequest<unknown> | undefined> => {
      await stepByExpr(steps, "the order id").handler(raw);
      setStepDocstringInfo(raw, { content: '{ "order": "#(unique(\'order\'))", "number": "#(uniqueInt(\'order\'))", "fresh": "#(unique)" }', mediaType: "json" });
      await stepByExpr(steps, "the request body is:").handler(raw);
      setStepDocstringInfo(raw, undefined);
      await stepByExpr(steps, "the header {string} is {string}").handler(raw, "x-order", "ord-#(unique('order'))");
      await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
      return requests.at(-1);
    };

    const first = await send({});
    const second = await send({});
    const firstBody = first?.data as { order: string; number: number; fresh: string };
    const secondBody = second?.data as { order: string; number: number; fresh: string };

    expect(firstBody.order).toBe(read[0]);
    expect(firstBody.order).toMatch(/^run0test0001-1-[0-9a-z]{9}-[0-9a-z]+$/u);
    expect(first?.headers["x-order"]).toBe(`ord-${read[0]}`);
    expect(Number.isInteger(firstBody.number)).toBe(true);
    expect(firstBody.number).toBeLessThan(2 ** 31);
    expect(firstBody.fresh).not.toBe(firstBody.order);

    expect(secondBody.order).toBe(read[1]);
    expect(secondBody.order).not.toBe(firstBody.order);
    expect(secondBody.number).not.toBe(firstBody.number);
  });

  it("refuses to save a response as unique or uniqueInt", async () => {
    const { transport } = mockTransport();
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [httpSteps],
    });
    const { steps } = buildEnv(root);
    for (const name of ["unique", "uniqueInt"]) {
      const raw = {};
      await stepByExpr(steps, "I POST {word}").handler(raw, "/orders");
      await expect(stepByExpr(steps, "I save the response as {string}").handler(raw, name)).rejects.toThrowError(/AM4502.*invalid slot alias.*Reserved names \(.*unique.*uniqueInt/u);
    }
  });
});

describe("#(unique) in a mapping", () => {
  it("is the same value the scenario's code reads by that name", async () => {
    const { transport, requests } = mockTransport();
    const read: string[] = [];
    const orders = defineHttpSteps("orders", {
      responses: { placed: "Place Order" },
      actions: {
        "I place an order": { request: "POST /orders", body: { reference: "#(unique('order'))", copy: "#(unique('order'))", table: "T-#(uniqueInt('table'))" }, storeAs: "placed" },
      },
    });
    const root = defineSuite({
      fixtures: () => ({ http: httpClient({ transport, baseUrl: "https://cafe.test" }) }),
      use: [orders],
    });
    root.Given("I read the order id", ({ unique }: { unique: { id(name?: string): string; int(name?: string): number } }) => {
      read.push(unique.id("order"), `T-${unique.int("table")}`);
    });
    const { steps } = buildEnv(root);
    const raw = {};
    await stepByExpr(steps, "I place an order").handler(raw);
    await stepByExpr(steps, "I read the order id").handler(raw);
    const body = requests[0]?.data as { reference: string; copy: string; table: string };
    expect(body.reference).toBe(read[0]);
    expect(body.copy).toBe(read[0]);
    expect(body.table).toBe(read[1]);
  });

  it("refuses a response, or an argument, named unique or uniqueInt, since the placeholder would shadow it", () => {
    expect(() => defineHttpSteps("bad-response", { responses: { unique: "Place Order" }, actions: { "I go": { request: "GET /a", storeAs: "unique" } } })).toThrowError(
      /AM4501.*responses\.unique.*built-in placeholder/u
    );
    expect(() =>
      defineHttpSteps("bad-arg", { responses: { r: "R" }, actions: { "I go to {word}": { request: "GET /a/{word}", args: ["uniqueInt"], storeAs: "r" } } })
    ).toThrowError(/AM4501.*argument "uniqueInt".*built-in placeholder/u);
  });
});
