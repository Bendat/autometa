import { describe, expect, it } from "vitest";

import { createOrderedReport, type OrderedTarget } from "./ordered-report";

const recorder = (): { readonly target: OrderedTarget<string, string>; readonly lines: string[] } => {
  const lines: string[] = [];
  return {
    lines,
    target: {
      scenario: (view) => lines.push(`scenario ${view}`),
      failure: (name, error) => lines.push(`failure ${name} ${error}`),
      note: (line) => lines.push(`note ${line}`),
    },
  };
};

describe("the ordered report", () => {
  it("writes the file in front as its scenarios end", () => {
    const { target, lines } = recorder();
    const report = createOrderedReport(3, target);
    report.scenario(0, "a1");
    report.scenario(0, "a2");
    expect(lines).toEqual(["scenario a1", "scenario a2"]);
  });

  it("holds the scenarios of a later file until the file in front is done", () => {
    const { target, lines } = recorder();
    const report = createOrderedReport(3, target);
    report.scenario(1, "b1");
    report.scenario(0, "a1");
    report.scenario(1, "b2");
    expect(lines).toEqual(["scenario a1"]);
    report.done(0);
    expect(lines).toEqual(["scenario a1", "scenario b1", "scenario b2"]);
    report.scenario(1, "b3");
    expect(lines.at(-1)).toBe("scenario b3");
  });

  it("goes on through every file that is already done when the one in front ends", () => {
    const { target, lines } = recorder();
    const report = createOrderedReport(4, target);
    report.scenario(2, "c1");
    report.done(2);
    report.scenario(1, "b1");
    report.done(1);
    expect(lines).toEqual([]);
    report.scenario(3, "d1");
    report.done(0);
    // File 3 is not done, but it is the earliest that is not: it goes live with what it held.
    expect(lines).toEqual(["scenario b1", "scenario c1", "scenario d1"]);
    report.scenario(3, "d2");
    expect(lines.at(-1)).toBe("scenario d2");
  });

  it("carries failures and notes in the same order", () => {
    const { target, lines } = recorder();
    const report = createOrderedReport(2, target);
    report.failure(1, "features/b.feature", "boom");
    report.note(1, "[2] listening");
    report.scenario(0, "a1");
    report.done(0);
    expect(lines).toEqual(["scenario a1", "failure features/b.feature boom", "note [2] listening"]);
  });

  it("writes what is held, in file order, when the run ends early", () => {
    const { target, lines } = recorder();
    const report = createOrderedReport(3, target);
    report.scenario(2, "c1");
    report.scenario(1, "b1");
    report.flush();
    expect(lines).toEqual(["scenario b1", "scenario c1"]);
  });

  it("ignores a file it was told is done twice", () => {
    const { target, lines } = recorder();
    const report = createOrderedReport(2, target);
    report.done(0);
    report.done(0);
    report.scenario(1, "b1");
    expect(lines).toEqual(["scenario b1"]);
  });
});
