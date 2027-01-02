import { EnsureError, is } from "@autometa/assertions";
import { ASSERTION_SCHEMA } from "@autometa/messages";
import { defineSuite, resetRegistry } from "@autometa/suite-tree";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { button, by, component, defineRoles, list, locatorMatchers, on, page, participants, text, type Participant, type ParticipantsOptions } from "../ui";
import { create, fakeBrowser, fakeWorld } from "./fake-browser";
import { fakePage } from "./fake-page";
import { runStep } from "./tree-step";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What the locator matchers ask of Playwright's `expect`, and what they record, with `expect` replaced by one that notes
 * each call. The waiting itself is Playwright's and is tested in a browser (`integration/matchers.test.ts`).
 */
const playwright = vi.hoisted(() => ({ calls: [] as unknown[][], fail: undefined as unknown }));

vi.mock("@playwright/test", () => {
  const assertion = (negated: boolean): any =>
    new Proxy(
      {},
      {
        get: (_, name: string) =>
          name === "not"
            ? assertion(true)
            : async (...args: unknown[]) => {
                playwright.calls.push([negated ? `not.${name}` : name, ...args]);
                if (playwright.fail) throw playwright.fail;
              },
      }
    );
  const expect = Object.assign(() => assertion(false), { poll: () => assertion(false) });
  return { expect };
});

const Status = component("status", {});
const OrderPage = page("order", "/orders/:id", {
  status: text(by.role("status")),
  pay: button(by.role("button", { name: "Pay" })),
  lines: list(Status, by.role("listitem")),
});

const node = () => defineSuite({ assertions: { matchers: { ...locatorMatchers } } }) as any;

beforeEach(() => {
  resetRegistry();
  playwright.calls.length = 0;
  playwright.fail = undefined;
});

const browser = () => on(fakePage().page, OrderPage);

describe("a delegated matcher", () => {
  it("asks Playwright the same question, and leaves the timeout to it", async () => {
    const { error } = await runStep(node(), async ({ ensure }) => {
      const order = browser();
      await ensure(order.status).toBeVisible().toBeHidden().toBeEnabled().toBeDisabled().toBeChecked();
      await ensure(order.status).toHaveText("Ready").toContainText(/read/i).toHaveValue("x");
      await ensure(order.lines).toHaveCount(2);
      await ensure(order.status).toHaveAttribute("title").toHaveAttribute("lang", "en");
      await ensure(order).toHaveURL(/orders/).toHaveTitle("Your order");
    });
    expect(error).toBeUndefined();
    expect(playwright.calls).toEqual([
      ["toBeVisible", {}],
      ["toBeHidden", {}],
      ["toBeEnabled", {}],
      ["toBeDisabled", {}],
      ["toBeChecked", {}],
      ["toHaveText", "Ready", {}],
      ["toContainText", /read/i, {}],
      ["toHaveValue", "x", {}],
      ["toHaveCount", 2, {}],
      ["toHaveAttribute", "title", {}],
      ["toHaveAttribute", "lang", "en", {}],
      ["toHaveURL", /orders/, {}],
      ["toHaveTitle", "Your order", {}],
    ]);
  });

  it("gives `within` to Playwright as its timeout, reads 0 as one look, and negates with Playwright's `.not`", async () => {
    await runStep(node(), async ({ ensure }) => {
      const { status } = browser();
      await ensure(status).not.toBeVisible({ within: "2s" });
      await ensure(status).toHaveAttribute("title", { within: 0 });
    });
    expect(playwright.calls).toEqual([
      ["not.toBeVisible", { timeout: 2000 }],
      ["toHaveAttribute", "title", { timeout: 1 }],
    ]);
  });

  it("refuses a `within` that is not a duration", async () => {
    const { error } = await runStep(node(), async ({ ensure }) => {
      await ensure(browser().status).toBeVisible({ within: "2sec" as never });
    });
    expect(error.message).toContain('within "2sec" is not a duration');
  });

  it("maps `is.stringContaining` and `is.stringMatching` to Playwright's own", async () => {
    const { rows } = await runStep(node(), async ({ ensure }) => {
      const { status } = browser();
      await ensure(status).toHaveText(is.stringContaining("ead"));
      await ensure(status).toHaveText(is.stringMatching(/^Rea/));
    });
    expect(playwright.calls).toEqual([
      ["toContainText", "ead", {}],
      ["toHaveText", /^Rea/, {}],
    ]);
    expect(rows.map(({ matcher, expected, mode }) => [matcher, expected, mode])).toEqual([
      ["toContainText", "'ead'", "hard"],
      ["toHaveText", "/^Rea/", "hard"],
    ]);
  });

  it("records the declaration's path, Playwright as the delegate and no options, by the schema", async () => {
    const { rows } = await runStep(node(), async ({ ensure }) => {
      const order = browser();
      await ensure(order.status).toHaveText("Ready", { within: "2s" });
      await ensure(order.pay).toBeEnabled({ label: "the pay button" });
      await ensure(order.lines.named("scone")).not.toBeVisible();
      await ensure(order.status).as("the state").toBeVisible();
    });
    expect(rows.map(({ matcher, label, expected, delegate }) => [matcher, label, expected, delegate])).toEqual([
      ["toHaveText", "order › status", "'Ready'", "playwright"],
      ["toBeEnabled", "the pay button", undefined, "playwright"],
      ["not.toBeVisible", "order › lines › 'scone'", undefined, "playwright"],
      ["toBeVisible", "the state", undefined, "playwright"],
    ]);
    for (const row of rows) {
      expect(row["source"]).toMatch(/matchers\.spec\.ts:\d+$/);
      expect(Object.keys(row).filter((key) => !(key in (ASSERTION_SCHEMA.properties as object)))).toEqual([]);
    }
    expect((ASSERTION_SCHEMA.properties as any).delegate).toEqual({ enum: ["playwright"] });
  });

  it("fails with what Playwright said, under the path, at the awaited line", async () => {
    playwright.fail = Object.assign(new Error('\u001b[31mExpected\u001b[39m: "Ready"\nCall log:\n  - waiting for getByRole(\'status\')'), {
      matcherResult: { expected: "Ready", actual: "Pending" },
    });
    const { error, rows } = await runStep(node(), async ({ ensure }) => {
      await ensure(browser().status).toHaveText("Ready"); // the line
    });
    expect(error).toBeInstanceOf(EnsureError);
    expect(error.message).toBe(
      "ensure(order › status).toHaveText('Ready')\n\nExpected: \"Ready\"\nCall log:\n  - waiting for getByRole('status')"
    );
    expect(error).toMatchObject({ expected: "Ready", actual: "Pending" });
    expect(error.stack.split("\n").find((line: string) => /^\s+at /.test(line))).toMatch(/matchers\.spec\.ts/);
    expect(rows[0]).toMatchObject({ passed: false, delegate: "playwright", failure: { expected: "Ready", actual: "Pending" } });
  });

  it("leaves an error that is no verdict as it is", async () => {
    playwright.fail = new Error("Target page has been closed");
    const { error } = await runStep(node(), async ({ ensure }) => {
      await ensure(browser().status).toBeVisible();
    });
    expect(error).toBe(playwright.fail);
  });

  it("is a `check` another matcher can call", async () => {
    expect(await locatorMatchers.toBeVisible.check(browser().status)).toEqual({ pass: true });
    playwright.fail = Object.assign(new Error("hidden"), { matcherResult: {} });
    expect(await locatorMatchers.toBeVisible.check(browser().status)).toMatchObject({ pass: false });
  });
});

