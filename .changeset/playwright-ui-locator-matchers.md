---
"@autometa/playwright": minor
---

Web-first locator matchers on `ensure`. A node declares
`assertions: { matchers: { ...locatorMatchers } }` from `@autometa/playwright/ui`, and
`await ensure(on(page, OrderPage).status).toHaveText("Ready", { within: "10s" })` waits as
Playwright's `expect` does, fails at that line with the declaration's path and Playwright's call
log, and leaves one record in the report. `toBeVisible`, `toBeHidden`, `toBeEnabled`,
`toBeDisabled`, `toBeChecked`, `toHaveText`, `toContainText`, `toHaveValue`, `toHaveCount` and
`toHaveAttribute` take a `Locator` or anything `on` bound; `toHaveURL` and `toHaveTitle` take a
page.
The `participants` fixture brings these matchers with it, and in a participant's browser they wait for their role's
`patience`.
