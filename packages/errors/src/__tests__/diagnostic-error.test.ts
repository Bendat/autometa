import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { AutomationError } from "../automation-error";
import {
  DiagnosticError,
  ERROR_CODES_URL,
  formatDiagnostic,
  formatDiagnosticError,
  isDiagnosticError,
} from "../diagnostic-error";

describe("DiagnosticError", () => {
  it("writes the message in one form: the code, a colon, one space, the text", () => {
    const error = new DiagnosticError("AM2507", "A scope is declared twice.");
    expect(error.message).toBe("AM2507: A scope is declared twice.");
    expect(error.code).toBe("AM2507");
    expect(error.detail).toBe("A scope is declared twice.");
  });

  it("is an AutomationError and an Error, named by a string", () => {
    const error = new DiagnosticError("AM2507", "text");
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error).toBeInstanceOf(AutomationError);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("DiagnosticError");
  });

  it("keeps a subclass's own name, whatever the build calls the class", () => {
    class SomethingError extends DiagnosticError {
      constructor() {
        super("AM2507", "text");
        this.name = "SomethingError";
      }
    }
    const error = new SomethingError();
    expect(error.name).toBe("SomethingError");
    expect(String(error)).toBe("SomethingError: AM2507: text");
  });

  it("has no exit code unless it is given one", () => {
    const failsAStep = new DiagnosticError("AM2507", "text");
    expect("exitCode" in failsAStep).toBe(false);
    expect(failsAStep.exitCode).toBeUndefined();
    expect(new DiagnosticError("AM1005", "text", { exitCode: 2 }).exitCode).toBe(2);
  });

  it("has no diagnostics unless it is given some", () => {
    expect("diagnostics" in new DiagnosticError("AM1004", "text")).toBe(false);
    const findings = [{ code: "AM1004", severity: "error" as const, message: "text" }];
    expect(new DiagnosticError("AM1004", "text", { diagnostics: findings }).diagnostics).toBe(findings);
  });

  it("points `docs` at the code's section, and keeps it off the error's own properties", () => {
    const error = new DiagnosticError("AM2507", "text", { exitCode: 3 });
    expect(error.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am2507");
    expect(error.docs).toBe(`${ERROR_CODES_URL}#am2507`);
    expect(Object.keys(error)).not.toContain("docs");
    expect(Object.getOwnPropertyNames(error)).not.toContain("docs");
    expect(JSON.parse(JSON.stringify(error))).toEqual({ name: "DiagnosticError", code: "AM2507", detail: "text", exitCode: 3 });
  });

  it("sets the cause as AutomationError does: readable, not enumerable", () => {
    const cause = new Error("underneath");
    const error = new DiagnosticError("AM1002", "text", { cause });
    expect(error.cause).toBe(cause);
    expect(Object.keys(error)).not.toContain("cause");
    expect("cause" in new DiagnosticError("AM1002", "text")).toBe(false);
  });

  it("takes a message of its own, for an error that renders a list", () => {
    const error = new DiagnosticError("AM1004", "first", { message: "AM1004 error: first\nAM1004 error: second" });
    expect(error.message).toBe("AM1004 error: first\nAM1004 error: second");
    expect(error.detail).toBe("first");
  });
});

describe("formatDiagnostic", () => {
  it("writes the one-line form of a finding", () => {
    expect(formatDiagnostic({ code: "AM1004", severity: "error", message: "Unknown key." })).toBe("AM1004 error: Unknown key.");
    expect(formatDiagnostic({ code: "AM1110", severity: "warning", message: "Not checked." })).toBe("AM1110 warning: Not checked.");
  });
});

