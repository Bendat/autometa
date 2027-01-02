import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { EnsureError, is } from "@autometa/assertions";
import { defineSuite, resetRegistry } from "@autometa/suite-tree";
import { chromium, type Browser, type Page } from "@playwright/test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

// Suite tree's own source and harness: a feature run as a host runs it, which is what holds a step to its timeout.
import { defineSuite as defineHostSuite, resetRegistry as resetHostRegistry } from "../../suite-tree/src";
import { runFeature } from "../../suite-tree/src/__tests__/run-feature";
import { runStep } from "../src/__tests__/tree-step";
import { button, by, checkbox, input, list, locatorMatchers, on, page, text, component } from "../src/ui";

/* eslint-disable @typescript-eslint/no-explicit-any */

// The locator matchers against a real browser: Playwright's own waiting, through `ensure` on a suite tree.

const HTML = `<!doctype html>
<title>Your order</title>
<body>
  <p role="status">  Order
     Pending </p>
  <label>Name <input value="Johnny"></label>
  <label><input type="checkbox" checked> Collect in store</label>
  <label><input type="checkbox"> Print a receipt</label>
  <button title="Place it">Order</button>
  <button disabled>Pay</button>
  <span data-testid="gone" hidden>gone</span>
  <ul><li>flat white</li><li>oat latte</li></ul>
</body>`;

const Line = component("line", {});
const OrderPage = page("order", "/orders/1", {
  status: text(by.role("status")),
  name: input(by.label("Name")),
  collect: checkbox(by.label("Collect in store")),
  order: button(by.role("button", { name: "Order" })),
  receipt: checkbox(by.label("Print a receipt")),
  pay: button(by.role("button", { name: "Pay" })),
  gone: text(by.testId("gone")),
  missing: text(by.testId("missing")),
  lines: list(Line, by.role("listitem")),
});

// CI installs the browser, so there a missing one is a failure. Elsewhere the tests are skipped.
// eslint-disable-next-line turbo/no-undeclared-env-vars -- every CI sets it
const hasBrowser = Boolean(process.env["CI"]) || existsSync(chromium.executablePath());

