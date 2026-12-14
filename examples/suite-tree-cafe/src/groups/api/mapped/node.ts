import { httpOutcomeSteps } from "@autometa/autometa/http/steps";
import { api } from "../node";
import {
  cafeOrderSteps,
  cafeSpec,
  cafeSpecSteps,
  loyaltyCardSteps,
  loyaltySpec,
} from "../../../packs/cafe-http-steps";

/**
 * `api/mapped`: demonstrates Tier 2 mapped HTTP steps (`defineHttpSteps` + `httpOutcomeSteps`) alongside
 * multi-service OpenAPI spec routing (D-92) and `.with({ http: "loyaltyApi" })` rename re-targeting.
 */
export const mapped = api.module("mapped", {
  use: [
    cafeOrderSteps,
    loyaltyCardSteps.with({ http: "loyaltyApi" }),
    cafeSpecSteps.with({ clients: ["http", "loyaltyApi"] }),
    httpOutcomeSteps,
  ],
  fixtures({ layers, override }) {
    return layers(
      {
        http: override(({ http }) => http.withSpec(cafeSpec)),
      },
      {
        loyaltyApi: override(({ http, env, app }) =>
          http
            .with({
              baseUrl: env.LOYALTY_URL ?? app.stub.loyaltyUrl,
              headers: { "x-loyalty-key": env.CAFE_LOYALTY_KEY ?? "demo-loyalty-key" },
              spec: loyaltySpec,
            })
            .withoutHeader("api-key")
        ),
      }
    );
  },
});

export const { Given, When, Then } = mapped;
