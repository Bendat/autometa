import { parseGherkin } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { featureInputFor } from "../load";
import { planProject, resolveProject, type ProjectInput } from "../pure";

const inputFor = (features: Record<string, string>): ProjectInput => ({
  root: "/work/project",
  config: { roots: { features: ["features"] } },
  features: Object.entries(features).map(([uri, text]) => featureInputFor(uri, parseGherkin(text), undefined, { steps: true })),
  steps: [],
});

const findings = (features: Record<string, string>, paths?: string[]) =>
  planProject(resolveProject(inputFor(features), paths ? { paths } : {})).diagnostics.filter((entry) => entry.code === "AM1026");

const TAGGED = `@perf
Feature: Tagged

  @perf:load
  Scenario: Many orders
    Given a till

  Rule: Refunds
    @Perf:soak
    Scenario: Refund twice
      Given a till

    Scenario Outline: Refund <kind>
      Given a <kind>

      @perf:p95
      Examples:
        | kind |
        | part |

  Scenario: Fine
    Given a till
`;

describe("AM1026: the @perf tags are reserved for the performance mode (D-158)", () => {
  it("warns for each feature, rule, scenario or Examples block that carries one, once where it is written", () => {
    const found = findings({ "features/tagged.feature": TAGGED });
    // `@Perf:soak` is another tag than `@perf:...`: tags are case-sensitive.
    expect(found.map((entry) => [entry.line, entry.severity, entry.uri])).toEqual([
      [2, "warning", "features/tagged.feature"],
      [5, "warning", "features/tagged.feature"],
      [17, "warning", "features/tagged.feature"],
    ]);
    expect(found[0]?.message).toContain('The @perf tag on Feature "Tagged" is reserved');
    expect(found[1]?.message).toContain('The @perf:load tag on Scenario "Many orders" is reserved');
    expect(found[2]?.message).toContain("an Examples block");
  });

  it("says the namespace is reserved for the performance mode, that the tag does nothing now, and to rename it", () => {
    const [feature] = findings({ "features/tagged.feature": TAGGED });
    expect(feature?.message).toContain("performance mode");
    expect(feature?.message).toContain("does nothing");
    expect(feature?.message).toContain("Rename the tag");
    expect(feature?.message).toContain("@perf and every tag that starts with @perf:");
  });

  it("is not raised for a tag that only starts with the same letters, or for tags it does not reserve", () => {
    expect(
      findings({
        "features/other.feature": "@performance @perfect @perf-x @perfs:1 @serial @concurrent\nFeature: Other\n\n  Scenario: Fine\n    Given a till\n",
      })
    ).toEqual([]);
  });

  it("is not raised for a feature the selection leaves out", () => {
    const features = { "features/tagged.feature": TAGGED, "features/clean.feature": "Feature: Clean\n\n  Scenario: Fine\n    Given a till\n" };
    expect(findings(features, ["features/clean.feature"])).toEqual([]);
    expect(findings(features, ["features/tagged.feature"]).length).toBe(3);
  });

  it("is a warning of the plan, as AM2402 is, and not an error", () => {
    const plan = planProject(resolveProject(inputFor({ "features/tagged.feature": TAGGED })));
    expect(plan.diagnostics.filter((entry) => entry.code === "AM1026").every((entry) => entry.severity === "warning")).toBe(true);
  });
});