describe.skipIf(!hasBrowser)("the locator matchers in a browser", () => {
  let server: Server;
  let browser: Browser;
  let browserPage: Page;
  let url: string;

  beforeAll(async () => {
    server = createServer((_, response) => {
      response.setHeader("content-type", "text/html");
      response.end(HTML);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/orders/1`;
    browser = await chromium.launch();
    browserPage = await browser.newPage();
  });

  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  beforeEach(async () => {
    resetRegistry();
    await browserPage.goto(url);
  });

  type Ensure = (subject: any) => any;
  type Order = ReturnType<typeof on<typeof OrderPage>>;

  const run = (body: (ensure: Ensure, order: Order) => unknown) =>
    runStep(defineSuite({ assertions: { matchers: { ...locatorMatchers } } }), ({ ensure }) =>
      body(ensure as unknown as Ensure, on(browserPage, OrderPage))
    );

  const within = { within: 150 };

  const cases: [string, (ensure: Ensure, order: Order) => unknown, (ensure: Ensure, order: Order) => unknown][] = [
    ["toBeVisible", (e, o) => e(o.status).toBeVisible(within), (e, o) => e(o.gone).toBeVisible(within)],
    ["toBeHidden", (e, o) => e(o.gone).toBeHidden(within), (e, o) => e(o.status).toBeHidden(within)],
    ["toBeEnabled", (e, o) => e(o.order).toBeEnabled(within), (e, o) => e(o.pay).toBeEnabled(within)],
    ["toBeDisabled", (e, o) => e(o.pay).toBeDisabled(within), (e, o) => e(o.order).toBeDisabled(within)],
    ["toBeChecked", (e, o) => e(o.collect).toBeChecked(within), (e, o) => e(o.receipt).toBeChecked(within)],
    ["toHaveText", (e, o) => e(o.status).toHaveText("Order Pending", within), (e, o) => e(o.status).toHaveText("Pending", within)],
    ["toContainText", (e, o) => e(o.status).toContainText(/pend/i, within), (e, o) => e(o.status).toContainText("Ready", within)],
    ["toHaveValue", (e, o) => e(o.name).toHaveValue("Johnny", within), (e, o) => e(o.name).toHaveValue("June", within)],
    ["toHaveCount", (e, o) => e(o.lines).toHaveCount(2, within), (e, o) => e(o.lines).toHaveCount(3, within)],
    ["toHaveAttribute", (e, o) => e(o.order).toHaveAttribute("title", within), (e, o) => e(o.order).toHaveAttribute("lang", within)],
    ["toHaveAttribute with a value", (e, o) => e(o.order).toHaveAttribute("title", "Place it", within), (e, o) => e(o.order).toHaveAttribute("title", "Other", within)],
    ["toHaveURL", (e, o) => e(o).toHaveURL(/orders\/1$/, within), (e, o) => e(o.page).toHaveURL(/basket/, within)],
    ["toHaveTitle", (e, o) => e(o.page).toHaveTitle("Your order", within), (e, o) => e(o).toHaveTitle("Menu", within)],
  ];

  it.each(cases)("%s passes, fails, and negates both ways", async (name, holds, fails) => {
    const matcher = name.split(" ")[0] as string;
    const passed = await run(holds);
    expect(passed.error).toBeUndefined();
    expect(passed.rows).toMatchObject([{ matcher, passed: true, delegate: "playwright" }]);

    const failed = await run(fails);
    expect(failed.error).toBeInstanceOf(EnsureError);
    expect(failed.error.message).toContain(`.${matcher}(`);
    expect(failed.error.message).toMatch(/Call log:|Timeout/);
    expect(failed.rows).toMatchObject([{ matcher, passed: false }]);

    const negate = (ensure: Ensure): Ensure => (subject) => ensure(subject).not;
    expect((await run((e, o) => fails(negate(e), o))).error).toBeUndefined();
    expect((await run((e, o) => holds(negate(e), o))).error?.message).toContain(`.not.${matcher}(`);
  });

  it("waits for what comes later, up to `within`", async () => {
    const { error } = await run(async (ensure, order) => {
      await browserPage.evaluate(() => setTimeout(() => ((document.querySelector("[role=status]") as HTMLElement).textContent = "Ready"), 300));
      await ensure(order.status).toHaveText("Ready", { within: "5s" });
    });
    expect(error).toBeUndefined();
  });

  it("gives up after `within`", async () => {
    const started = Date.now();
    const { error } = await run((ensure, order) => ensure(order.status).toHaveText("Ready", { within: "300ms" }));
    expect(error.message).toContain("300ms");
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("says the path and Playwright's call log, and fails at the awaited line", async () => {
    const { error, rows } = await run(async (ensure, order) => {
      await ensure(order.status).toHaveText("Ready", within); // awaited here
      throw new Error("not reached");
    });
    expect(error.message.split("\n")[0]).toBe("ensure(order › status).toHaveText('Ready')");
    expect(error.message).toContain("Call log:");
    expect(error.message).toContain("waiting for getByRole('status')");
    expect(error.message).toMatch(/unexpected value "\s*Order\s+Pending\s*"/);
    expect(error.message).not.toContain("\u001b");
    const file = fileURLToPath(import.meta.url);
    const line = readFileSync(file, "utf8").split("\n").findIndex((text) => text.includes("// awaited here")) + 1;
    const top = error.stack.split("\n").find((text: string) => /^\s+at /.test(text));
    expect(top).toContain(`matchers.test.ts:${line}:`);
    expect(rows[0]).toMatchObject({ label: "order › status", source: expect.stringMatching(new RegExp(`matchers\\.test\\.ts:${line}$`)) });
  });

  describe("a matcher value Playwright has no question for", () => {
    // Satisfied by a text that ends as asked: neither of the two that map to Playwright's own.
    const endingIn = (end: string) => is.not.stringMatching(new RegExp(`^(?!.*${end}$)`)) as ReturnType<typeof is.stringContaining>;

    it("is polled until it holds, and the record says so", async () => {
      const { error, rows } = await run(async (ensure, order) => {
        await browserPage.evaluate(() => setTimeout(() => ((document.querySelector("[role=status]") as HTMLElement).textContent = "All Ready"), 300));
        await ensure(order.status).toHaveText(endingIn("Ready"), { within: "5s" });
      });
      expect(error).toBeUndefined();
      expect(rows).toMatchObject([{ matcher: "toHaveText", label: "order › status", mode: "polled", passed: true }]);
      expect(rows[0]?.["attempts"]).toBeGreaterThan(1);
      expect(rows[0]).not.toHaveProperty("delegate");
    });

    it("fails with what it last read and the call log", async () => {
      const { error, rows } = await run((ensure, order) => ensure(order.status).toHaveText(endingIn("Ready"), within));
      expect(error).toBeInstanceOf(EnsureError);
      expect(error.message).toContain("ensure(order › status).toHaveText(");
      expect(error.message).toContain("Received: 'Order Pending'");
      expect(error.message).toContain("Locator: getByRole('status')");
      expect(error.message).toMatch(/Call log:\n.*Timeout 150ms/);
      expect(rows).toMatchObject([{ mode: "polled", passed: false }]);
    });

    it("judges the page once however short `within` is", async () => {
      expect((await run((e, o) => e(o.status).toHaveText(endingIn("Pending"), { within: 0 }))).error).toBeUndefined();
      const { error } = await run((e, o) => e(o.status).toHaveText(endingIn("Ready"), { within: 0 }));
      expect(error.message).toContain("Received: 'Order Pending'");
    });

    it("negates, and wants an element either way", async () => {
      expect((await run((e, o) => e(o.status).not.toHaveText(endingIn("Ready"), within))).error).toBeUndefined();
      expect((await run((e, o) => e(o.status).not.toHaveText(endingIn("Pending"), within))).error).toBeInstanceOf(EnsureError);
      for (const subject of ["missing", "lines"] as const) {
        const { error } = await run((e, o) => e(o[subject]).not.toHaveText(endingIn("Ready"), within));
        expect(error?.message).toMatch(subject === "missing" ? /not found/ : /2 elements/);
      }
    });
  });

  it("fails on two elements as Playwright does, and a missing one whether negated or not", async () => {
    const two = await run((ensure, order) => ensure(order.lines.locator).toHaveText("flat white", within));
    expect(two.error.message).toContain("strict mode violation");
    const missing = await run((ensure, order) => ensure(order.missing).not.toHaveText("x", within));
    expect(missing.error).toBeInstanceOf(EnsureError);
  });

  it("is ended by the step's timeout, however long `within` is", async () => {
    resetHostRegistry();
    const suite = defineHostSuite({ assertions: { matchers: { ...locatorMatchers } } }) as any;
    let started = 0;
    suite.Given("the order is ready", { timeout: 500 }, async ({ ensure }: { ensure: Ensure }) => {
      started = Date.now();
      await ensure(on(browserPage, OrderPage).status).toHaveText("Ready", { within: "10s" });
    });
    const failures = await runFeature(suite, "Feature: F\n  Scenario: a\n    Given the order is ready\n");
    const waited = Date.now() - started;

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/timed out after 500ms/i);
    expect(waited).toBeGreaterThanOrEqual(500);
    expect(waited).toBeLessThan(5000);
  });

  it.each([
    ["awaited", true],
    ["left unawaited", false],
  ])("stops polling for a matcher value when its step times out, %s", async (_, awaited) => {
    resetHostRegistry();
    const suite = defineHostSuite({ assertions: { matchers: { ...locatorMatchers } } }) as any;
    let reads = 0;
    const ready = { asymmetricMatch: (text: string) => text === "Ready" };
    suite.Given("the order is ready", { timeout: 300 }, async ({ ensure }: { ensure: Ensure }) => {
      const { locator, path } = on(browserPage, OrderPage).status;
      const counted = { allTextContents: () => ((reads += 1), locator.allTextContents()), toString: () => String(locator) };
      const verdict = ensure({ locator: counted, path }).toHaveText(ready, { within: "10s" });
      if (awaited) await verdict;
      else await new Promise((resolve) => setTimeout(resolve, 5_000));
    });
    const failures = await runFeature(suite, "Feature: F\n  Scenario: a\n    Given the order is ready\n");
    const readsByTheEnd = reads;
    // Longer than the widest gap `expect.poll` leaves between two tries.
    await new Promise((resolve) => setTimeout(resolve, 2_500));

    expect(failures[0]).toMatch(/timed out after 300ms/i);
    expect(readsByTheEnd).toBeGreaterThan(0);
    expect(reads).toBe(readsByTheEnd);
  }, 20_000);

  it.each([
    ["with a longer `within`", { within: "10s" }],
    ["with no `within`", undefined],
  ])("gives Playwright no longer than its step has left, %s", async (_, options) => {
    resetHostRegistry();
    const suite = defineHostSuite({ assertions: { matchers: { ...locatorMatchers } } }) as any;
    let stopped: number | undefined;
    suite.Given("the order is ready", { timeout: 300 }, async ({ ensure }: { ensure: Ensure }) => {
      const verdict = ensure(on(browserPage, OrderPage).status).toHaveText("Ready", options);
      const stop = (): void => void (stopped = Date.now());
      verdict.then(stop, stop);
      await verdict;
    });
    const failures = await runFeature(suite, "Feature: F\n  Scenario: a\n    Given the order is ready\n");
    const ended = Date.now();
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    // The step's timeout is still what it fails with.
    expect(failures[0]).toMatch(/timed out after 300ms/i);
    expect(stopped).toBeDefined();
    expect((stopped as number) - ended).toBeLessThan(1_000);
  }, 20_000);

  it("reads a bound page's URL and title whatever its children are called", async () => {
    const Shop = page("shop", "/", { goto: button(by.role("button", { name: "Order" })) });
    const { error } = await runStep(defineSuite({ assertions: { matchers: { ...locatorMatchers } } }), async ({ ensure }) => {
      await ensure(on(browserPage, Shop)).toHaveURL(/orders\/1$/).toHaveTitle("Your order");
    });
    expect(error).toBeUndefined();
  });
});
