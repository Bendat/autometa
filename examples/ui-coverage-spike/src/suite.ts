// THROWAWAY spike (Q-151 / ui-coverage design). Playwright as a library on the standalone runtime: a browser per worker,
// a context and page per scenario, with the UI capture installed before any document loads.
import { defineSuite } from "@autometa/autometa";
import { chromium, type Browser, type Page } from "playwright-core";

import { startShop } from "./app/server";
import { captureScript } from "./ui-coverage/in-page";
import { recordStep } from "./ui-coverage/recorder";

// The browser this machine already has (no download); override with UI_SPIKE_CHROMIUM. Read when the fixture is built.
const chromiumPath = (): string =>
  process.env.UI_SPIKE_CHROMIUM ??
  `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-mac-arm64/chrome-headless-shell`;

export const root = defineSuite({
  fixtures({ fixture, layers }) {
    return layers(
      {
        shop: fixture(
          async ({ cleanup }) => {
            const shop = await startShop();
            cleanup.add("stop the shop", () => shop.close());
            return shop;
          },
          { scope: "worker" }
        ),
        browser: fixture(
          async ({ cleanup }): Promise<Browser> => {
            const browser = await chromium.launch({ executablePath: chromiumPath() });
            cleanup.add("close the browser", () => browser.close());
            return browser;
          },
          { scope: "worker" }
        ),
      },
      {
        // `page` is reserved for Playwright's fixture on every host (AM2511), so the spike calls its page `screen`.
        screen: fixture(
          async ({ app, cleanup }): Promise<Page> => {
            const context = await app.browser.newContext({ baseURL: app.shop.url });
            // Never leave the machine: anything not on the shop's origin is refused.
            await context.route(/^(?!http:\/\/127\.0\.0\.1:)/, (route) => route.abort());
            if (process.env.UI_SPIKE_CAPTURE !== "off") await context.addInitScript(captureScript);
            cleanup.add("close the browser context", () => context.close());
            return context.newPage();
          },
          { scope: "scenario" }
        ),
      }
    );
  },
});

export const { Given, When, Then, AfterStep } = root;

// One group per folder of features/, so the report can show coverage per area. They take the root's steps.
export const browsing = root.group("browsing");
export const buying = root.group("buying");
export const account = root.group("account");

// The capture's only hook: at the end of every step, whatever its outcome, drain what the page queued into one record.
AfterStep({ name: "ui observations" }, async ({ app, step }) => {
  if (process.env.UI_SPIKE_CAPTURE === "off") return;
  await recordStep(app.screen, { keyword: step.keyword, text: step.text, type: step.type });
});
