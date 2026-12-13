import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { MatcherDefinitionError } from "../matcher-error";
import { UnawaitedAssertionError } from "../async/tracking";

describe("MatcherDefinitionError", () => {
  it("is a DiagnosticError: AM5002 in the message, the reason as the detail", () => {
    const error = new MatcherDefinitionError("not", "the name belongs to the chain");
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("MatcherDefinitionError");
    expect(error.code).toBe("AM5002");
    expect(error.matcher).toBe("not");
    expect(error.detail).toBe('the matcher "not" cannot be added to ensure: the name belongs to the chain');
    expect(error.message).toBe(`AM5002: ${error.detail}`);
    expect(error.exitCode).toBeUndefined();
    expect(isDiagnosticError(error)).toBe(true);
  });
});

describe("UnawaitedAssertionError", () => {
  it("is a DiagnosticError whose detail is the message without its code", () => {
    const error = new UnawaitedAssertionError([{ matcher: "resolves.toBe", state: "pending" }]);
    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error.name).toBe("UnawaitedAssertionError");
    expect(error.code).toBe("AM5001");
    expect(error.message.startsWith("AM5001: un-awaited assertion 'resolves.toBe'\n")).toBe(true);
    expect(error.detail).toBe(error.message.slice("AM5001: ".length));
    expect(error.exitCode).toBeUndefined();
  });

  it("keeps the cause, not enumerable, as AutomationError does", () => {
    const cause = new Error("boom");
    const error = new UnawaitedAssertionError([{ matcher: "resolves.toBe", state: "pending" }], { cause });
    expect(error.cause).toBe(cause);
    expect(Object.keys(error)).not.toContain("cause");
  });
});