describe("isDiagnosticError", () => {
  it("accepts an error whose code is AM and four digits, by shape", () => {
    expect(isDiagnosticError(new DiagnosticError("AM2507", "text"))).toBe(true);
    expect(isDiagnosticError(Object.assign(new Error("text"), { code: "AM1005" }))).toBe(true);
  });

  it("refuses what is not an error with such a code", () => {
    expect(isDiagnosticError(new Error("text"))).toBe(false);
    expect(isDiagnosticError(Object.assign(new Error("text"), { code: "ENOENT" }))).toBe(false);
    expect(isDiagnosticError(Object.assign(new Error("text"), { code: "AM12" }))).toBe(false);
    expect(isDiagnosticError(Object.assign(new Error("text"), { code: "AM12345" }))).toBe(false);
    expect(isDiagnosticError(Object.assign(new Error("text"), { code: 1005 }))).toBe(false);
    expect(isDiagnosticError({ code: "AM1005", message: "text" })).toBe(false);
    expect(isDiagnosticError("AM1005: text")).toBe(false);
    expect(isDiagnosticError(undefined)).toBe(false);
    expect(isDiagnosticError(null)).toBe(false);
  });

  it("holds for an error built by a second copy of the package, where instanceof does not", () => {
    // What a config file and the CLI are: an ES module and a CommonJS one. The built `.cjs` is the other copy.
    const require = createRequire(fileURLToPath(import.meta.url));
    const second = require("../../dist/index.cjs") as typeof import("../index");
    const error = new second.DiagnosticError("AM1005", "text", { exitCode: 2 });
    expect(error).not.toBeInstanceOf(DiagnosticError);
    expect(error).not.toBeInstanceOf(AutomationError);
    expect(isDiagnosticError(error)).toBe(true);
    expect(second.isDiagnosticError(new DiagnosticError("AM1005", "text"))).toBe(true);
    expect(formatDiagnosticError(error)).toEqual(["AM1005 error: text", `See ${ERROR_CODES_URL}#am1005`]);
  });
});

describe("formatDiagnosticError", () => {
  it("prints an error without findings as the line a finding has, then the See line", () => {
    const error = new DiagnosticError("AM1206", "Invalid tag expression.", { exitCode: 2 });
    expect(formatDiagnosticError(error)).toEqual([
      "AM1206 error: Invalid tag expression.",
      "See https://bendat.github.io/autometa/docs/reference/error-codes#am1206",
    ]);
  });

  it("prints an error that stands for findings as its message", () => {
    const message = "AM1201 error: Unknown group.\nAM1202 error: Unknown module.";
    const error = new DiagnosticError("AM1201", "Unknown group.", {
      exitCode: 2,
      message,
      diagnostics: [
        { code: "AM1201", severity: "error", message: "Unknown group." },
        { code: "AM1202", severity: "error", message: "Unknown module." },
      ],
    });
    expect(formatDiagnosticError(error)).toEqual([message, `See ${ERROR_CODES_URL}#am1201`]);
  });

  it("prints a coded error that has no detail as its message, as it is", () => {
    const plain = Object.assign(new Error("AM4416 openapi.specs.a has no source."), { code: "AM4416", exitCode: 2 });
    expect(formatDiagnosticError(plain as DiagnosticError)).toEqual([
      "AM4416 openapi.specs.a has no source.",
      `See ${ERROR_CODES_URL}#am4416`,
    ]);
  });

  it("puts the cause's stack after a load error, and only after one", () => {
    const cause = new Error("the file threw");
    const load = new DiagnosticError("AM1109", "A step file failed to load.", { exitCode: 3, cause });
    expect(formatDiagnosticError(load)).toEqual([
      "AM1109 error: A step file failed to load.",
      cause.stack,
      `See ${ERROR_CODES_URL}#am1109`,
    ]);

    const usage = new DiagnosticError("AM1206", "text", { exitCode: 2, cause });
    expect(formatDiagnosticError(usage)).toEqual(["AM1206 error: text", `See ${ERROR_CODES_URL}#am1206`]);

    const notAnError = new DiagnosticError("AM1109", "text", { exitCode: 3, cause: "a thrown string" });
    expect(formatDiagnosticError(notAnError)).toEqual(["AM1109 error: text", `See ${ERROR_CODES_URL}#am1109`]);
  });
});
