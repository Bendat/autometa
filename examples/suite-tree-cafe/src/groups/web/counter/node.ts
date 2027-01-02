import { slot } from "@autometa/autometa";
import { defineRoles, participants } from "@autometa/playwright/ui";

import { web } from "../node";
import { startShop } from "./shop";
import { signInAs } from "./ui";

/** The café's roles: the vocabulary `{participant}` and `{role}` are typed by. */
export const cafeRoles = defineRoles("customer", "barista");

/**
 * The module `web/counter`: two people in one scenario, a customer and a barista, each with a browser context of their
 * own, made from the browser of Playwright's `context`. Each role signs in once per worker, and the barista works on a
 * tablet.
 */
export const counter = web.module("counter", {
  playwright: ["context"],
  parameterTypes: [cafeRoles.participant, cafeRoles.role],
  state: { order: slot<string>() },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // The café's site, started once per worker.
        shop: fixture(
          async ({ cleanup }) => {
            const shop = await startShop();
            cleanup.add("stop the café's site", () => shop.close());
            return shop;
          },
          { scope: "worker" }
        ),
      },
      {
        // A function of the world, so the options can read the site's address.
        participants: participants(cafeRoles, ({ app }) => ({
          roles: {
            customer: { baseURL: app.shop.url, signIn: signInAs("johnny@cafe.test") },
            barista: { baseURL: app.shop.url, signIn: signInAs("sara@staff.cafe.test"), device: "iPad (gen 7) landscape" },
          },
        })),
      }
    );
  },
});
export const { Given, When, Then } = counter;
