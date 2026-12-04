// The date scenarios compare UTC and local calendar days, so pin a zone west of
// UTC. Jest workers inherit it from this process.
process.env.TZ = "America/New_York";

/** @type {import('jest').Config} */
module.exports = {
  transform: {
    "^.+\\.feature$": "@autometa/jest-transformer",
    "^.+\\.tsx?$": [
      "ts-jest",
      {
        useESM: true,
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
