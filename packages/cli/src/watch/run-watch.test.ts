import { Command } from "commander";
import { describe, expect, it } from "vitest";

import { registerRunCommand, type RunCommandOptions } from "../commands/run";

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
        noExclude: true,
        retries: 2,
        repeat: 3,
        workers: 4,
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
      "--no-exclude",
      "--retries",
      "2",
      "--repeat",
      "3",
      "--workers",
      "4",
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
    expect(watchChildArgv({ watch: true, retries: 0, dryRun: false, preflight: true, noExclude: false })).toEqual([
      "run",
      "--standalone",
      "--retries",
      "0",
    ]);
  });

  it("carries a worker count of `auto` as it was written", () => {
    expect(watchChildArgv({ watch: true, workers: "auto" })).toEqual(["run", "--standalone", "--workers", "auto"]);
  });

  describe("every option of `autometa run`", () => {
    /**
     * One option set that makes the child take each flag of `run`, by its long name. The flags are listed against the command's
     * own options below, so an option added to `run` and not listed here fails this spec until the child repeats it or the list
     * says why it does not.
     */
    const carried: Readonly<Record<string, { readonly given: RunCommandOptions; readonly argv: readonly string[] }>> = {
      "--cache-dir": { given: { cacheDir: ".cache" }, argv: ["--cache-dir", ".cache"] },
      "--dry-run": { given: { dryRun: true }, argv: ["--dry-run"] },
      "--tags": { given: { tags: "@smoke" }, argv: ["--tags", "@smoke"] },
      "--no-exclude": { given: { noExclude: true }, argv: ["--no-exclude"] },
      "--retries": { given: { retries: 2 }, argv: ["--retries", "2"] },
      "--repeat": { given: { repeat: 3 }, argv: ["--repeat", "3"] },
      "--workers": { given: { workers: 2 }, argv: ["--workers", "2"] },
      "--format": { given: { formats: ["messages"] }, argv: ["--format", "messages"] },
      "--verbose": { given: { verbose: true }, argv: ["--verbose"] },
      "--strict": { given: { strict: true }, argv: ["--strict"] },
      "--no-preflight": { given: { preflight: false }, argv: ["--no-preflight"] },
      "--config": { given: { configPath: "autometa.config.ts" }, argv: ["--config", "autometa.config.ts"] },
      "--environment": { given: { environment: "ci" }, argv: ["--environment", "ci"] },
      "--group": { given: { groups: ["shop"] }, argv: ["--group", "shop"] },
      "--module": { given: { modules: ["cart"] }, argv: ["--module", "cart"] },
    };

    /** The options the child does not repeat, each for a reason: it is the child's own, or it names another runtime. */
    const notCarried: Readonly<Record<string, string>> = {
      "--watch": "the child is one run: the supervisor is what watches",
      "--standalone": "the child always runs on the standalone runtime, so it is always written",
      "--handover": "passes runner arguments to a native runner, which a standalone child has none of",
    };

    const runOptions = (): string[] => {
      const command = registerRunCommand(new Command());
      return command.options.map((option) => option.long ?? option.short ?? option.flags);
    };

    it("lists every option the command has, as carried or as not carried with a reason", () => {
      const known = [...Object.keys(carried), ...Object.keys(notCarried)].sort();
      expect(runOptions().sort()).toEqual(known);
    });

    it.each(Object.entries(carried))("passes %s to the child", (_flag, { given, argv }) => {
      const child = watchChildArgv({ watch: true, ...given });
      expect(child.slice(0, 2)).toEqual(["run", "--standalone"]);
      expect(child.slice(2)).toEqual(argv);
    });

    it("never passes --watch to the child, so the child is one run", () => {
      expect(watchChildArgv({ watch: true })).not.toContain("--watch");
    });
  });
});
