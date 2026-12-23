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
