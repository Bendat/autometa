import { describe, expect, it } from "vitest";
import { HttpStepsError } from "../errors";
import { describeStatus, formatStatus, matchesStatus, parseStatusInput, statusCodeParam, statusReason } from "../status";

describe("steps status parsing & matching", () => {
  it("parses numeric codes, string digits, status classes, arrays, and ranges", () => {
    const created = parseStatusInput(201);
    expect(matchesStatus(201, created)).toBe(true);
    expect(matchesStatus(200, created)).toBe(false);
    expect(describeStatus(created)).toBe("201 (Created)");

    const twoXx = parseStatusInput("2XX");
    expect(matchesStatus(200, twoXx)).toBe(true);
    expect(matchesStatus(299, twoXx)).toBe(true);
    expect(matchesStatus(300, twoXx)).toBe(false);
    expect(describeStatus(twoXx)).toBe("2xx");

    const anyOf = parseStatusInput([200, "Created", "204"]);
    expect(matchesStatus(200, anyOf)).toBe(true);
    expect(matchesStatus(201, anyOf)).toBe(true);
    expect(matchesStatus(204, anyOf)).toBe(true);
    expect(matchesStatus(400, anyOf)).toBe(false);

    const range = parseStatusInput({ min: 200, max: 202 });
    expect(matchesStatus(201, range)).toBe(true);
    expect(matchesStatus(204, range)).toBe(false);
  });

  it("matches canonical RFC status names case- and separator-insensitively and overrides @autometa/status-codes typos", () => {
    expect(matchesStatus(402, parseStatusInput("Payment Required"))).toBe(true);
    expect(statusReason(402)).toBe("Payment Required");
    expect(statusReason(423)).toBe("Locked");
    expect(statusReason(428)).toBe("Precondition Required");
    expect(statusReason(504)).toBe("Gateway Timeout");
    expect(statusReason(302)).toBe("Found");
    expect(statusReason(422)).toBe("Unprocessable Content");
    expect(matchesStatus(400, parseStatusInput("bad_request"))).toBe(true);
    expect(matchesStatus(400, parseStatusInput("Bad-Request"))).toBe(true);
    expect(matchesStatus(409, parseStatusInput("conflict"))).toBe(true);
    expect(matchesStatus(302, parseStatusInput("Found"))).toBe(true);
    expect(matchesStatus(422, parseStatusInput("Unprocessable Entity"))).toBe(true);
    expect(matchesStatus(202, parseStatusInput("'Accepted'"))).toBe(true);
    expect(formatStatus(409)).toBe("409 (Conflict)");
  });

  it("exports statusCodeParam for migration of {statusCode} steps", () => {
    expect(statusCodeParam.kind).toBe("parameterType");
    expect(statusCodeParam.name).toBe("statusCode");
    const parsed = statusCodeParam.transformer("Accepted");
    expect(matchesStatus(202, parsed as ReturnType<typeof parseStatusInput>)).toBe(true);
  });

  it("throws AM4506 with suggestions on unknown status names or invalid codes", () => {
    expect(() => parseStatusInput("Acceptd")).toThrowError(HttpStepsError);
    try {
      parseStatusInput("Acceptd");
    } catch (error) {
      expect((error as HttpStepsError).code).toBe("AM4506");
      expect((error as Error).message).toContain("AM4506");
      expect((error as Error).message).toContain("Accepted");
    }

    expect(() => parseStatusInput(999)).toThrowError(/AM4506/);
    expect(() => parseStatusInput("")).toThrowError(/AM4506/);
    expect(() => parseStatusInput("999")).toThrowError(/AM4506/);
    expect(() => parseStatusInput([])).toThrowError(/AM4506/);
    expect(() => parseStatusInput({ min: 300, max: 200 })).toThrowError(/AM4506/);
    expect(() => parseStatusInput({} as never)).toThrowError(/AM4506/);
    expect(() => parseStatusInput(999, "step X", "a.ts:10")).toThrowError(/step X: invalid HTTP status code/);
  });
});
