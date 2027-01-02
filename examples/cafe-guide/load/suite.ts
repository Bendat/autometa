import { defineSuite, httpClient, response, type HTTPResponse } from "@autometa/autometa";
import { startCafeApi } from "../src/cafe-api/server";
import { CAFE_KEY, CAFE_PORT } from "./cafe";

export interface OrderReply {
  readonly id: string;
  readonly drink: string;
  readonly status: string;
}

export const root = defineSuite({
  state: { order: response<HTTPResponse<OrderReply>>("Place Order") },
  fixtures({ fixture, layers }) {
    return layers(
      {
        // Started once in the load's process, and stopped when the load ends.
        cafe: fixture(
          async ({ cleanup }) => {
            const api = await startCafeApi({ apiKey: CAFE_KEY, port: CAFE_PORT });
            cleanup.add("stop the café API", () => api.close());
            return api;
          },
          { scope: "worker" }
        ),
      },
      {
        http: httpClient(
          ({ app }) => ({ baseUrl: app.cafe.url, headers: { "api-key": CAFE_KEY }, spec: "cafe" }),
          { scope: "worker" }
        ),
      }
    );
  },
});

export const { When, Then } = root;
