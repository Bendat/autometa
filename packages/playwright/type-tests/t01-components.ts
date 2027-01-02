// Components, pages and lists are values with inferred types; bound elements are thin with `.locator`; declarations are
// paths, not things you can click; reserved names and path parameters are checked.
import type { Locator, Page } from "@playwright/test";
import {
  button, by, component, input, list, on, page, text,
  type Bound, type Button, type By, type ElementDecl, type Input, type LocatorSpec, type PathParams, type Text,
} from "@autometa/playwright/ui";
import { claim, some, type Equal } from "./expect";
import { MenuPage, SignInForm, SignInPage } from "./cafe/ui/customer";

const browserPage = some<Page>();

// 1. Children are on the declaration with their own types: a path, at any depth, through lists too.
claim<Equal<typeof MenuPage.basket.count, ElementDecl<"text">>>();
claim<Equal<typeof SignInPage.form.email, ElementDecl<"input">>>();
const add = MenuPage.items.named("flat white").add;
claim<Equal<typeof add, ElementDecl<"button">>>();

// 2. Bound in a browser: the element kinds, each with Playwright's Locator beside it.
const menu = on(browserPage, MenuPage);
claim<Equal<typeof menu.basket.count, Text>>();
const latteAdd = menu.items.named("latte").add;
claim<Equal<typeof latteAdd, Button>>();
claim<Equal<typeof menu.basket.count.locator, Locator>>();
claim<Equal<typeof menu.page, Page>>();
claim<Equal<Awaited<ReturnType<typeof menu.items.count>>, number>>();
claim<Equal<Bound<typeof SignInPage.form.password>, Input>>();

// 3. Components are pure shape: no component actions.
// @ts-expect-error: a component has no `.actions(...)`
SignInForm.actions(() => ({}));
// @ts-expect-error: nor does a page
SignInPage.actions(() => ({}));
// So "actions" is an ordinary child name: only the names a declaration or a bound element uses are reserved.
component("toolbar", { actions: button(by.role("button", { name: "Actions" })) });

// 4. A declaration is a path: it cannot be clicked. Bind it first.
// @ts-expect-error: no click on a declaration
void MenuPage.basket.checkout.click();

// 5. A child cannot take a name the declaration keeps for itself.
component("bad", {
  // @ts-expect-error: "within" is reserved
  within: button(by.role("button")),
});
component("bad", {
  // @ts-expect-error: "kind" is reserved
  kind: button(by.role("button")),
});
component("bad", {
  // @ts-expect-error: "path" is reserved
  path: button(by.role("button")),
});
component("bad", {
  // @ts-expect-error: "named" is reserved
  named: button(by.role("button")),
});
page("bad", "/bad", {
  // @ts-expect-error: "at" is reserved
  at: button(by.role("button")),
});
component("bad", {
  // @ts-expect-error: "locator" is reserved: every bound element has one
  locator: button(by.role("button")),
});
page("bad", "/bad", {
  // @ts-expect-error: "locator" is reserved on pages too
  locator: button(by.role("button")),
});
page("bad", "/bad", {
  // @ts-expect-error: "page" is reserved on a page: a bound page has one
  page: button(by.role("button")),
});
// A bound component has no `page`, so a component's child may take the name.
component("pager", { page: button(by.role("button")) });
// @ts-expect-error: a page is never a child
component("bad", { inner: page("inner", "/inner", {}) });

// 6. Page paths name their parameters, and are kept as written.
claim<Equal<PathParams<"/orders/:id">, { readonly id: string }>>();
claim<Equal<PathParams<"/a/:x/b/:y">, { readonly x: string } & { readonly y: string }>>();
claim<Equal<PathParams<"/menu">, {}>>();
claim<Equal<typeof MenuPage.path, "/menu">>();
page("typed", "/typed", {}, { title: /Typed/, roles: ["barista"], root: by.role("main") });

// 7. Locators are Playwright's: an unknown role is an error, as it is for `getByRole`.
// @ts-expect-error: not an ARIA role
by.role("buton");

// 8. Lists of lists and nested components keep their types.
const Row = component("row", { cells: list(component("cell", { value: text(by.testId("v")) }), by.role("cell")) });
const Grid = page("grid", "/grid", { rows: list(Row, by.role("row")), search: input(by.role("searchbox")) });
const cell = on(browserPage, Grid).rows.at(0).cells.named("Total").value;
claim<Equal<typeof cell, Text>>();

// 9. Locators are one lowercase namespace: `by.` offers exactly Playwright's getBy* and the CSS escape hatch.
claim<Equal<keyof By, "role" | "label" | "placeholder" | "text" | "title" | "altText" | "testId" | "css">>();
claim<Equal<ReturnType<typeof by.role>, LocatorSpec>>();
