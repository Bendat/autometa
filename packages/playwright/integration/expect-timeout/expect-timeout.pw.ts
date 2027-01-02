import { defineSuite } from "@autometa/suite-tree";
import { expect, test } from "@playwright/test";

import { runStep } from "../../src/__tests__/tree-step";
import { locatorMatchers } from "../../src/ui";

test("a matcher with no `within` waits for the config's expect.timeout", async ({ page }) => {
  await page.setContent("<p hidden>Ready</p>");
  const suite = defineSuite({ assertions: { matchers: { ...locatorMatchers } } });
  const started = Date.now();
  const { error } = await runStep(suite, async ({ ensure }) => {
    await (ensure as unknown as (subject: unknown) => { toBeVisible(): PromiseLike<void> })(page.getByText("Ready")).toBeVisible();
  });
  const waited = Date.now() - started;

  expect(error?.message).toContain("with timeout 300ms");
  expect(waited).toBeGreaterThanOrEqual(300);
  // Playwright's own default is 5000 ms.
  expect(waited).toBeLessThan(4000);
});
