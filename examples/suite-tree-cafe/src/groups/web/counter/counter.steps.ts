import { MenuPage, OrderBoard, OrderPage } from "./ui";
import { Given, Then, When } from "./node";

// The café's pages are rendered on the server, so what a page says is there once it has loaded: the steps read it with
// `text()` and check it with `ensure`.

// Persona binding is a step the suite writes: "Johnny" is a customer for this scenario only.
Given("{word} is a {role}", (name, role, { participants }) => participants.bind(name, role));
// "I" is a persona name like any other.
Given("I am a {role}", (role, { participants }) => participants.bind("I", role));

When("{participant} order(s) a(n) {drink} to collect", async (customer, drink, { state }) => {
  await customer.page.goto(MenuPage.path);
  const menu = customer.on(MenuPage);
  await menu.drink.fill(drink);
  await menu.order.click();
  await customer.page.waitForURL(/\/orders\/A\d+$/);
  state.order = await customer.on(OrderPage).number.text();
});

// Two participants in one step: the barista's board shows the customer's order.
Then("{participant} sees {participant}'s {drink} on the board", async (barista, customer, drink, { state, ensure }) => {
  await barista.page.goto(OrderBoard.path);
  const ticket = barista.on(OrderBoard).tickets.named(state.order);
  ensure(await ticket.drink.text()).toBe(drink);
  // The site knows who ordered from the customer's own session cookie.
  ensure(await ticket.customer.text()).toBe(`${customer.name.toLowerCase()}@cafe.test`);
});

When("{participant} marks {participant}'s order as ready", async (barista, _customer, { state }) => {
  await barista.page.goto(OrderBoard.path);
  const called = barista.page.waitForResponse((response) => response.url().endsWith(`/orders/${state.order}/ready`));
  await barista.on(OrderBoard).tickets.named(state.order).ready.click();
  await called;
});

Then("{participant} sees their order is ready to collect", async (customer, { state, ensure }) => {
  await customer.page.goto(`/orders/${state.order}`);
  ensure(await customer.on(OrderPage).status.text()).toBe("Ready to collect");
});

Then("{participant} see(s) my order is being prepared", async (customer, { state, ensure }) => {
  const order = customer.on(OrderPage);
  ensure(await order.status.text()).toBe("Preparing");
  ensure(await order.number.text()).toBe(state.order);
});

Then("{participant}'s board no longer shows {participant}'s order", async (barista, _customer, { state, ensure }) => {
  await barista.page.goto(OrderBoard.path);
  ensure(await barista.on(OrderBoard).tickets.named(state.order).locator.count()).toBe(0);
});

// Each participant's context has cookies of its own: the site says who each one is signed in as.
Then("{participant} is signed in as {string}", async (someone, email, { ensure }) => {
  await someone.page.goto(MenuPage.path);
  ensure(await someone.on(MenuPage).status.text()).toBe(`Signed in as ${email}`);
});

// The barista's role names a device, "iPad (gen 7) landscape": her context is that tablet's.
Then("{participant} works on a tablet", (barista, { ensure }) => {
  ensure(barista.page.viewportSize()).toEqual({ width: 1080, height: 810 });
});
