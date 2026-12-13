import { AutomationError, DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { AM1002, ProjectError, configLoadFailure, isConfigValidationError } from "../diagnostics";

describe("configLoadFailure", () => {
  it("turns a thrown error into AM1002 with exit code 3, naming the file and keeping the cause", () => {
    const cause = new Error("boom");
    const failure = configLoadFailure("/repo/autometa.config.ts", cause);
    expect(failure).toBeInstanceOf(ProjectError);
    expect(failure).toMatchObject({ code: AM1002, exitCode: 3, cause });
    expect((failure as ProjectError).message).toBe(
      'AM1002 error: The config file "/repo/autometa.config.ts" threw while loading: boom'
    );
    expect((failure as ProjectError).diagnostics[0]?.configPath).toBe("/repo/autometa.config.ts");
  });

  it("treats a ZodError-shaped error and an AutomationError as validation, returned unchanged", () => {
    const zodLike = Object.assign(new Error("[]"), { name: "ZodError", issues: [] });
    const coded = new AutomationError("Environment name must be a non-empty string");
    expect(isConfigValidationError(zodLike)).toBe(true);
    expect(configLoadFailure("/x.ts", zodLike)).toBe(zodLike);
    expect(configLoadFailure("/x.ts", coded)).toBe(coded);
  });

  it("turns a shared output folder (AM4417, a schema issue) into a DiagnosticError with exit code 2 naming the file", () => {
    const issue = 'AM4417: The OpenAPI specs "cafe" and "Cafe" would generate into the same folder. Give them names that differ by more than case.';
    const cause = Object.assign(new Error("[]"), { name: "ZodError", issues: [{ message: issue }] });
    // A native path, as the loaders pass it: backslashes on Windows. The message shows it with forward slashes.
    const configPath = resolve("repo", "autometa.config.ts");
    const shown = configPath.split("\\").join("/");
    const failure = configLoadFailure(configPath, cause);
    expect(failure).toBeInstanceOf(DiagnosticError);
    expect(isDiagnosticError(failure)).toBe(true);
    expect(failure).toMatchObject({ code: "AM4417", exitCode: 2, cause });
    expect((failure as DiagnosticError).detail).toBe(
      'The OpenAPI specs "cafe" and "Cafe" would generate into the same folder. Give them names that differ by more than case. (config file: ' + shown + ')'
    );
    expect((failure as DiagnosticError).detail).not.toContain("\\");
    expect((failure as DiagnosticError).message).toBe(`AM4417: ${(failure as DiagnosticError).detail}`);
  });

  it("shows a Windows config path with forward slashes in AM4417", () => {
    const issue = "AM4417: The OpenAPI specs \"cafe\" and \"Cafe\" would generate into the same folder.";
    const cause = Object.assign(new Error("[]"), { name: "ZodError", issues: [{ message: issue }] });
    const failure = configLoadFailure("C:\\repo\\autometa.config.ts", cause) as DiagnosticError;
    expect(failure.detail).toContain("(config file: C:/repo/autometa.config.ts)");
  });

  it("returns an error that already carries an AM code unchanged, even from another copy of the class", () => {
    const foreign = Object.assign(new Error("AM1004 error: inner"), { code: "AM1004" });
    expect(configLoadFailure("/x.ts", foreign)).toBe(foreign);
  });

  it("recognises an AutomationError built by another copy of the package (an ESM config under the CommonJS CLI)", () => {
    // Two copies of `@autometa/errors`: the ES module and the CommonJS build each define the class.
    const Foreign = class extends Error {};
    Object.defineProperty(Foreign, "name", { value: "_AutomationError" });
    const ForeignSubclass = class extends Foreign {};
    Object.defineProperty(ForeignSubclass, "name", { value: "ConfigError" });
    const foreign = new Foreign("Environment name must be a non-empty string");
    const foreignSubclass = new ForeignSubclass("Environment name must be a non-empty string");
    expect(foreign).not.toBeInstanceOf(AutomationError);
    expect(isConfigValidationError(foreign)).toBe(true);
    expect(isConfigValidationError(foreignSubclass)).toBe(true);
    expect(configLoadFailure("/x.mjs", foreign)).toBe(foreign);
    expect(configLoadFailure("/x.mjs", foreignSubclass)).toBe(foreignSubclass);
  });

  it("does not treat a plain error or a string as validation", () => {
    expect(isConfigValidationError(new TypeError("x is not a function"))).toBe(false);
    expect(isConfigValidationError("boom")).toBe(false);
  });
});
