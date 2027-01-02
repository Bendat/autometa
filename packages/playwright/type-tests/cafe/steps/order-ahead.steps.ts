// The café's steps, as far as UI-B goes: persona binding, and participants in steps.
import { MenuPage } from "../ui/customer";
import { OrderBoard } from "../ui/staff";
import { Given, Then, When } from "../suite";

// Persona binding is a step the suite writes: "Johnny" is a customer for this scenario only.
Given("{word} is a {role}", (name, role, { participants }) => participants.bind(name, role));
// "I" is a persona name like any other.
Given("I am a {role}", (role, { participants }) => participants.bind("I", role));

When("{participant} adds a {word} to the basket", async (customer, drink) => {
  await customer.page.goto(MenuPage.path);
  await customer.on(MenuPage).items.named(drink).add.click();
});

Then("{participant} sees {participant}'s ticket", async (barista, customer) => {
  await barista.page.goto(OrderBoard.path);
  await barista.on(OrderBoard).tickets.named(customer.name).locator.waitFor();
});