describe("a matcher value Playwright has no question for", () => {
  const withText = (...texts: string[]) => ({
    kind: "text",
    path: "order › status",
    locator: { allTextContents: async () => texts, toString: () => "getByRole('status')" },
  });

  it("is polled on the element's text, and recorded as polled with no delegate", async () => {
    const { rows, error } = await runStep(node(), async ({ ensure }) => {
      await (ensure(withText("  Order\n  Ready ")) as any).toHaveText(is.not.stringContaining("Pending"));
    });
    expect(error).toBeUndefined();
    expect(playwright.calls).toEqual([["toBe", "met"]]);
    expect(rows).toMatchObject([{ matcher: "toHaveText", label: "order › status", mode: "polled", attempts: 1 }]);
    expect(rows[0]).not.toHaveProperty("delegate");
  });

  it("names the matcher and its sample in the failure", async () => {
    playwright.fail = new Error("Timeout\n\nCall Log:\n- Timeout 100ms exceeded while waiting on the predicate");
    const { error, rows } = await runStep(node(), async ({ ensure }) => {
      await (ensure(withText("Order")) as any).toHaveText(is.not.stringContaining("Pending"), { within: 100 });
    });
    expect(error.message).toContain("Expected: text matching StringNotContaining 'Pending' (polled)");
    expect(error.message).toContain("- Timeout 100ms exceeded");
    expect(rows[0]).toMatchObject({ passed: false, expected: "StringNotContaining, 'Pending'" });
  });
});

describe("with participants", () => {
  const roles = defineRoles("customer", "barista");
  type Options = ParticipantsOptions<"customer" | "barista">;
  const OPTIONS: Options = { patience: "8s", roles: { customer: { patience: "2s" }, barista: {} } };

  it("is brought by the fixture, with nothing declared in `assertions`", async () => {
    const suite = defineSuite({ fixtures: () => ({ participants: participants(roles, OPTIONS) }) }) as any;
    const { error } = await runStep(suite, async ({ ensure }) => {
      await ensure(browser().status).toBeVisible();
    });
    expect(error).toBeUndefined();
    expect(playwright.calls).toEqual([["toBeVisible", {}]]);
  });

  it("can also be declared on the node, as it was without participants", async () => {
    const suite = defineSuite({
      fixtures: () => ({ participants: participants(roles, OPTIONS) }),
      assertions: { matchers: { ...locatorMatchers } },
    }) as any;
    const { error } = await runStep(suite, async ({ ensure }) => {
      await ensure(browser().status).toBeVisible();
    });
    expect(error).toBeUndefined();
  });

  /** An element in a participant's browser, as far as a matcher looks: its page's context is theirs. */
  const seenBy = (participant: Participant) => ({
    path: "order › status",
    locator: { page: () => ({ context: () => participant.context }) },
  });

  it.each([
    ["their role's patience", OPTIONS, "customer", undefined, { timeout: 2000 }],
    ["the fixture's, where the role says nothing", OPTIONS, "barista", undefined, { timeout: 8000 }],
    ["`within` before their patience", OPTIONS, "customer", { within: 50 }, { timeout: 50 }],
    ["Playwright's own, where nobody says", { roles: { customer: {}, barista: {} } }, "customer", undefined, {}],
  ] as const)("gives Playwright %s", async (_, options, role, see, wait) => {
    const people = create(participants(roles, options as Options), fakeWorld(fakeBrowser()).world);
    people.bind("Johnny", role);
    const johnny = await people.get("Johnny");
    await runStep(node(), async ({ ensure }) => {
      await ensure(seenBy(johnny)).toBeVisible(see);
    });
    expect(playwright.calls).toEqual([["toBeVisible", wait]]);
  });
});
