import { defineConfig } from "@autometa/autometa/config";

// The config file itself throws while it loads: `autometa run` reports AM1002 and exits 3.
const endpoint = process.env.ORDERS_API_URL;
if (!endpoint) {
  throw new Error("ORDERS_API_URL is not set");
}

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["../features"], steps: ["../src/steps"] },
  },
});
