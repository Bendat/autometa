import { createTreeEnvironment, defineSuite, getRegistry, readNode, resetRegistry, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

// The real executor, imported from source on purpose: a record takes the path an attachment takes.
import { createAttachmentScope } from "../../../../executor/src/attachments";
import { runInStepScope } from "../../../../executor/src/step-scope";
import { registerTestListener } from "../../../../events/src/listener";
import { httpClient } from "../../runner";
import type { HTTPTransport, HTTPTransportResponse } from "../../transport";
import type { StatusCode } from "../../types";
import { httpOutcomeSteps, httpSteps } from "../index";

interface Row {
  matcher: string;
  label?: string;
  mode: string;
  passed: boolean;
  expected?: string;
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
});

beforeEach(() => {
  resetRegistry();
});

const transport: HTTPTransport = {
  async send<_TRequest, TResponse>() {
    return { status: 201 as StatusCode, statusText: "Created", headers: {}, data: {} } as HTTPTransportResponse<TResponse>;
  },
};

function steps() {
  const root = defineSuite({
    fixtures() {
      return { http: httpClient({ transport, baseUrl: "https://cafe.test" }) };
    },
  });
  const node = root.group("orders", { use: [httpSteps, httpOutcomeSteps] });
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
async function step(run: () => Promise<unknown>): Promise<{ rows: Row[]; error: unknown }> {
  attached.length = 0;
  const scope = createAttachmentScope({ pickle: { feature: {}, scenario: {} } as never, step: { id: "s" } as never });
  let error: unknown;
  try {
    await runInStepScope(() => scope.run(run));
  } catch (caught) {
    error = caught;
  }
  return { rows: [...attached], error };
}

describe("the record of a status step", () => {
  it("says the status expected, passed or failed", async () => {
    const byExpr = steps();
    const raw = {};
    await byExpr("I POST {word}").handler(raw, "/orders");

    const passed = await step(() => byExpr("the status is {int}").handler(raw, 201));
    expect(passed.rows).toEqual([{ version: 1, matcher: "status", label: "status of the response", mode: "hard", passed: true, expected: "201" }]);

    const failed = await step(() => byExpr("the status is {int}").handler(raw, 200));
    expect(failed.error).toBeDefined();
    expect(failed.rows).toMatchObject([
      { matcher: "status", label: "status of the response", passed: false, expected: "200", failure: { message: "expected status 200 (OK), received 201 (Created)", expected: "200", actual: 201 } },
    ]);
  });

  it("is written for an outcome step too", async () => {
    const byExpr = steps();
    const raw = {};
    await byExpr("I POST {word}").handler(raw, "/orders");

    const { rows } = await step(() => byExpr("my {string} request succeeded").handler(raw, "the response"));
    expect(rows).toMatchObject([{ label: "status of the response", passed: true, expected: "2xx" }]);
  });
});
