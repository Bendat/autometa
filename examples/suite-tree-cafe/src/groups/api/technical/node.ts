import { provide } from "@autometa/autometa";
import { httpOutcomeSteps, httpSteps } from "@autometa/autometa/http/steps";
import { http } from "../../../tokens";
import { api } from "../node";
import { BaristaSession } from "./barista-session";
import { ordersApi as ordersApiOf } from "./orders-api";

// #region functions
/** Functions a placeholder may call besides the built-ins: `#(cents('4.5'))` is `450`. */
const functions = { cents: (amount: unknown) => Math.round(Number(amount) * 100) };
// #endregion functions

/**
 * `api/technical`: the technical HTTP steps, where the route, the verb and the status are in the feature text.
 *
 * Everything that every request of the module shares lives on the client, which a request draft would forget after
 * its first call: `ordersApi` is the root's `http` (so the base URL and the `api-key` come from the env, as everywhere
 * in the cafe) with the barista's bearer token and an `accept` header added. The token is a fixture of the module: a
 * barista signs in once for each feature file, and the client carries the token from then on.
 *
 * `httpSteps.with(...)` points the steps at that client, says where the payload files are, gives the check tables
 * the name `response error` for the `error` field, names the response `orders response` in messages and for
 * `httpOutcomeSteps`, which the module attaches too, and adds the `cents` function to the ones a placeholder can call.
 */
export const technical = api.module("technical", {
  // #region attach
  use: [
    httpSteps.with({
      http: "ordersApi",
      payloadDir: "src/groups/api/technical/payloads",
      fields: { "response error": "error" },
      responsePhrase: "orders response",
      functions,
    }),
    httpOutcomeSteps,
  ],
  // #endregion attach
  // #region client
  fixtures({ layers }) {
    return layers(
      // #region token
      // Signs in once for each feature file (Karate's callonce) and keeps the token for its scenarios: the class says so.
      { barista: provide(BaristaSession) },
      // #endregion token
      { ordersApi: provide.factory(ordersApiOf, { deps: [http, BaristaSession] }) }
    );
  },
  // #endregion client
});
