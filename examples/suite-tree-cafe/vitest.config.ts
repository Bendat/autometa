import { defineConfig } from "vitest/config";
import { autometa } from "@autometa/vitest-plugins";

// A made-up token for the "relay token is kept out of the report" scenario. Set here, not in the scripts, so it works on every OS.
process.env.CAFE_RELAY_TOKEN ??= "relay-token-not-real-0001";

// `pnpm run features:vitest`: the plugin turns each feature file into a test file.
export default defineConfig({
  plugins: [autometa()],
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.feature"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
