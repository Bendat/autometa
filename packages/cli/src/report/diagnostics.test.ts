import { DiagnosticError } from "@autometa/errors";
import { ProjectError } from "@autometa/project";
import { describe, expect, it } from "vitest";

import { thrownDiagnostics } from "./diagnostics";

describe("thrownDiagnostics", () => {
  it("reads the detail of a diagnostic that stops a command, so no prefix is cut off a message", () => {
    const error = new DiagnosticError("AM1005", 'Unknown environment "staging". Defined environments: default.', { exitCode: 2 });
    expect(thrownDiagnostics(error)).toEqual({
      diagnostics: [{ code: "AM1005", severity: "error", message: 'Unknown environment "staging". Defined environments: default.' }],
      exitCode: 2,
    });
  });

  it("reads each finding of an error that lists several", () => {
    const findings = [
      { code: "AM1201", severity: "error", message: "Unknown group." },
      { code: "AM1202", severity: "error", message: "Unknown module." },
    ] as const;
    const stop = thrownDiagnostics(new ProjectError(findings));
    expect(stop?.diagnostics).toEqual(findings);
    expect(stop?.exitCode).toBe(2);
  });

  it("is undefined for a diagnostic that fails a step (no exit code) and for what is not a diagnostic", () => {
    expect(thrownDiagnostics(new DiagnosticError("AM2507", "text"))).toBeUndefined();
    expect(thrownDiagnostics(new Error("boom"))).toBeUndefined();
    expect(thrownDiagnostics("AM1005: text")).toBeUndefined();
  });

  it("keeps the message of a coded error that is not a DiagnosticError, less its own code", () => {
    const plain = Object.assign(new Error("AM4416 openapi.specs.a has no source."), { code: "AM4416", exitCode: 2 });
    expect(thrownDiagnostics(plain)?.diagnostics).toEqual([{ code: "AM4416", severity: "error", message: "openapi.specs.a has no source." }]);
  });
});
