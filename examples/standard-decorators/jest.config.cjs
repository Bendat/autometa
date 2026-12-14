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
