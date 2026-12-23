import { describe, expect, it } from "vitest";

import { parseCommandLine, spreadCoverage } from "./command-line.js";

describe("spreadCoverage", () => {
  it("makes every word after --coverage, up to the next option, a coverage file", () => {
    expect(
      spreadCoverage([
        "run.ndjson",
        "--coverage",
        "a.json",
        "b.json",
        "--title",
        "T",
      ])
    ).toEqual([
      "run.ndjson",
      "--coverage=a.json",
      "--coverage=b.json",
      "--title",
      "T",
    ]);
  });

  it("treats --panel the same way, beside --coverage", () => {
    expect(
      spreadCoverage([
        "run.ndjson",
        "--panel",
        "a.mjs",
        "b.ts",
        "--coverage",
        "c.json",
        "--title",
        "T",
      ])
    ).toEqual([
      "run.ndjson",
      "--panel=a.mjs",
      "--panel=b.ts",
      "--coverage=c.json",
      "--title",
      "T",
    ]);
  });

  it("leaves a command line without --coverage alone", () => {
    const argv = ["run.ndjson", "-o", "out.html", "--accent", "plum"];
    expect(spreadCoverage(argv)).toEqual(argv);
  });
});

describe("parseCommandLine", () => {
  it("reads the run, the coverage files, the accent and the config", () => {
    const line = parseCommandLine([
      "reports/run.ndjson",
      "--coverage",
      "a.coverage.json",
      "b.coverage.json",
      "--accent",
      "plum",
      "-c",
      "autometa.config.ts",
      "-e",
      "ci",
    ]);
    expect(line).toMatchObject({
      messages: ["reports/run.ndjson"],
      coverage: ["a.coverage.json", "b.coverage.json"],
      accent: "plum",
      config: "autometa.config.ts",
      environment: "ci",
      usageError: false,
    });
  });

  it("takes a repeated --coverage as well", () => {
    expect(
      parseCommandLine([
        "run.ndjson",
        "--coverage",
        "a.json",
        "--coverage",
        "b.json",
      ]).coverage
    ).toEqual(["a.json", "b.json"]);
  });

  it("reads --panel as one or more files, and has none unless it is given", () => {
    expect(
      parseCommandLine(["run.ndjson", "--panel", "a.mjs", "b.mjs", "--panel", "c.mjs"])
        .panel
    ).toEqual(["a.mjs", "b.mjs", "c.mjs"]);
    expect(parseCommandLine(["run.ndjson"]).panel).toEqual([]);
  });

  it("has no coverage unless it is given", () => {
    expect(parseCommandLine(["run.ndjson"]).coverage).toEqual([]);
  });

  it("reads --history, --append and --history-limit, and has none of them unless they are given", () => {
    expect(
      parseCommandLine([
        "run.ndjson",
        "--history",
        "reports/history.jsonl",
        "--append",
        "--history-limit",
        "20",
      ])
    ).toMatchObject({
      history: "reports/history.jsonl",
      append: true,
      historyLimit: "20",
      usageError: false,
    });
    expect(parseCommandLine(["run.ndjson"])).toMatchObject({
      history: undefined,
      append: false,
      historyLimit: undefined,
    });
  });

  it("is a usage error without a run, and when --coverage swallowed the run", () => {
    expect(parseCommandLine([]).usageError).toBe(true);
    expect(
      parseCommandLine(["--coverage", "a.json", "run.ndjson"]).usageError
    ).toBe(true);
  });

  it("takes every run it is given, wherever the other options stand", () => {
    expect(
      parseCommandLine(["a.ndjson", "b.ndjson", "-o", "all.html", "c.ndjson"])
    ).toMatchObject({
      messages: ["a.ndjson", "b.ndjson", "c.ndjson"],
      out: "all.html",
      usageError: false,
    });
  });

  it("answers --help", () => {
    expect(parseCommandLine(["--help"]).help).toBe(true);
  });
});
