// A made-up token for the "relay token is kept out of the report" scenario. Set here, not in the scripts, so it works on every OS.
process.env.CAFE_RELAY_TOKEN ??= "relay-token-not-real-0001";

/**
 * `pnpm run features:jest`: the transformer turns each feature file into a test file.
 *
 * @type {import('jest').Config}
 */
module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  testMatch: ["<rootDir>/src/**/*.feature"],
  moduleFileExtensions: ["ts", "js", "json", "feature"],
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.ts$": "<rootDir>/ts-transform.cjs",
  },
};
