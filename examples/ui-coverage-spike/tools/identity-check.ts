// THROWAWAY spike: how often does the capture's role and name agree with Playwright's own computation? For every
// interactive element the capture inventories on each route, ask `getByRole(role, { name, exact: true })` whether it
// finds it. Local shop only.
import { chromium } from "playwright-core";
import { startShop } from "../src/app/server.ts";
import { captureScript } from "../src/ui-coverage/in-page.ts";

const exe = process.env.UI_SPIKE_CHROMIUM ?? `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const shop = await startShop();
const browser = await chromium.launch({ executablePath: exe });
const context = await browser.newContext({ baseURL: shop.url });
await context.route(/^(?!http:\/\/127\.0\.0\.1:)/, (route) => route.abort());
await context.addInitScript(captureScript);
const page = await context.newPage();
let agree = 0;
let total = 0;
const misses: string[] = [];
for (const path of ["/", "/plants", "/plants/fern", "/basket", "/account", "/help"]) {
  await page.goto(path);
  const filters = page.getByRole("button", { name: "Filters" });
  if ((await filters.count()) > 0) await filters.click(); // open the disclosure where there is one
  const queue = (await page.evaluate(`JSON.parse(sessionStorage.getItem("__autometaUi") ?? "[]")`)) as { elements: { role: string; name: string }[] }[];
  await page.evaluate(`sessionStorage.removeItem("__autometaUi")`);
  const last = queue.at(-1)?.elements ?? [];
  const unique = [...new Map(last.map((e) => [`${e.role}|${e.name}`, e])).values()];
  for (const e of unique) {
    total += 1;
    // `password` is the capture's own label for a field with no ARIA role: Playwright finds those by label.
    const found = e.role === "password" ? await page.getByLabel(e.name, { exact: true }).count() : await page.getByRole(e.role as never, { name: e.name, exact: true }).count();
    if (found > 0) agree += 1;
    else misses.push(`${path}: ${e.role} "${e.name}"`);
  }
}
console.log(`identity agreement: ${agree}/${total}`);
for (const m of misses) console.log(`  miss ${m}`);
await browser.close();
await shop.close();
