import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AM1012,
  DEFAULT_MESSAGES_PATH,
  FormatOptionError,
  buildCatalogue,
  parseFormatSpecs,
  secretValuesFromEnvironment,
  startMessagesOutput,
} from "./messages-output";

describe("parseFormatSpecs", () => {
  it("returns nothing when --format is not given", () => {
    expect(parseFormatSpecs([])).toEqual([]);
  });

  it("uses reports/run.ndjson when messages has no path", () => {
    expect(parseFormatSpecs(["messages"])).toEqual([{ format: "messages", path: DEFAULT_MESSAGES_PATH }]);
  });

  it("takes everything after the first colon as the path, so a drive letter survives", () => {
    expect(parseFormatSpecs(["messages:out/run.ndjson"])).toEqual([{ format: "messages", path: "out/run.ndjson" }]);
    expect(parseFormatSpecs(["messages:C:\\runs\\run.ndjson"])).toEqual([
      { format: "messages", path: "C:\\runs\\run.ndjson" },
    ]);
  });

  it("rejects an unsupported format with AM1012 and exit code 2", () => {
    try {
      parseFormatSpecs(["junit:report.xml"]);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(FormatOptionError);
      const coded = error as FormatOptionError;
      expect(coded.code).toBe(AM1012);
      expect(coded.exitCode).toBe(2);
      expect(coded.message).toBe(
        'AM1012 error: Unsupported format "junit" (from --format junit:report.xml). The only supported format is "messages", for example --format messages:reports/run.ndjson.'
      );
    }
  });

  it("rejects an empty path", () => {
    expect(() => parseFormatSpecs(["messages:  "])).toThrowError(/AM1012 error: The format "messages" has an empty path/);
  });

  it("rejects messages given twice", () => {
    expect(() => parseFormatSpecs(["messages:a.ndjson", "messages:b.ndjson"])).toThrowError(
      /AM1012 error: The format "messages" is given more than once/
    );
  });
});

describe("secretValuesFromEnvironment", () => {
  it("keeps the values of variables whose names look like secrets", () => {
    expect(
      secretValuesFromEnvironment({
        API_TOKEN: "tok-123",
        db_password: "hunter22",
        STRIPE_API_KEY: "sk-abc",
        PATH: "/usr/bin",
        EMPTY_SECRET: "",
        UNSET_TOKEN: undefined,
      })
    ).toEqual(["tok-123", "hunter22", "sk-abc"]);
  });
});

describe("buildCatalogue", () => {
  const environment = (steps: unknown[], hooks: unknown[]) =>
    ({
      getPlan: () => ({
        stepsById: new Map((steps as { id: string }[]).map((step) => [step.id, step])),
        hooksById: new Map((hooks as { id: string }[]).map((hook) => [hook.id, hook])),
      }),
    }) as never;
  const toProjectPath = (file: string) => file.replace("/repo/", "");

  it("lists steps and hooks once, relative to the project root", () => {
    const step = { id: "s1", expression: "I order {int} espresso", source: { file: "/repo/src/steps/orders.ts", line: 8 } };
    const hook = { id: "h1", type: "beforeScenario", description: "reset", source: { file: "/repo/src/hooks.ts", line: 3 } };
    expect(buildCatalogue([environment([step], [hook]), environment([step], [hook])], toProjectPath)).toEqual({
      steps: [{ id: "s1", expression: "I order {int} espresso", uri: "src/steps/orders.ts", line: 8 }],
      hooks: [{ id: "h1", kind: "beforeScenario", name: "reset", uri: "src/hooks.ts", line: 3 }],
    });
  });

  it("leaves out a source that lies outside the project", () => {
    const step = { id: "s1", expression: "x", source: { file: "../packages/scopes/dist/index.cjs", line: 572 } };
    const hook = { id: "h1", type: "afterStep" };
    expect(buildCatalogue([environment([step], [hook])], (file) => file)).toEqual({
      steps: [{ id: "s1", expression: "x" }],
      hooks: [{ id: "h1", kind: "afterStep" }],
    });
  });
});

describe("startMessagesOutput", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
      dir = undefined;
    }
  });

  it("writes meta first and testRunFinished last, creating the folder", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "ordering.feature"), "Feature: Ordering coffee\n\n  Scenario: Order\n    Given the coffee bar is open\n");
    const output = startMessagesOutput({
      spec: { format: "messages", path: "reports/run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: ["ordering.feature"],
      catalogue: {},
      env: {},
    });
    expect(output?.path).toBe(join(dir, "reports", "run.ndjson"));
    output?.finish({ success: true });
    output?.finish({ success: true });
    const lines = readFileSync(join(dir, "reports", "run.ndjson"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(Object.keys(lines[0])).toEqual(["meta"]);
    expect(lines.map((line) => Object.keys(line)[0])).toEqual([
      "meta",
      "source",
      "gherkinDocument",
      "pickle",
      "testRunStarted",
      "testRunFinished",
    ]);
    expect(lines.at(-1).testRunFinished.success).toBe(true);
  });

  it("warns with AM3104 and returns nothing when the file cannot be opened", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "blocker"), "not a folder");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const output = startMessagesOutput({
      spec: { format: "messages", path: "blocker/run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: [],
      catalogue: {},
      env: {},
    });
    expect(output).toBeUndefined();
    expect(existsSync(join(dir, "blocker", "run.ndjson"))).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^AM3104 warning: Could not write ".*run\.ndjson": .*The run continues without a messages file\.$/));
  });

  it("masks secret environment values in the source it writes", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "login.feature"), "Feature: Login\n\n  Scenario: Sign in\n    Given I sign in with token tok-secret-1\n");
    const output = startMessagesOutput({
      spec: { format: "messages", path: "run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: ["login.feature"],
      catalogue: {},
      env: { SERVICE_TOKEN: "tok-secret-1" },
    });
    output?.finish({ success: true });
    const text = readFileSync(join(dir, "run.ndjson"), "utf8");
    expect(text).not.toContain("tok-secret-1");
    expect(text).toContain("I sign in with token ***");
  });
});
