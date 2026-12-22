import { After, Then, When } from "./node";

// The world's `page` is the test's own: Playwright's trace, screenshots and report cover what it does.
When("the board lists the {drink} at {int}", async (name: string, price: number, { page }) => {
  await page.setContent(`<h1>Today</h1><ul><li data-testid="${name}">${name} ${price}</li></ul>`);
});

// The same world is `this` in a `function` handler.
Then("the board reads {string}", async function (line: string) {
  await this.page.getByText(line).waitFor();
});

// A scenario's hooks see it too.
After(async ({ page, ensure }) => {
  ensure(await page.getByRole("heading").textContent()).toBe("Today");
});
