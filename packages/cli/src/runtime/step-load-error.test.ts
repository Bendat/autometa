import { DiagnosticError } from "@autometa/errors";
import { ProjectError } from "@autometa/project";
import { describe, expect, it } from "vitest";

import { StepLoadError, loadFailure } from "./step-load-error";

describe("loadFailure (D-137)", () => {
  it("is a StepLoadError (AM1109, exit code 3) for anything that is not a diagnostic", () => {
    const failure = loadFailure(new Error("boom"), ["steps/a.ts"]);
    expect(failure).toBeInstanceOf(StepLoadError);
    expect(failure).toMatchObject({ code: "AM1109", exitCode: 3 });
    expect(loadFailure("a thrown string")).toBeInstanceOf(StepLoadError);
  });

  it("is a ProjectError with the diagnostic's own code and text, marked loading, with the file and no stack", () => {
    const failure = loadFailure(new DiagnosticError("AM2502", "the mapping refuses this"), ["steps/a.ts"]);
    expect(failure).toBeInstanceOf(ProjectError);
    expect(failure).toMatchObject({ code: "AM2502", exitCode: 3, message: "AM2502 error: the mapping refuses this" });
    expect((failure as ProjectError).diagnostics).toEqual([
      { code: "AM2502", severity: "error", message: "the mapping refuses this", file: "steps/a.ts", loading: true },
    ]);
    expect(failure.cause).toBeUndefined();
  });

  it("finds a diagnostic down a cause, and names no file when more than one was loading", () => {
    const wrapped = new Error("the file failed", { cause: new DiagnosticError("AM4501", "unknown key") });
    const failure = loadFailure(wrapped, ["steps/a.ts", "steps/b.ts"]) as ProjectError;
    expect(failure.diagnostics).toEqual([{ code: "AM4501", severity: "error", message: "unknown key", loading: true }]);
  });
});
