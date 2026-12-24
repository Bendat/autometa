import { parseGherkin } from "@autometa/gherkin";
import { describe, expect, it } from "vitest";

import { featureInputFor } from "../load";
import { AM1028, AM3604, planProject, resolveProject, type ProjectInput } from "../pure";

const inputFor = (features: Record<string, string>): ProjectInput => ({
  root: "/work/project",
  config: { roots: { features: ["features"] } },
  features: Object.entries(features).map(([uri, text]) => featureInputFor(uri, parseGherkin(text), undefined, { steps: true })),
  steps: [],
});

const findings = (features: Record<string, string>, code: string, paths?: string[]) =>
  planProject(resolveProject(inputFor(features), paths ? { paths } : {})).diagnostics.filter((entry) => entry.code === code);

const TAGGED = `@perf
Feature: Tagged

  @perf:load
  Scenario: Many orders
    Given a till

  Rule: Refunds
    @Perf:soak @perf:weight=2
    Scenario: Refund twice
      Given a till

    Scenario Outline: Refund <kind>
      Given a <kind>

      @perf:wieght=3
      Examples:
        | kind |
        | part |

  @perf:weight=0
  Scenario: Weighed wrong
    Given a till
`;

describe("AM1028: a @perf: tag that performance mode does not read (D-204)", () => {
  it("warns for each unknown @perf: tag, once on the element it is written on, and not for @perf or a weight", () => {
    const found = findings({ "features/tagged.feature": TAGGED }, AM1028);
    // `@Perf:soak` is another tag than `@perf:...`: tags are case-sensitive.
    expect(found.map((entry) => [entry.line, entry.severity, entry.uri])).toEqual([
      [5, "warning", "features/tagged.feature"],
      [17, "warning", "features/tagged.feature"],
    ]);
    expect(found[0]?.message).toBe(
      'The @perf:load tag on Scenario "Many orders" is not a tag performance mode reads: it reads @perf and ' +
        "@perf:weight=<number>, so this tag does nothing.\nRename or remove the tag."
    );
    expect(found[1]?.message).toBe(
      'The @perf:wieght=3 tag on an Examples block of "Refund <kind>" is not a tag performance mode reads: it reads ' +
        "@perf and @perf:weight=<number>, so this tag does nothing.\nDid you mean @perf:weight=3?"
    );
  });

  it("is not raised for a tag that only starts with the same letters, or for a feature the selection leaves out", () => {
    expect(
      findings(
        { "features/other.feature": "@performance @perfect @perf-x @perfs:1 @serial\nFeature: Other\n\n  Scenario: Fine\n    Given a till\n" },
        AM1028
      )
    ).toEqual([]);
    const features = { "features/tagged.feature": TAGGED, "features/clean.feature": "Feature: Clean\n\n  Scenario: Fine\n    Given a till\n" };
    expect(findings(features, AM1028, ["features/clean.feature"])).toEqual([]);
  });
});

describe("AM3604 at plan time: a perf weight that is not a number above 0 (D-204)", () => {
  it("is an error where the tag is written, in the words the load uses", () => {
    const found = findings({ "features/tagged.feature": TAGGED }, AM3604);
    expect(found.map((entry) => [entry.line, entry.severity])).toEqual([[22, "error"]]);
    expect(found[0]?.message).toBe(
      'The @perf:weight=0 tag on Scenario "Weighed wrong" gives no weight a load can use: a weight is a number above 0, such as @perf:weight=3.'
    );
  });
});
