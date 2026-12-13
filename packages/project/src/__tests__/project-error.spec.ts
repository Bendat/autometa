import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { AM1004, AM1201, AM1002, ProjectError, configLoadFailure, formatDiagnostic, type ProjectDiagnostic } from "../diagnostics";
import { IntrospectionGuardError } from "../introspect-guard";

const finding = (code: ProjectDiagnostic["code"], message: string): ProjectDiagnostic => ({ code, severity: "error", message });

describe("ProjectError", () => {
  it("is a DiagnosticError whose code and detail are the first finding's and whose message is the list", () => {
    const error = new ProjectError([finding(AM1201, "Unknown group."), finding(AM1004, "Unknown key.")]);
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("ProjectError");
    expect(error.code).toBe(AM1201);
    expect(error.detail).toBe("Unknown group.");
    expect(error.message).toBe("AM1201 error: Unknown group.\nAM1004 error: Unknown key.");
    expect(error.diagnostics.map((entry) => entry.code)).toEqual([AM1201, AM1004]);
    expect(error.exitCode).toBe(2);
    expect(error.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am1201");
  });

  it("carries exit code 3 when any finding is a load error, and keeps the cause", () => {
    const cause = new Error("boom");
    const error = new ProjectError([finding(AM1201, "Unknown group."), finding(AM1002, "The config threw.")], { cause });
    expect(error.exitCode).toBe(3);
    expect(error.cause).toBe(cause);
  });

  it("needs at least one finding", () => {
    expect(() => new ProjectError([])).toThrow(TypeError);
  });

  it("is recognised by shape: a coded error with a list of findings, from any copy of the package", () => {
    // The built `.cjs` is what a CommonJS CLI holds; this spec runs from the source, an instance of another class.
    const require = createRequire(fileURLToPath(import.meta.url));
    const second = require("../../dist/index.cjs") as typeof import("../index");
    const foreign = new second.ProjectError([finding(AM1004, "Unknown key.")]);
    expect(foreign).not.toBeInstanceOf(ProjectError);
    expect(ProjectError.isProjectError(foreign)).toBe(true);
    expect(isDiagnosticError(foreign)).toBe(true);
    expect(configLoadFailure("/x.mjs", foreign)).toBe(foreign);
  });

  it("is not a project error when it lists no findings, or has no code", () => {
    expect(ProjectError.isProjectError(new DiagnosticError("AM2507", "text"))).toBe(false);
    expect(ProjectError.isProjectError(Object.assign(new Error("x"), { diagnostics: [] }))).toBe(false);
    expect(ProjectError.isProjectError({ code: "AM1004", diagnostics: [] })).toBe(false);
  });
});

describe("formatDiagnostic", () => {
  it("is the one the errors package writes, re-exported", () => {
    expect(formatDiagnostic(finding(AM1004, "Unknown key."))).toBe("AM1004 error: Unknown key.");
  });
});

describe("IntrospectionGuardError", () => {
  it("is a DiagnosticError with AM1108 in its message", () => {
    const error = new IntrospectionGuardError("Reading env");
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.code).toBe("AM1108");
    expect(error.message).toBe(`AM1108: ${error.detail}`);
    expect(error.detail).toMatch(/^Reading env needs a running scenario/u);
    expect("exitCode" in error).toBe(false);
  });
});
