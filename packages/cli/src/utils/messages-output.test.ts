import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { clearSecrets, registerEnvironmentSecrets, registerSecrets } from "@autometa/env";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AM1012,
  DEFAULT_MESSAGES_PATH,
  FormatOptionError,
  buildCatalogue,
  parseFormatSpecs,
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

  it("names a definition by the id the project model gives it, not the builder's counter, and lists it once", () => {
    const step = { id: "step-7", expression: "I order {int} espresso", source: { file: "/repo/src/steps/orders.ts", line: 8 } };
    const copy = { ...step, id: "step-31" };
    const hook = { id: "hook-2", type: "beforeScenario", description: "reset" };
    const ids = new Map<object, string>([
      [step, "3f9a1c0b7d21"],
      [copy, "3f9a1c0b7d21"],
      [hook, "a41c88e02f6d"],
    ]);
    expect(buildCatalogue([environment([step], [hook]), environment([copy], [hook])], toProjectPath, ids)).toEqual({
      steps: [{ id: "3f9a1c0b7d21", expression: "I order {int} espresso", uri: "src/steps/orders.ts", line: 8 }],
      hooks: [{ id: "a41c88e02f6d", kind: "beforeScenario", name: "reset" }],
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

describe("buildCatalogue for a suite tree", () => {
  const toProjectPath = (file: string) => file.replace("/repo/", "");
  const plan = (steps: { id: string }[], hooks: { id: string }[]) => ({
    stepsById: new Map(steps.map((step) => [step.id, step])) as never,
    hooksById: new Map(hooks.map((hook) => [hook.id, hook])) as never,
  });

  it("lists what the feature plans carry, once each, with the project-relative reference the plan records", () => {
    const step = { id: "3f9a1c0b7d21", expression: "I order {int} espresso", source: { file: "/repo/src/suite.ts", line: 8 } };
    const hook = { id: "a41c88e02f6d", type: "beforeScenario", source: { file: "/repo/src/suite.ts", line: 12 } };
    // Two features share the same definitions: the plans hold the same ids.
    expect(buildCatalogue([], toProjectPath, new Map(), [plan([step], [hook]), plan([{ ...step }], [{ ...hook }])])).toEqual({
      steps: [{ id: "3f9a1c0b7d21", expression: "I order {int} espresso", uri: "src/suite.ts", line: 8 }],
      hooks: [{ id: "a41c88e02f6d", kind: "beforeScenario", uri: "src/suite.ts", line: 12 }],
    });
  });

  it("leaves a reference outside the project out, and passes on the hooks the executor registered for itself", () => {
    const step = { id: "s1", expression: "x", source: { file: "../packages/http/dist/index.cjs", line: 4 } };
    expect(buildCatalogue([], (file) => file, new Map(), [plan([step], [])], ["hook-2", "hook-3"])).toEqual({
      steps: [{ id: "s1", expression: "x" }],
      hooks: [],
      internalHooks: ["hook-2", "hook-3"],
    });
  });
});

describe("buildCatalogue on Windows paths", () => {
  const environment = (step: unknown) =>
    ({ getPlan: () => ({ stepsById: new Map([["s1", step]]), hooksById: new Map() }) }) as never;

  it.each([
    ["backslashes", "..\\..\\packages\\scopes\\dist\\index.cjs"],
    ["a mix of separators", "..\\shared/steps.ts"],
    ["another drive", "D:/shared/steps.ts"],
    ["an absolute path", "/shared/steps.ts"],
  ])("leaves out a source outside the project written with %s", (_name, file) => {
    const step = { id: "s1", expression: "x", source: { file, line: 1 } };
    expect(buildCatalogue([environment(step)], (value) => value).steps).toEqual([{ id: "s1", expression: "x" }]);
  });

  it("keeps a project source written with backslashes, as forward slashes", () => {
    const step = { id: "s1", expression: "x", source: { file: "src\\steps\\orders.ts", line: 4 } };
    expect(buildCatalogue([environment(step)], (value) => value).steps).toEqual([
      { id: "s1", expression: "x", uri: "src/steps/orders.ts", line: 4 },
    ]);
  });
});

describe("startMessagesOutput", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    clearSecrets();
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

  it("writes a feature that failed before its scenarios ran as a failed test-run hook (issue 617)", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "login.feature"), "Feature: Signing in\n\n  Scenario: A member signs in\n    Given the sign-in page is open\n");
    const output = startMessagesOutput({
      spec: { format: "messages", path: "run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: ["login.feature"],
      catalogue: {},
      featureFailures: [{ uri: "login.feature", code: "AM2112", node: "api", error: new Error("AM2112: no steps environment") }],
    });
    output?.finish({ success: false });
    const lines = readFileSync(join(dir, "run.ndjson"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.map((line) => Object.keys(line)[0])).toEqual([
      "meta",
      "source",
      "gherkinDocument",
      "pickle",
      "hook",
      "testRunStarted",
      "testRunHookStarted",
      "attachment",
      "testRunHookFinished",
      "testRunFinished",
    ]);
    expect(lines.find((line) => line.testRunHookFinished).testRunHookFinished.result.status).toBe("FAILED");
    expect(JSON.parse(lines.find((line) => line.attachment).attachment.body)).toMatchObject({ uri: "login.feature", code: "AM2112", node: "api" });
    expect(lines.at(-1).testRunFinished.success).toBe(false);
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
    });
    expect(output).toBeUndefined();
    expect(existsSync(join(dir, "blocker", "run.ndjson"))).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^AM3104 warning: Could not write ".*run\.ndjson": .*The run continues without a messages file\.$/));
  });

  it("does not mask settings that only have a secret-looking name", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "refresh.feature"), "Feature: Refresh\n\n  Scenario: Keep the session\n    Given refresh is false and the ttl is 3600\n");
    registerEnvironmentSecrets({ AUTH_TOKEN_REFRESH: "false", TOKEN_TTL: "3600", SERVICE_TOKEN: "tok-secret-9876" });
    const output = startMessagesOutput({
      spec: { format: "messages", path: "run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: ["refresh.feature"],
      catalogue: {},
    });
    output?.finish({ success: true });
    const text = readFileSync(join(dir, "run.ndjson"), "utf8");
    expect(text).toContain("refresh is false and the ttl is 3600");
  });

  it("masks secret environment values in the source it writes, registered when the run started, not by the stream", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "login.feature"), "Feature: Login\n\n  Scenario: Sign in\n    Given I sign in with token tok-secret-1\n");
    registerEnvironmentSecrets({ SERVICE_TOKEN: "tok-secret-1" });
    const output = startMessagesOutput({
      spec: { format: "messages", path: "run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: ["login.feature"],
      catalogue: {},
    });
    output?.finish({ success: true });
    const text = readFileSync(join(dir, "run.ndjson"), "utf8");
    expect(text).not.toContain("tok-secret-1");
    expect(text).toContain("I sign in with token ‹SERVICE_TOKEN›");
    expect(text).not.toContain("***");
  });

  it("masks a .secret() value the env registered, with the same mask, not only variables with a secret-looking name", () => {
    dir = mkdtempSync(join(tmpdir(), "autometa-messages-output-"));
    writeFileSync(join(dir, "login.feature"), "Feature: Login\n\n  Scenario: Sign in\n    Given I sign in with pin hunter2-pin-value and token tok-secret-1\n");
    registerSecrets({ SIGN_IN_PIN: "hunter2-pin-value" });
    registerEnvironmentSecrets({ SERVICE_TOKEN: "tok-secret-1" });
    const output = startMessagesOutput({
      spec: { format: "messages", path: "run.ndjson" },
      cwd: dir,
      projectRoot: dir,
      features: ["login.feature"],
      catalogue: {},
    });
    output?.finish({ success: true });
    const text = readFileSync(join(dir, "run.ndjson"), "utf8");
    expect(text).toContain("I sign in with pin ‹SIGN_IN_PIN› and token ‹SERVICE_TOKEN›");
    expect(text).not.toMatch(/hunter2-pin-value|tok-secret-1|\*\*\*/);
  });
});
