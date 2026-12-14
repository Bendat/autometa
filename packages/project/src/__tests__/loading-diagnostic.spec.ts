import { DiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { loadingDiagnostic, thrownDiagnosticOf } from "../diagnostics";

describe("loadingDiagnostic (D-137)", () => {
  it("is the diagnostic's own code and text, marked loading, with no stack", () => {
    const finding = loadingDiagnostic(new DiagnosticError("AM4501", "unknown key"), { file: "steps/a.ts", line: 3 });
    expect(finding).toEqual({ code: "AM4501", severity: "error", message: "unknown key", file: "steps/a.ts", line: 3, loading: true });
  });

  it("shows the file with forward slashes, whatever separator it was given (a Windows relative path)", () => {
    const finding = loadingDiagnostic(new DiagnosticError("AM2502", "refused"), { file: "steps\\orders\\a.steps.ts" });
    expect(finding.file).toBe("steps/orders/a.steps.ts");
  });

  it("leaves out the file and the line when they are not known", () => {
    expect(loadingDiagnostic(new DiagnosticError("AM2502", "refused"))).toEqual({
      code: "AM2502",
      severity: "error",
      message: "refused",
      loading: true,
    });
  });
});

describe("thrownDiagnosticOf", () => {
  it("is the error itself, or the first diagnostic down its cause chain, and nothing for any other error", () => {
    const diagnostic = new DiagnosticError("AM2502", "refused");
    expect(thrownDiagnosticOf(diagnostic)).toBe(diagnostic);
    const wrapped = Object.assign(new Error("wrapper"), { cause: Object.assign(new Error("again"), { cause: diagnostic }) });
    expect(thrownDiagnosticOf(wrapped)).toBe(diagnostic);
    expect(thrownDiagnosticOf(new Error("plain"))).toBeUndefined();
    expect(thrownDiagnosticOf("a string")).toBeUndefined();
  });
});
