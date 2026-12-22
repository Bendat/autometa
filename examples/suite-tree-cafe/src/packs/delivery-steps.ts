import { defineHttpSteps } from "@autometa/autometa/http/steps";
import { pubsubPush } from "@autometa/autometa/http/envelopes";

/**
 * The cafe consumes events: its supplier publishes each delivery to a queue, and a push subscription POSTs it to the cafe.
 * The envelope is named once, so a mapping says what is in the message and not how it is delivered. What the cafe
 * publishes in turn is pulled from a queue, and read with the same envelope.
 */
export const deliverySteps = defineHttpSteps("deliveries", {
  responses: {
    notice: "Delivery Notice",
    stockroom: "Stockroom Messages",
  },
  envelope: pubsubPush({ subscription: "projects/corner-cafe/subscriptions/deliveries" }),
  actions: {
    "the supplier announces a delivery of {int} cartons of {string}": {
      args: ["cartons", "item"],
      request: "POST /events/deliveries",
      // Sent as the `data` of a Pub/Sub message, inside the push delivery.
      message: { item: "#(item)", cartons: "#(cartons)" },
      attributes: { supplier: "the-dairy" },
      storeAs: "notice",
    },
    "the stockroom collects its messages about the delivery": {
      request: "GET /events/stockroom/{delivery}",
      path: { delivery: "#(notice.data.delivery)" },
      storeAs: "stockroom",
    },
  },
  checks: {
    "the delivery is booked in": { response: "notice", status: 200 },
    "the delivery notice is turned away": { response: "notice", status: 400, contains: { error: "VALIDATION_FAILED" } },
    "the stockroom is told that {int} cartons of {string} arrived": {
      args: ["cartons", "item"],
      response: "stockroom",
      status: 200,
      // The answer is a pull: each element of `receivedMessages` is a message, and the check reads inside the first.
      message: { at: "receivedMessages[0]" },
      contains: { type: "stock.received", item: "#(item)", cartons: "#(cartons)" },
      check: (_response, { message, ensure }) => ensure(message?.attributes?.["supplier"]).toBe("the-dairy"),
    },
  },
});
