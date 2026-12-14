import { describe, expect, it } from "vitest";

import { watchChildArgv } from "./run-watch";

describe("watchChildArgv", () => {
  it("repeats the command on the standalone runtime, without --watch", () => {
    expect(watchChildArgv({ watch: true })).toEqual(["run", "--standalone"]);
  });

  it("carries every option of the command, and the paths last", () => {
    expect(
      watchChildArgv({
        watch: true,
        dryRun: true,
        tags: "@smoke and not @slow",
        retries: 2,
        repeat: 3,
        formats: ["messages:out/run.ndjson"],
        verbose: true,
        strict: true,
        preflight: false,
        configPath: "autometa.config.ts",
        cacheDir: ".cache",
        environment: "ci",
        groups: ["shop", "admin"],
        modules: ["cart"],
        patterns: ["features/orders.feature", "features/bills"],
      })
    ).toEqual([
      "run",
      "--standalone",
      "--dry-run",
      "--tags",
      "@smoke and not @slow",
      "--retries",
      "2",
      "--repeat",
      "3",
      "--format",
      "messages:out/run.ndjson",
      "--verbose",
      "--strict",
      "--no-preflight",
      "--config",
      "autometa.config.ts",
      "--cache-dir",
      ".cache",
      "--environment",
      "ci",
      "--group",
      "shop",
      "--group",
      "admin",
      "--module",
      "cart",
      "features/orders.feature",
      "features/bills",
    ]);
  });

  it("leaves out an option that was not given", () => {
    expect(watchChildArgv({ watch: true, retries: 0, dryRun: false, preflight: true })).toEqual(["run", "--standalone", "--retries", "0"]);
  });
});
