import { DiagnosticError, isDiagnosticError } from "@autometa/errors";
import { describe, expect, it } from "vitest";

import { stateUnset, rootFromOtherFile } from "../errors";
import { SuiteTreeError } from "../index";

describe("SuiteTreeError is a DiagnosticError (D-115)", () => {
  it("prints the code, a colon and one space, then the text", () => {
    const error = stateUnset("placed", "api/orders", "Place Order", "");

    expect(error.message.startsWith('AM2507: State slot "placed" ("Place Order") of "api/orders" was read')).toBe(true);
    expect(error.message).not.toContain("AM2507  ");
  });

  it("keeps the text without the code in detail", () => {
    const error = stateUnset("placed", "api/orders", "Place Order", "");

    expect(error.detail).toBe(error.message.slice("AM2507: ".length));
    expect(error.detail.startsWith('State slot "placed"')).toBe(true);
  });

  it("is recognised by shape, and is a DiagnosticError", () => {
    const error = stateUnset("placed", "api/orders", undefined, "");

    expect(error).toBeInstanceOf(DiagnosticError);
    expect(error).toBeInstanceOf(SuiteTreeError);
    expect(isDiagnosticError(error)).toBe(true);
    expect(error.code).toBe("AM2507");
    expect(error.docs).toBe("https://bendat.github.io/autometa/docs/reference/error-codes#am2507");
  });

  it("keeps its own name", () => {
    expect(stateUnset("placed", "api/orders", undefined, "").name).toBe("SuiteTreeError");
  });

  it("has no exit code unless it stops a command", () => {
    expect(stateUnset("placed", "api/orders", undefined, "").exitCode).toBeUndefined();
  });

  it("carries exit code 3 for AM2533, the load error", () => {
    const error = rootFromOtherFile("a.ts:1", "b.ts:2");

    expect(error.code).toBe("AM2533");
    expect(error.exitCode).toBe(3);
    expect(error.message.startsWith("AM2533: defineSuite() at b.ts:2")).toBe(true);
    expect(error.detail.startsWith("defineSuite() at b.ts:2")).toBe(true);
  });
});
