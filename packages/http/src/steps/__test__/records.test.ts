import { createTreeEnvironment, defineSuite, getRegistry, readNode, resetRegistry, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

// The real executor, imported from source on purpose: a record takes the path an attachment takes.
import { createAttachmentScope } from "../../../../executor/src/attachments";
import { runInStepScope } from "../../../../executor/src/step-scope";
import { registerSecrets } from "../../../../env/src/redact";
import { registerTestListener } from "../../../../events/src/listener";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { StatusCode } from "../../types";
import { defineHttpSteps, httpSteps } from "../index";

interface Row {
  matcher: string;
  label?: string;
  mode: string;
  passed: boolean;
  expected?: string;
  compared?: { actual?: string };
  withheld?: boolean;
  masked?: boolean;
  failure?: { message: string; expected?: unknown; actual?: unknown };
}

const attached: Row[] = [];

beforeAll(() => {
  registerTestListener({
    onAttachment: ({ event }) => {
      if (event.mediaType === "application/vnd.autometa.assertion+json") {
        attached.push(JSON.parse(event.body) as Row);
      }
    },
  });
  registerSecrets({ TILL_PIN: "correct-horse-battery" });
});

beforeEach(() => {
  resetRegistry();
});

const transport: HTTPTransport = {
  async send<_TRequest, TResponse>() {
    return {
      status: 201 as StatusCode,
      statusText: "Created",
      headers: { "content-type": "application/json", "set-cookie": "session=hunter-cookie", "x-till": "correct-horse-battery" },
      data: { drink: "latte", password: "hunter-pass" },
    } as HTTPTransportResponse<TResponse>;
  },
};

const orders = defineHttpSteps("orders", {
  responses: { order: "the order" },
  actions: { "I place an order": { request: "POST /orders", storeAs: "order" } },
  checks: {
    "the order is JSON": { response: "order", status: 201, header: { "content-type": "application/json" } },
    "the order has no cookie to show": { response: "order", header: { "set-cookie": "session=hunter-cookie" } },
    "the order matches": { response: "order", matches: { drink: "latte", password: "hunter-pass" } },
    "the order matches another password": { response: "order", matches: { drink: "latte", password: "hunter-other" } },
    "the order contains a latte": { response: "order", contains: { drink: "latte" } },
    "the order contains a mocha": { response: "order", contains: { drink: "mocha" } },
    "the order is checked by hand": {
      response: "order",
      check: (res, { ensure }) => ensure((res.data as { drink: string }).drink).toBe("latte"),
    },
  },
});

function steps() {
  const root = defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://cafe.test", mask: { fields: ["**.password"] } }) };
    },
  });
  const node = root.group("orders", { use: [httpSteps, orders] });
  const meta = readNode(node) as NodeMeta;
  const chainOf = (each: NodeMeta): NodeMeta[] => (each.parent ? [...chainOf(each.parent), each] : [each]);
  const chain = chainOf(meta);
  const registrations = getRegistry().registrations.filter((entry) => chain.some((m) => m.path === entry.node));
  const env = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain,
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as { steps: readonly { expression: string; handler: (world: unknown, ...args: unknown[]) => Promise<void> }[] };
  return (expression: string) => {
    const found = [...env.steps].reverse().find((each) => each.expression === expression);
    if (!found) {
      throw new Error(`Missing step "${expression}"`);
    }
    return found;
  };
}

/** The records of one step, and what it ended with. */
async function step(run: () => Promise<unknown>): Promise<{ rows: Row[]; error: unknown; json: string }> {
  attached.length = 0;
  const scope = createAttachmentScope({ pickle: { feature: {}, scenario: {} } as never, step: { id: "s" } as never });
  let error: unknown;
  try {
    await runInStepScope(() => scope.run(run));
  } catch (caught) {
    error = caught;
  }
  return { rows: [...attached], error, json: JSON.stringify(attached) };
}

async function ordered(): Promise<(expression: string, ...args: unknown[]) => Promise<{ rows: Row[]; error: unknown; json: string }>> {
  const byExpr = steps();
  const raw = {};
  await byExpr("I place an order").handler(raw);
  await byExpr("I POST {word}").handler(raw, "/orders");
  return (expression, ...args) => step(() => byExpr(expression).handler(raw, ...args));
}

describe("the record of a mapped check", () => {
  it("names what it checked and holds the values when no mask applies", async () => {
    const run = await ordered();
    const { rows } = await run("the order is JSON");
    expect(rows).toEqual([
      { version: 1, matcher: "status", label: "status of the order", mode: "hard", passed: true, expected: "201" },
      {
        version: 1,
        matcher: "header",
        label: 'header "content-type" of the order',
        mode: "hard",
        passed: true,
        expected: "'application/json'",
        compared: { actual: "'application/json'" },
      },
    ]);
  });

  it("holds what was received where a body check passes or fails", async () => {
    const run = await ordered();
    const passed = await run("the order contains a latte");
    expect(passed.rows).toMatchObject([{ matcher: "body", label: "body of the order", passed: true, expected: "at least { drink: 'latte' }" }]);
    expect(passed.rows[0]?.compared?.actual).toContain("latte");

    const failed = await run("the order contains a mocha");
    expect(failed.rows).toMatchObject([
      { matcher: "body", passed: false, failure: { expected: { drink: "mocha" }, actual: { drink: "latte" } } },
    ]);
    expect(failed.rows[0]?.failure?.message).toContain("mocha");
  });

  it("shows the mask of a masked field, never its value", async () => {
    const run = await ordered();
    for (const expression of ["the order matches", "the order matches another password"]) {
      const { rows, json } = await run(expression);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ matcher: "body", masked: true });
      expect(rows[0]?.withheld).toBeUndefined();
      expect(json).toContain("‹masked›");
      expect(json).toContain("latte");
      expect(json).not.toContain("hunter-pass");
      expect(json).not.toContain("hunter-other");
    }
  });

  it("shows the mask of a masked header and of a secret", async () => {
    const run = await ordered();
    const cookie = await run("the order has no cookie to show");
    expect(cookie.rows).toMatchObject([{ matcher: "header", passed: true, masked: true }]);
    expect(cookie.json).not.toContain("hunter-cookie");

    const pin = await run("the response header {string} is {string}", "x-till", "wrong");
    expect(pin.rows).toMatchObject([{ matcher: "header", label: 'header "x-till" of the response', passed: false, masked: true }]);
    expect(pin.json).not.toContain("correct-horse-battery");
  });

  it("withholds the values of an escape check", async () => {
    const run = await ordered();
    const { rows, json } = await run("the order is checked by hand");
    expect(rows).toMatchObject([{ matcher: "toBe", withheld: true, passed: true }]);
    expect(json).not.toContain("latte");
  });
});

describe("the record of a built-in step", () => {
  it("names the response and holds the header compared", async () => {
    const run = await ordered();
    const status = await run("the status is {int}", 201);
    expect(status.rows).toMatchObject([{ matcher: "status", label: "status of the response", expected: "201" }]);
    const header = await run("the response header {string} is {string}", "Content-Type", "application/json");
    expect(header.rows).toMatchObject([
      { matcher: "header", label: 'header "content-type" of the response', passed: true, compared: { actual: "'application/json'" } },
    ]);
  });
});
