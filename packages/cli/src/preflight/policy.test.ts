import { describe, expect, it } from "vitest";
import type { ProjectDiagnostic } from "@autometa/project";

import { formatPreflight } from "./format";
import { PREFLIGHT_ENV_VAR, STRICT_EXIT_CODE, decidePreflight, isEnvFailure, isFeatureFailure, preflightEnabled, stoppingErrors } from "./policy";

const diagnostic = (code: string, severity: ProjectDiagnostic["severity"]): ProjectDiagnostic => ({
  code: code as ProjectDiagnostic["code"],
  severity,
  message: `${code} ${severity}`,
});

describe("decidePreflight: which diagnostics stop a run", () => {
  it("lets a run with nothing to report go", () => {
    expect(decidePreflight([])).toEqual({ stop: false });
    expect(decidePreflight([], { strict: true })).toEqual({ stop: false });
  });

  it("prints and goes on for a step diagnostic: undefined, ambiguous, out of scope (Q-56, D-46)", () => {
    for (const code of ["AM2101", "AM2102", "AM2103", "AM2104"]) {
      expect(decidePreflight([diagnostic(code, "error")]), code).toEqual({ stop: false });
    }
  });

  it("prints and goes on for a quarantine entry that holds nothing (AM7002, AM7004) and for one that matches nothing (AM7003)", () => {
    for (const code of ["AM7002", "AM7004"]) {
      expect(decidePreflight([diagnostic(code, "error")]), code).toEqual({ stop: false });
    }
    expect(decidePreflight([diagnostic("AM7003", "warning")])).toEqual({ stop: false });
    expect(stoppingErrors([diagnostic("AM7002", "error"), diagnostic("AM1201", "error")]).map((entry) => entry.code)).toEqual(["AM1201"]);
  });

  it("stops with exit 2 for a selection error", () => {
    for (const code of ["AM1201", "AM1202", "AM1203"]) {
      const decision = decidePreflight([diagnostic(code, "error")]);
      expect(decision, code).toMatchObject({ stop: true, exitCode: 2, reason: "error" });
    }
  });

  it("goes on for a feature that cannot be placed (AM2108): that feature fails, the run does not stop (D-63)", () => {
    expect(decidePreflight([diagnostic("AM2108", "error")])).toEqual({ stop: false });
    expect(stoppingErrors([diagnostic("AM2108", "error"), diagnostic("AM1201", "error")]).map((entry) => entry.code)).toEqual(["AM1201"]);
    // A selection error beside it still stops the run, and the feature that cannot be placed is not what stopped it.
    const decision = decidePreflight([diagnostic("AM2108", "error"), diagnostic("AM1201", "error")]);
    expect(decision).toMatchObject({ stop: true, exitCode: 2, reason: "error" });
  });

  it("goes on for a node whose env would fail (AM2524, AM2525): its scenarios fail, the run does not stop (D-118)", () => {
    for (const code of ["AM2524", "AM2525"]) {
      expect(decidePreflight([diagnostic(code, "error")]), code).toEqual({ stop: false });
    }
    expect(stoppingErrors([diagnostic("AM2524", "error"), diagnostic("AM2525", "error"), diagnostic("AM1201", "error")]).map((entry) => entry.code)).toEqual(["AM1201"]);
    expect(decidePreflight([diagnostic("AM2524", "error"), diagnostic("AM1201", "error")])).toMatchObject({ stop: true, exitCode: 2, reason: "error" });
  });

  it("stops with exit 3 for a load error: a file that threw, the guard, a stale or unreadable manifest", () => {
    for (const code of ["AM1109", "AM1108", "AM1010", "AM1011", "AM1002"]) {
      const decision = decidePreflight([diagnostic(code, "error")]);
      expect(decision, code).toMatchObject({ stop: true, exitCode: 3, reason: "error" });
    }
  });

  it("stops with exit 3 for a diagnostic a file threw while it loaded, whatever its code (D-137)", () => {
    // A file that threw did not finish loading, so its steps are unknown: its code (an env, step or placement code
    // that would otherwise let the run go on) does not change that.
    for (const code of ["AM2524", "AM2525", "AM2101", "AM2108"]) {
      const thrown: ProjectDiagnostic = { ...diagnostic(code, "error"), loading: true };
      expect(decidePreflight([thrown]), code).toMatchObject({ stop: true, exitCode: 3, reason: "error" });
    }
  });

  it("prints an env diagnostic a file threw while it loaded as a load error, at its file, not as a node's env (D-137)", () => {
    const thrown: ProjectDiagnostic = { ...diagnostic("AM2524", "error"), loading: true, file: "steps/billing.steps.ts", line: 4 };
    expect(isEnvFailure(thrown)).toBe(false);
    expect(isFeatureFailure({ ...diagnostic("AM2108", "error"), loading: true })).toBe(false);
    const printed = formatPreflight({ diagnostics: [thrown], unchecked: [], decision: decidePreflight([thrown]) });
    expect(printed).toContain("Errors (1)");
    expect(printed).toContain("steps/billing.steps.ts:4");
    expect(printed).not.toContain("Env (");
  });

  it("gives a load error's exit 3 priority over a selection error's 2", () => {
    const decision = decidePreflight([diagnostic("AM1201", "error"), diagnostic("AM1109", "error"), diagnostic("AM2101", "error")]);
    expect(decision).toMatchObject({ stop: true, exitCode: 3 });
    // The step diagnostic is not what stopped it.
    expect(decision.stop && decision.diagnostics.map((entry) => entry.code)).toEqual(["AM1201", "AM1109"]);
  });

  it("goes on for warnings, including the detectors' findings until 1.0 (Q-53)", () => {
    for (const code of ["AM1101", "AM1102", "AM1103", "AM1104", "AM1105", "AM1204", "AM1205", "AM2105", "AM2107"]) {
      expect(decidePreflight([diagnostic(code, "warning")]), code).toEqual({ stop: false });
    }
  });

  it("leaves AM1004 to the caller, which has already printed or thrown it", () => {
    expect(stoppingErrors([diagnostic("AM1004", "error")])).toEqual([]);
    expect(decidePreflight([diagnostic("AM1004", "warning")], { strict: true })).toEqual({ stop: false });
  });

  it("goes on for AM1110, a file the preflight's loader could not import, even under --strict", () => {
    expect(decidePreflight([diagnostic("AM1110", "warning")])).toEqual({ stop: false });
    expect(decidePreflight([diagnostic("AM1110", "warning")], { strict: true })).toEqual({ stop: false });
    const mixed = decidePreflight([diagnostic("AM1110", "warning"), diagnostic("AM1102", "warning")], { strict: true });
    expect(mixed.stop && mixed.diagnostics.map((entry) => entry.code)).toEqual(["AM1102"]);
  });

  describe("under --strict", () => {
    it("stops with exit 4 for a warning or a step diagnostic", () => {
      for (const found of [diagnostic("AM1102", "warning"), diagnostic("AM2101", "error"), diagnostic("AM2102", "error"), diagnostic("AM2105", "warning")]) {
        expect(decidePreflight([found], { strict: true }), found.code).toMatchObject({
          stop: true,
          exitCode: STRICT_EXIT_CODE,
          reason: "strict",
        });
      }
    });

    it("stops with exit 4 for the quarantine findings and a leftover failing tag (AM2402)", () => {
      for (const found of [diagnostic("AM7002", "error"), diagnostic("AM7003", "warning"), diagnostic("AM7004", "error"), diagnostic("AM2402", "warning")]) {
        expect(decidePreflight([found], { strict: true }), found.code).toMatchObject({ stop: true, exitCode: STRICT_EXIT_CODE, reason: "strict" });
      }
    });

    it("stops with exit 4 for a feature that cannot be placed", () => {
      expect(decidePreflight([diagnostic("AM2108", "error")], { strict: true })).toMatchObject({
        stop: true,
        exitCode: STRICT_EXIT_CODE,
        reason: "strict",
      });
    });

    it("stops with exit 4 for a node whose env would fail", () => {
      for (const code of ["AM2524", "AM2525"]) {
        expect(decidePreflight([diagnostic(code, "error")], { strict: true }), code).toMatchObject({
          stop: true,
          exitCode: STRICT_EXIT_CODE,
          reason: "strict",
        });
      }
    });

    it("never fails on information", () => {
      expect(decidePreflight([diagnostic("AM2109", "info")], { strict: true })).toEqual({ stop: false });
    });

    it("keeps exit 2 and 3 for the errors that stop a run anyway", () => {
      expect(decidePreflight([diagnostic("AM2101", "error"), diagnostic("AM1201", "error")], { strict: true })).toMatchObject({ exitCode: 2, reason: "error" });
      expect(decidePreflight([diagnostic("AM2101", "error"), diagnostic("AM1109", "error")], { strict: true })).toMatchObject({ exitCode: 3, reason: "error" });
    });
  });
});

describe("preflightEnabled: the opt-out", () => {
  it("is on by default", () => {
    expect(preflightEnabled(undefined, {})).toBe(true);
    expect(preflightEnabled(true, {})).toBe(true);
  });

  it("is off with --no-preflight", () => {
    expect(preflightEnabled(false, {})).toBe(false);
  });

  it(`is off when ${PREFLIGHT_ENV_VAR} is 0, false, off or no, and on for anything else`, () => {
    for (const value of ["0", "false", "FALSE", "off", "no", " 0 "]) {
      expect(preflightEnabled(undefined, { [PREFLIGHT_ENV_VAR]: value }), value).toBe(false);
    }
    for (const value of ["1", "true", "", "yes"]) {
      expect(preflightEnabled(undefined, { [PREFLIGHT_ENV_VAR]: value }), value).toBe(true);
    }
  });

  it("lets the flag turn it off whatever the variable says", () => {
    expect(preflightEnabled(false, { [PREFLIGHT_ENV_VAR]: "1" })).toBe(false);
  });
});
