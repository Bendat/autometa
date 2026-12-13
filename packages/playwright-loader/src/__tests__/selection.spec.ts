import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isDiagnosticError } from "@autometa/errors";
import { afterEach, beforeAll, afterAll, describe, expect, it } from "vitest";

import { load } from "../loader";
import { FEATURES_ENV_VAR, readSelection, isSelected } from "../selection";

let dir: string;
const FEATURE = "Feature: F\n  Scenario: S\n    Given a step\n";

beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "pw-selection-")));
  writeFileSync(join(dir, "package.json"), "{}");
  writeFileSync(join(dir, "a.feature"), FEATURE);
  writeFileSync(join(dir, "b.feature"), FEATURE);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  delete process.env[FEATURES_ENV_VAR];
});

let lists = 0;
/** Writes a selection file, as `autometa run` does, and returns its path. */
const listFile = (content: unknown): string => {
  const file = join(dir, `selection-${lists++}.json`);
  writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content));
  return file;
};

const loadFeature = async (name: string): Promise<string> => {
  const result = await load(
    pathToFileURL(join(dir, name)).href,
    { conditions: [], importAttributes: {}, format: "autometa-feature" },
    async () => {
      throw new Error("not reached");
    }
  );
  return String(result.source);
};

describe("readSelection", () => {
  it("is undefined when AUTOMETA_FEATURES is not set, or blank", () => {
    expect(readSelection({})).toBeUndefined();
    expect(readSelection({ [FEATURES_ENV_VAR]: "  " })).toBeUndefined();
  });

  it("reads the JSON list in the file the CLI writes", () => {
    expect(readSelection({ [FEATURES_ENV_VAR]: listFile([join(dir, "a.feature")]) })?.has(join(dir, "a.feature"))).toBe(true);
  });

  it("reads the file once, however many features ask", () => {
    const file = listFile([join(dir, "a.feature")]);
    const first = readSelection({ [FEATURES_ENV_VAR]: file });
    writeFileSync(file, JSON.stringify([join(dir, "b.feature")]));

    expect(readSelection({ [FEATURES_ENV_VAR]: file })).toBe(first);
  });

  it("rejects a file that is missing or is not a list of paths with AM1020, naming the file and the variable", () => {
    expect(() => readSelection({ [FEATURES_ENV_VAR]: join(dir, "missing.json") })).toThrow(/^AM1020: The feature selection at ".*missing\.json" cannot be used: the file cannot be read \(ENOENT\)\. It was named by AUTOMETA_FEATURES/u);
    expect(() => readSelection({ [FEATURES_ENV_VAR]: listFile("not json") })).toThrow(/^AM1020: .* it is not a JSON list of feature file paths\. It was named by AUTOMETA_FEATURES/u);
    expect(() => readSelection({ [FEATURES_ENV_VAR]: listFile({ a: 1 }) })).toThrow(/^AM1020: .* it is not a JSON list of feature file paths\. It was named by AUTOMETA_FEATURES/u);
    expect(() => readSelection({ [FEATURES_ENV_VAR]: "C:\\run\\missing.json" })).toThrow(/^AM1020: The feature selection at "C:\/run\/missing\.json"/u);
  });

  it("is a DiagnosticError with exit code 2, whose detail is the text without the code", () => {
    let failure: unknown;
    try {
      readSelection({ [FEATURES_ENV_VAR]: listFile({ a: 1 }) });
    } catch (error) {
      failure = error;
    }
    expect(isDiagnosticError(failure)).toBe(true);
    expect(failure).toMatchObject({ name: "DiagnosticError", code: "AM1020", exitCode: 2 });
    const { message, detail } = failure as { message: string; detail: string };
    expect(message).toBe(`AM1020: ${detail}`);
    expect(detail).toMatch(/^The feature selection at /u);
  });
});

describe("isSelected", () => {
  it("matches the file by its path, and by its real path when the folder is a symlink", () => {
    const link = join(tmpdir(), `pw-selection-link-${process.pid}`);
    symlinkSync(dir, link);
    try {
      const selection = readSelection({ [FEATURES_ENV_VAR]: listFile([join(link, "a.feature")]) });
      expect(isSelected(join(dir, "a.feature"), selection)).toBe(true);
      expect(isSelected(join(dir, "b.feature"), selection)).toBe(false);
    } finally {
      rmSync(link, { force: true });
    }
  });

  it("selects everything when there is no selection", () => {
    expect(isSelected(join(dir, "b.feature"), undefined)).toBe(true);
  });
});

describe("the loader with a selection", () => {
  it("leaves an unselected feature out: its import registers no tests", async () => {
    process.env[FEATURES_ENV_VAR] = listFile([join(dir, "a.feature")]);

    expect((await loadFeature("b.feature")).trim()).toBe("export {};");
    expect(await loadFeature("a.feature")).toContain("test.describe");
  });

  it("loads every feature when nothing is selected", async () => {
    expect(await loadFeature("b.feature")).toContain("test.describe");
  });
});
