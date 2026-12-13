import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { EnvError, invalidEnv } from "../errors";

describe("EnvError is a DiagnosticError (D-115)", () => {
  it("prints the code, a colon and one space, then the text", () => {
    const error = invalidEnv("CAFE_URL is inherited: refine it with parent.CAFE_URL.required().");

    expect(error.message).toBe("AM2521: CAFE_URL is inherited: refine it with parent.CAFE_URL.required().");
    expect(error.message).not.toContain("AM2521  ");
  });

  it("keeps the text without the code in detail", () => {
    const error = invalidEnv("a bad default");

    expect(error.detail).toBe("a bad default");
    expect(error.code).toBe("AM2521");
  });

  it("is a DiagnosticError, recognised by shape", () => {
    const error = new EnvError("AM2524", "the env of \"loyalty\" could not be resolved");

    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error).toBeInstanceOf(EnvError);
    expect(isDiagnosticError(error)).toBe(true);
    expect(error.message).toBe('AM2524: the env of "loyalty" could not be resolved');
    expect(error.detail).toBe('the env of "loyalty" could not be resolved');
  });

  it("keeps its own name and has no exit code", () => {
    const error = invalidEnv("x");

    expect(error.name).toBe("EnvError");
    expect(error.exitCode).toBeUndefined();
  });
});
