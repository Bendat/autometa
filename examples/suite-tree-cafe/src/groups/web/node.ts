import { slot } from "@autometa/autometa";
import { root } from "../../suite";

/**
 * The `web` group: what only Playwright can run. `requires` skips its scenarios, with the reason, on the other runners
 * (`playwright.config.ts` sets the key). `request` and `browserName` need no declaration and launch no browser; the
 * module `board` below asks for a `page`.
 */
export const web = root.group("web", {
  requires: ["CAFE_PLAYWRIGHT"],
  state: { price: slot<number>() },
});
export const { When, Then } = web;
