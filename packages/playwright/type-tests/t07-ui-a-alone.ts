// UI-A stands alone: a declaration binds to a plain Playwright `Page`, such as the world's `page`, or inside a `Locator`.
import type { Locator, Page } from "@playwright/test";
import { on, type Button, type Text } from "@autometa/playwright/ui";
import { claim, some, type Equal } from "./expect";
import { Basket, MenuPage } from "./cafe/ui/customer";

const menu = on(some<Page>(), MenuPage);
claim<Equal<typeof menu.basket.count, Text>>();

const parent = some<Locator>();
const basket = on(parent, Basket);
claim<Equal<typeof basket.checkout, Button>>();
claim<Equal<typeof basket.locator, Locator>>();
// A declaration's child can be bound on its own.
claim<Equal<ReturnType<typeof on<typeof MenuPage.basket.count>>, Text>>();
// @ts-expect-error: a page is opened in a browser page, not inside a locator
on(parent, MenuPage);
