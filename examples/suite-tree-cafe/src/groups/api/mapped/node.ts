import { httpOutcomeSteps } from "@autometa/autometa/http/steps";
import { api } from "../node";
import { loyaltyClient } from "../loyalty-client";
import {
  cafeOrderSteps,
  cafeSpec,
  cafeSpecSteps,
  loyaltyCardSteps,
  loyaltySpec,
} from "../../../packs/cafe-http-steps";
import { cardDeskSteps } from "../../../packs/card-desk-steps";

/**
 * `api/mapped`: demonstrates Tier 2 mapped HTTP steps (`defineHttpSteps` + `httpOutcomeSteps`) alongside
 * multi-service OpenAPI spec routing (D-92) and `.with({ http: "loyaltyApi" })` rename re-targeting. `cardDeskSteps` is
 * anchored on `api` and reads its client from a class.
 */
export const mapped = api.module("mapped", {
  use: [
    cafeOrderSteps,
    loyaltyCardSteps.with({ http: "loyaltyApi" }),
    cafeSpecSteps.with({ clients: ["http", "loyaltyApi"] }),
    cardDeskSteps,
    httpOutcomeSteps,
  ],
  fixtures({ layers, override }) {
    return layers(
      {
        http: override(({ http }) => http.withSpec(cafeSpec)),
      },
      {
        loyaltyApi: override(({ http, env, app }) => loyaltyClient(http, env, app.stub, { fallbackKey: "demo-loyalty-key", spec: loyaltySpec })),
      }
    );
  },
});

export const { Given, When, Then } = mapped;
