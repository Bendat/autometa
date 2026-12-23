import { parseGherkin } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { featureInputFor } from "../load";
import { planProject, resolveProject, type ProjectInput } from "../pure";

const URI = "features/pay.feature";

const findings = (text: string, paths?: string[]) => {
  const input: ProjectInput = {
    root: "/work/project",
    config: { roots: { features: ["features"] } },
    features: [featureInputFor(URI, parseGherkin(text), undefined, { steps: true })],
    steps: [],
  };
  const model = resolveProject(input, paths ? { paths } : {});
  return [...model.diagnostics, ...planProject(model).diagnostics].filter((entry) => entry.code === "AM2114");
};

const feature = (body: string): string => `Feature: Pay\n\n${body}`;

describe("AM2114: scenarios that cannot be told apart (D-196)", () => {
  it("warns once for two scenarios with one rule and name, naming both and suggesting @id:", () => {
    const found = findings(
      feature(`  Rule: Cards
    Scenario: Pay
      Given a till

    Scenario: Pay
      Given a till
`)
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "warning", uri: URI, line: 7 });
    expect(found[0]?.message).toContain(`"Pay" under Rule "Cards"`);
    expect(found[0]?.message).toContain(`${URI}:4`);
    expect(found[0]?.message).toContain(`${URI}:7`);
    expect(found[0]?.message).toContain("@id:");
  });

  it("warns for two outside every Rule", () => {
    expect(findings(feature("  Scenario: Pay\n    Given a till\n\n  Scenario: Pay\n    Given a till\n"))).toHaveLength(1);
  });

  it("does not warn when the rule tells them apart", () => {
    expect(
      findings(
        feature(`  Scenario: Pay
    Given a till

  Rule: Cards
    Scenario: Pay
      Given a till

  Rule: Vouchers
    Scenario: Pay
      Given a till
`)
      )
    ).toEqual([]);
  });

  it("does not warn when an @id: tag tells them apart", () => {
    expect(findings(feature("  @id:pay-2\n  Scenario: Pay\n    Given a till\n\n  Scenario: Pay\n    Given a till\n"))).toEqual([]);
  });

  const outline = (cell: string, tag = ""): string => `  Scenario Outline: Pay by <method>
    Given a <method>

    ${tag}
    Examples:
      | method |
      | ${cell} |
`;

  it("tells outline rows apart by their cells", () => {
    expect(findings(feature(`${outline("card")}\n${outline("cash")}`))).toEqual([]);
    expect(findings(feature(`${outline("card")}\n${outline("card")}`))).toHaveLength(1);
  });

  it("reads an @id: tag of an Examples block", () => {
    expect(findings(feature(`${outline("card")}\n${outline("card", "@id:pay-2")}`))).toEqual([]);
  });

  it("does not compare the rows of one outline with each other", () => {
    expect(findings(feature(`${outline("card")}      | card |\n`))).toEqual([]);
  });

  it("says nothing of a feature the selection leaves out", () => {
    expect(
      findings(feature("  Scenario: Pay\n    Given a till\n\n  Scenario: Pay\n    Given a till\n"), ["features/other"])
    ).toEqual([]);
  });
});

const duplicates = (features: Record<string, string>, paths?: string[]) => {
  const input: ProjectInput = {
    root: "/work/project",
    config: { roots: { features: ["features"] } },
    features: Object.entries(features).map(([uri, text]) => featureInputFor(uri, parseGherkin(text), undefined, { steps: true })),
    steps: [],
  };
  const model = resolveProject(input, paths ? { paths } : {});
  return planProject(model).diagnostics.filter((entry) => entry.code === "AM2115");
};

describe("AM2115: one @id: value on two scenarios", () => {
  const tagged = (name: string): string => feature(`  @id:pay-1\n  Scenario: ${name}\n    Given a till\n`);

  it("is an error naming every location, across feature files", () => {
    const found = duplicates({ "features/a.feature": tagged("Pay"), "features/b.feature": tagged("Refund") });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "error", uri: "features/b.feature", line: 4 });
    expect(found[0]?.message).toContain("@id:pay-1");
    expect(found[0]?.message).toContain("features/a.feature:4");
    expect(found[0]?.message).toContain("features/b.feature:4");
  });

  it("is found whatever the selection", () => {
    expect(
      duplicates({ "features/a.feature": tagged("Pay"), "features/b.feature": tagged("Refund") }, ["features/other"])
    ).toHaveLength(1);
  });

  it("counts an id the feature's tag gives every scenario", () => {
    const text = "@id:pay\nFeature: Pay\n\n  Scenario: Card\n    Given a till\n\n  Scenario: Cash\n    Given a till\n";
    expect(duplicates({ "features/a.feature": text })).toHaveLength(1);
  });

  it("counts an id on the Examples blocks of two outlines, whatever their cells", () => {
    const outline = (name: string, cell: string): string =>
      `  Scenario Outline: ${name}\n    Given a <method>\n\n    @id:pay-1\n    Examples:\n      | method |\n      | ${cell} |\n`;
    expect(duplicates({ "features/a.feature": feature(`${outline("A", "card")}\n${outline("B", "cash")}`) })).toHaveLength(1);
  });

  it("is silent for one outline, its rows and Examples blocks, and for an empty @id:", () => {
    const one = `  @id:pay-1
  Scenario Outline: Pay
    Given a <method>

    @id:pay-1
    Examples:
      | method |
      | card |
      | cash |

    Examples:
      | method |
      | note |

  @id:
  Scenario: Empty
    Given a till

  @id:
  Scenario: Also empty
    Given a till
`;
    expect(duplicates({ "features/a.feature": feature(one) })).toEqual([]);
  });
});
