/**
 * The worked matchers of the docs page "Compose a domain matcher": `domain-matchers/` is the code the page shows (checked by
 * `scripts/doc-snippets.ts`), and this runs it through a node's `ensure` and holds the page's failure output to what is thrown.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { assertionChecks, ensure as plainEnsure, type EnsureError } from "@autometa/autometa";
import { createTreeEnvironment, getRegistry, readNode, type HookRegistration, type NodeMeta, type StepRegistration } from "@autometa/suite-tree";
import { runInStepScope } from "@autometa/executor";
import { describe, expect, it } from "vitest";

import type { Stock } from "./domain-matchers/in-stock";
import { root } from "./domain-matchers/suite";

/* eslint-disable @typescript-eslint/no-explicit-any */

const PAGE = readFileSync(join(__dirname, "../../../../documentation/website/docs/how-to/assertions/domain-matchers.md"), "utf8").replace(/\r\n/g, "\n");

/** Runs a step on the node, the way the executor does, and returns what it threw. */
const failureOf = async (body: (ensure: any) => unknown): Promise<EnsureError> => {
  const text = `a check ${getRegistry().registrations.length}`;
  root.Given(text, (({ ensure }: { ensure: unknown }) => body(ensure)) as never);
  const registrations = getRegistry().registrations;
  const meta = readNode(root) as NodeMeta;
  const { steps } = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/orders.feature" },
    node: meta.path,
    chain: [meta],
    steps: registrations.filter((entry) => entry.kind === "step") as StepRegistration[],
    hooks: registrations.filter((entry) => entry.kind === "hook") as HookRegistration[],
  }) as unknown as { steps: { handler: (world: unknown) => unknown }[] };
  try {
    await runInStepScope(async () => steps[steps.length - 1]?.handler({}));
  } catch (error) {
    return error as EnsureError;
  }
  throw new Error("expected a failure");
};

const reply = (status: number, code: string) => ({ status, headers: {}, data: { code } });
const order = { id: "o-1", status: "paid", lines: [{ drink: "Latte", quantity: 1 }] };
const wanted = [{ drink: "Latte", quantity: 2 }];

const afterCall = (error: Error): string => error.message.slice(error.message.indexOf("\n") + 1);
const builtInFailure = (): Error => {
  try {
    plainEnsure(order.lines, { label: "lines" }).toMatchTable(wanted);
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected a failure");
};

describe("the docs' domain matchers", () => {
  it("give the same table diff as the built-in toMatchTable", async () => {
    const error = await failureOf((ensure) => ensure(order).toBePaidFor(wanted));
    expect(afterCall(error)).toBe(afterCall(builtInFailure()));
    expect(error.matcher).toBe("toBePaidFor");
    expect(error.actual).toBeUndefined();
  });

  it.each([
    ["the refusal's status", (ensure: any) => ensure(reply(201, "out_of_stock")).toBeRefusedWith(409, "out_of_stock")],
    ["the refusal's code", (ensure: any) => ensure(reply(409, "closed")).toBeRefusedWith(409, "out_of_stock")],
    ["a negated refusal", (ensure: any) => ensure(reply(409, "closed")).not.toBeRefusedWith(409, "closed")],
    ["an order that is not paid", (ensure: any) => ensure({ ...order, status: "open" }).toBePaidFor(wanted)],
    ["the order's lines", (ensure: any) => ensure(order).toBePaidFor(wanted)],
  ])("print on the page what a failure says: %s", async (_name, body) => {
    const error = await failureOf(body);
    expect(PAGE).toContain(`\`\`\`text\n${error.message}\n\`\`\``);
  });

  it("pass when every part passes, and under .not when any part fails", async () => {
    await expect(
      failureOf((ensure) => {
        ensure(reply(409, "closed")).toBeRefusedWith(409, "closed");
        ensure(reply(201, "closed")).not.toBeRefusedWith(409, "closed");
        ensure(order).toBePaidFor([{ drink: "Latte", quantity: 1 }]);
      })
    ).rejects.toThrow("expected a failure");
    expect(assertionChecks.toEqual(1, 1).pass).toBe(true);
  });

  it("await an asynchronous matcher, and one composed from it, at their lines", async () => {
    const stock: Stock = { countOf: async (drink) => (drink === "Latte" ? 3 : 0) };
    const ran: string[] = [];

    const error = await failureOf(async (ensure) => {
      await ensure("Latte").toBeInStock(stock);
      await ensure({ drink: "Latte" }).toBeMakeable(stock);
      ran.push("passed");
      await ensure({ drink: "Mocha" }).toBeMakeable(stock);
      ran.push("not reached");
    });

    expect(ran).toEqual(["passed"]);
    expect(error.matcher).toBe("toBeMakeable");
    expect(PAGE).toContain(`\`\`\`text\n${error.message}\n\`\`\``);
  });
});
