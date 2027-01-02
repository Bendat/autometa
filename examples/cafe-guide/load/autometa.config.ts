import { defineConfig } from "@autometa/autometa/config";
import { CAFE_URL } from "./cafe";

// A load of the café, kept apart from the guide's project: `autometa perf -c load/autometa.config.ts -e load`.
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["suite.ts", "steps.ts"] },
    reporting: { mask: { fields: ["**.customer"] } },
    openapi: { specs: { cafe: { source: "../openapi.json" } } },
  },
  environments: {
    load: {
      perf: {
        targets: [CAFE_URL],
        // Customers read the menu all along, and a rush of orders joins them after five seconds. About 26 s in all.
        groups: {
          menu: { select: "@menu", model: { kind: "closed", vus: 4, duration: "26s", pacing: "200ms" } },
          orders: {
            select: "@orders",
            startAt: "6s",
            model: {
              kind: "open",
              maxVus: 10,
              stages: [
                { duration: "6s", target: 30 },
                { duration: "10s", target: 30 },
                { duration: "4s", target: 0 },
              ],
            },
          },
        },
        periods: {
          "menu alone": { from: "0s", to: "6s", baseline: true },
          "order rush": { from: "12s", to: "22s" },
        },
        // Generous bounds: this runs on shared CI machines.
        thresholds: {
          run: { errorRate: "< 1%" },
          operations: { listMenu: { p95: "< 500ms" }, submitOrder: { p95: "< 500ms" } },
        },
      },
    },
  },
});
