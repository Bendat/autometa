import { describe, expect, it } from "vitest";

import { reviveError, serializeError, serializeHookFailure, reviveHookFailure, serializeReport, reviveReport } from "./protocol";

const roundTrip = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

describe("errors across the channel", () => {
  it("keep their name, message, stack and code, and are plain Errors on the other side", () => {
    class Custom extends Error {
      readonly code = "AM9999";
      constructor() {
        super("it broke");
        this.name = "Custom";
      }
    }
    const revived = reviveError(roundTrip(serializeError(new Custom())));
    expect(revived).toBeInstanceOf(Error);
    expect(revived).not.toBeInstanceOf(Custom);
    expect(revived.name).toBe("Custom");
    expect(revived.message).toBe("it broke");
    expect((revived as { code?: string }).code).toBe("AM9999");
    expect(revived.stack).toContain("it broke");
  });

  it("keep the errors a combined failure holds", () => {
    const combined = new Error("2 things failed", { cause: [new Error("one"), new Error("two")] });
    const revived = reviveError(roundTrip(serializeError(combined)));
    const causes = (revived as { cause?: Error[] }).cause;
    expect(causes?.map((cause) => cause.message)).toEqual(["one", "two"]);
  });

  it("carry a value that is not an Error as its text", () => {
    expect(reviveError(roundTrip(serializeError("plain text"))).message).toBe("plain text");
  });
});

describe("scenario reports across the channel", () => {
  it("carry the error of a failed scenario and everything else as it was", () => {
    const report = {
      name: "A flat white is ordered",
      fullName: "Orders › A flat white is ordered",
      path: ["Orders"],
      status: "failed" as const,
      durationMs: 12,
      attempts: 2,
      error: new Error("expected 1 to be 2"),
    };
    const revived = reviveReport(roundTrip(serializeReport(report)));
    expect(revived).toMatchObject({ name: report.name, fullName: report.fullName, status: "failed", durationMs: 12, attempts: 2 });
    expect(revived.error?.message).toBe("expected 1 to be 2");
  });

  it("leave a report with no error without one", () => {
    expect(reviveReport(roundTrip(serializeReport({ name: "n", fullName: "f", path: [], status: "passed" }))).error).toBeUndefined();
  });

  it("carry a hook failure with the hook it came from", () => {
    const revived = reviveHookFailure(
      roundTrip(serializeHookFailure({ kind: "AfterFeature", name: "close", source: "src/suite.ts:7", error: new Error("no") }))
    );
    expect(revived).toMatchObject({ kind: "AfterFeature", name: "close", source: "src/suite.ts:7" });
    expect(revived.error.message).toBe("no");
  });
});
