/**
 * Runs the same fixture features under Jest: `pnpm run features:jest`.
 * Set HOOK_SEMANTICS_RUNNER=jest so autometa.config.ts selects the Jest runner.
 *
 * @type {import('jest').Config}
 */
module.exports = {
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        useESM: true,
        diagnostics: false,
      },
    ],
  },
  testMatch: ["<rootDir>/features/**/*.feature"],
  moduleFileExtensions: ["ts", "tsx", "js", "jsx", "json", "feature"],
  extensionsToTreatAsEsm: [".ts"],
  testEnvironment: "node",
  rootDir: ".",
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1",
  },
};
