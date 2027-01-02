// Where things are on the café's site: components and pages, declared once. Locators are here, never in the steps.
import { act, button, by, component, input, list, page, text } from "@autometa/playwright/ui";

export const SignInPage = page("sign-in", "/sign-in", {
  email: input(by.label("Email")),
  submit: button(by.role("button", { name: "Sign in" })),
});

export const MenuPage = page("menu", "/menu", {
  status: text(by.role("status")),
  drink: input(by.label("Drink")),
  order: button(by.role("button", { name: "Order to collect" })),
});

export const OrderPage = page("order", "/orders/:number", {
  number: text(by.testId("order-number")),
  status: text(by.role("status")),
});

export const Ticket = component("ticket", {
  number: text(by.testId("ticket-number")),
  drink: text(by.testId("ticket-drink")),
  customer: text(by.testId("ticket-customer")),
  ready: button(by.role("button", { name: "Ready" })),
});

export const OrderBoard = page("order board", "/board", { tickets: list(Ticket, by.role("listitem")) }, { roles: ["barista"] });

/** A role's saved sign-in: run once per worker for the role, then reused. The report shows its name, never the email. */
export const signInAs = (email: string) =>
  act("sign in", async (me) => {
    await me.page.goto(SignInPage.path);
    const form = me.on(SignInPage);
    await form.email.fill(email);
    await form.submit.click();
    await me.page.waitForURL((url) => url.pathname !== SignInPage.path);
  });
