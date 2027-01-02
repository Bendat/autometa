// The customer site's shape (UI-A): components and pages as values. Locators only here, never in steps or Gherkin.
import { button, by, checkbox, component, input, list, page, text } from "@autometa/playwright/ui";

// Components are pure shape (D-229): what a user does with them is a behaviour (ui/behaviours.ts).
export const SignInForm = component("sign-in form", {
  email: input(by.label("Email")),
  password: input(by.label("Password")),
  submit: button(by.role("button", { name: "Sign in" })),
});

export const SignInPage = page("sign-in", "/sign-in", {
  form: SignInForm.within(by.role("form", { name: "Sign in" })),
});

export const MenuItem = component("menu item", {
  name: text(by.role("heading")),
  price: text(by.testId("price")),
  add: button(by.role("button", { name: "Add" })),
});

export const Basket = component("basket", {
  count: text(by.testId("basket-count")),
  checkout: button(by.role("button", { name: "Check out" })),
});

export const MenuPage = page("menu", "/menu", {
  items: list(MenuItem, by.role("listitem")),
  basket: Basket.within(by.role("complementary", { name: "Basket" })),
});

export const CheckoutPage = page("checkout", "/checkout", {
  collect: checkbox(by.label("Collect in store")),
  pay: button(by.role("button", { name: "Pay" })),
});

export const OrderPage = page(
  "order",
  "/orders/:id",
  {
    number: text(by.testId("order-number")),
    status: text(by.role("status")),
  },
  { title: /Your order/ }
);
