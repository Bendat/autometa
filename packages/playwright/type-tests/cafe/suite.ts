// The café's suite (UI-B): roles as a vocabulary, and the participants fixture, with `env` typed where the options are
// written.
import { defineEnv, defineSuite, e } from "@autometa/suite-tree";
import "@autometa/playwright-loader/world";
import { defineRoles, participants } from "@autometa/playwright/ui";
import { signInAs } from "./ui/behaviours";

const cafeEnv = defineEnv({
  SHOP_URL: e.url(),
  STAFF_URL: e.url(),
  CUSTOMER_EMAIL: e.string(),
  CUSTOMER_PASSWORD: e.string().secret(),
  BARISTA_EMAIL: e.string(),
  BARISTA_PASSWORD: e.string().secret(),
});

export const root = defineSuite({ env: cafeEnv });

/** The café's roles: the vocabulary `{participant}` and `{role}` are typed by. */
export const cafeRoles = defineRoles("customer", "barista");

export const shop = root.group("shop", {
  // The participants' contexts are made from the browser of Playwright's `context`.
  playwright: ["context"],
  parameterTypes: [cafeRoles.participant, cafeRoles.role],
  fixtures() {
    return {
      // Like `httpClient`: a function of the world, so `env` is typed here.
      participants: participants(cafeRoles, ({ env }) => ({
        roles: {
          customer: { baseURL: env.SHOP_URL, signIn: signInAs(env.CUSTOMER_EMAIL, env.CUSTOMER_PASSWORD) },
          barista: {
            baseURL: env.STAFF_URL,
            signIn: signInAs(env.BARISTA_EMAIL, env.BARISTA_PASSWORD),
            device: "iPad (gen 7) landscape",
          },
        },
        patience: "10s",
      })),
    };
  },
});
export const { Given, When, Then } = shop;
