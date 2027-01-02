import { DiagnosticError } from "@autometa/errors";
import { ProjectError } from "@autometa/project";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LoadFailure } from "../perf/run-load";
import { reportCommandError } from "./report-command-error";

const DOCS = "https://bendat.github.io/autometa/docs/reference/error-codes";

describe("reportCommandError", () => {
  let printed: string[];
  let savedExitCode: typeof process.exitCode;

  beforeEach(() => {
    printed = [];
    savedExitCode = process.exitCode;
    process.exitCode = undefined;
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      printed.push(args.join(" "));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = savedExitCode;
  });

  it("prints a diagnostic that lists findings as its message, then one See line, and exits with its own code", () => {
    reportCommandError(
      new ProjectError([
        { code: "AM1201", severity: "error", message: 'Unknown group "nope".' },
        { code: "AM1202", severity: "error", message: 'Unknown module "nope".' },
      ])
    );
    expect(printed).toEqual([`AM1201 error: Unknown group "nope".\nAM1202 error: Unknown module "nope".`, `See ${DOCS}#am1201`]);
    expect(process.exitCode).toBe(2);
  });

  it("prints any other diagnostic as the line a finding has, so a thrown error and a listed one read alike", () => {
    reportCommandError(new DiagnosticError("AM1206", 'Invalid tag expression "@a and".', { exitCode: 2 }));
    expect(printed).toEqual(['AM1206 error: Invalid tag expression "@a and".', `See ${DOCS}#am1206`]);
    expect(process.exitCode).toBe(2);
  });

  it("exits with 1 for a diagnostic that carries no exit code", () => {
    reportCommandError(new DiagnosticError("AM2507", "A scope is declared twice."));
    expect(printed).toEqual(["AM2507 error: A scope is declared twice.", `See ${DOCS}#am2507`]);
    expect(process.exitCode).toBe(1);
  });

  it("follows a load error with the stack of its cause, before the See line", () => {
    const cause = new Error("the ledger is offline");
    reportCommandError(new DiagnosticError("AM1109", "A step file failed to load.", { exitCode: 3, cause }));
    expect(printed).toHaveLength(2);
    expect(printed[0]).toBe(`AM1109 error: A step file failed to load.\n${cause.stack}`);
    expect(printed[1]).toBe(`See ${DOCS}#am1109`);
    expect(process.exitCode).toBe(3);
  });

  it("leaves the cause's stack out of any other error, and out of a load error whose cause is not an Error", () => {
    reportCommandError(new DiagnosticError("AM1206", "text", { exitCode: 2, cause: new Error("parser") }));
    expect(printed[0]).toBe("AM1206 error: text");
    printed.length = 0;
    reportCommandError(new DiagnosticError("AM1109", "text", { exitCode: 3, cause: "a thrown string" }));
    expect(printed[0]).toBe("AM1109 error: text");
  });

  it("recognises a diagnostic by shape, so an error from a second copy of the package is reported the same way", () => {
    reportCommandError(Object.assign(new Error("AM4416 openapi.specs.a has no source."), { code: "AM4416", exitCode: 2 }));
    expect(printed).toEqual(["AM4416 openapi.specs.a has no source.", `See ${DOCS}#am4416`]);
    expect(process.exitCode).toBe(2);
  });

  it("prints the text a command gives for an error, in place of the error's own line", () => {
    reportCommandError(new ProjectError([{ code: "AM1109", severity: "error", message: "A file failed." }]), {
      render: (error) => `${error.code}  A file failed\n    steps/a.ts`,
    });
    expect(printed).toEqual(["AM1109  A file failed\n    steps/a.ts", `See ${DOCS}#am1109`]);
    expect(process.exitCode).toBe(3);
  });

  it("prints a diagnostic a project file threw while it loaded with the file it was thrown in, and no stack (D-137)", () => {
    reportCommandError(
      new ProjectError([{ code: "AM4501", severity: "error", message: "unknown key", file: "steps/orders.steps.ts", loading: true }])
    );
    expect(printed).toEqual(["AM4501 error: unknown key  (steps/orders.steps.ts)", `See ${DOCS}#am4501`]);
    expect(process.exitCode).toBe(3);
  });

  it("keeps the message of an error that already holds a formatted report, though it carries a loading finding (D-137)", () => {
    const report = "Preflight: 1 error, 1 warning.\n\nErrors (1)\n  AM4501 error: unknown key\n\nThe run did not start (exit code 3).";
    reportCommandError(
      new DiagnosticError("AM4501", "unknown key", {
        message: report,
        exitCode: 3,
        diagnostics: [{ code: "AM4501", severity: "error", message: "unknown key", file: "steps/orders.steps.ts", loading: true }],
      })
    );
    expect(printed).toEqual([report, `See ${DOCS}#am4501`]);
    expect(process.exitCode).toBe(3);
  });

  it("keeps the error's own line when the command's text is undefined", () => {
    reportCommandError(new DiagnosticError("AM1206", "text", { exitCode: 2 }), { render: () => undefined });
    expect(printed).toEqual(["AM1206 error: text", `See ${DOCS}#am1206`]);
  });

  it("prints the stack of anything that is not a diagnostic and exits with 1", () => {
    const bug = new TypeError("x is not a function");
    reportCommandError(bug);
    expect(printed).toEqual([bug.stack]);
    expect(process.exitCode).toBe(1);

    printed.length = 0;
    process.exitCode = undefined;
    reportCommandError("a thrown string");
    expect(printed).toEqual(["a thrown string"]);
    expect(process.exitCode).toBe(1);
  });

  it("prints the stack of an error that has an exit code but no code: it is not a diagnostic", () => {
    const error = Object.assign(new Error("no code"), { exitCode: 2 });
    reportCommandError(error);
    expect(printed).toEqual([error.stack]);
    expect(process.exitCode).toBe(1);
  });

  describe("a load that failed (D-228)", () => {
    it("prints the failure's cause as it prints any error, then what the grace abandoned, with the cause's exit code", () => {
      const cause = new DiagnosticError("AM3601", "A request went to http://127.0.0.1:9 (perf.targets lists http://127.0.0.1:4000).", {
        exitCode: 2,
      });
      reportCommandError(new LoadFailure(cause, 2, 5000));
      expect(printed).toEqual([
        "AM3601 error: A request went to http://127.0.0.1:9 (perf.targets lists http://127.0.0.1:4000).",
        `See ${DOCS}#am3601`,
        "2 iterations were still running when the 5 s grace ran out, and were abandoned.",
      ]);
      expect(process.exitCode).toBe(2);
    });

    it("says nothing of the grace when it abandoned nothing, and keeps a bug a bug", () => {
      const bug = new TypeError("the till is not a function");
      reportCommandError(new LoadFailure(bug, 0, 30_000));
      expect(printed).toEqual([bug.stack]);
      expect(process.exitCode).toBe(1);
    });
  });

  describe("with a redact", () => {
    const secret = "tillcode-4417";
    const mask = (text: string): string => text.split(secret).join("***");

    it("masks every line it prints: the diagnostic, the stack of its cause, and the See line", () => {
      const cause = new Error(`the till said ${secret}`);
      reportCommandError(
        new DiagnosticError("AM3604", `"Pay with till ${secret}" has @perf:weight=0, but a weight is a number above 0.`, { exitCode: 2, cause }),
        { redact: mask }
      );
      expect(printed.join("\n")).not.toContain(secret);
      expect(printed[0]).toContain(`"Pay with till ***" has @perf:weight=0`);
      expect(process.exitCode).toBe(2);
    });

    it("masks a failed load's cause and a plain error's stack", () => {
      reportCommandError(new LoadFailure(new Error(`refused ${secret}`), 2, 1000), { redact: mask });
      reportCommandError(new Error(`a bug near ${secret}`), { redact: mask });
      expect(printed.join("\n")).not.toContain(secret);
      expect(printed.join("\n")).toContain("refused ***");
      expect(printed.join("\n")).toContain("a bug near ***");
    });
  });
});
