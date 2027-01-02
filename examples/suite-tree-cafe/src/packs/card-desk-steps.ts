import { defineHttpSteps } from "@autometa/autometa/http/steps";
import { api } from "#groups/api";

/**
 * A mapped pack anchored on the `api` group. The client it sends through is held by a class (`LoyaltyCards`), so `http`
 * reads it from the world, typed from the anchor: no fixture has to exist only to expose it.
 */
export const cardDeskSteps = defineHttpSteps(api, "card-desk", {
  http: (world) => world.app.loyaltyCards.client,
  responses: { desk: "Desk Card" },
  actions: {
    // No `storeAs`: nothing reads this answer. It is setup, so it must still succeed.
    "the desk has already pulled the card of {string}": {
      args: ["holder"],
      keyword: "Given",
      request: "GET /cards/{holder}",
    },
    "the desk looks up the card of {string}": {
      args: ["holder"],
      request: "GET /cards/{holder}",
      storeAs: "desk",
    },
  },
  checks: {
    "the desk sees {int} stamps": {
      args: ["stamps"],
      response: "desk",
      status: 200,
      contains: { stamps: "#(stamps)" },
    },
  },
});
