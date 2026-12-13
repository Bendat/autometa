// A report panel: who owns what, read from the `@owner:` tags of the scenarios.
//
// `autometa-report` builds this file into the report (see `reporting.report.panels` in
// autometa.config.ts), so the report stays one HTML file. It adds an "Owners" tab to the report
// and an "Owners" tab to every group and module page.
import type { PanelContent, PanelModule, Scenario } from "@autometa/report";

const NOBODY = "(no @owner tag)";

/** Anything a reader should look at: a scenario that finished and did not pass or skip. */
const needsAttention = (scenario: Scenario): boolean =>
  scenario.done &&
  scenario.status !== "passed" &&
  scenario.status !== "skipped";

const ownerOf = (scenario: Scenario): string =>
  scenario.labels.owner ?? NOBODY;

const owners = (scenarios: readonly Scenario[]): string[] =>
  [...new Set(scenarios.map(ownerOf))].sort();

const panel: PanelModule = {
  apiVersion: 1,
  register(api) {
    const { h } = api;

    /** One row for each owner: how many scenarios, and links to the ones that are not passing. */
    const ownersTable = (scenarios: readonly Scenario[]): PanelContent =>
      h(
        "table",
        { class: "t" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", null, "Owner"),
            h("th", null, "Scenarios"),
            h("th", null, "Status")
          )
        ),
        h(
          "tbody",
          null,
          owners(scenarios).map((owner) => {
            const theirs = scenarios.filter((s) => ownerOf(s) === owner);
            const failing = theirs.filter(needsAttention);
            return h(
              "tr",
              { key: owner, class: failing.length === 0 ? "quiet" : "" },
              h("td", null, owner),
              h("td", null, String(theirs.length)),
              h(
                "td",
                null,
                failing.length === 0
                  ? "all passed"
                  : failing.map((scenario) =>
                      h(
                        "a",
                        { key: scenario.key, href: `#/s/${scenario.key}` },
                        scenario.name
                      )
                    )
              )
            );
          })
        )
      );

    api.registerPanel({
      id: "owners",
      level: "run",
      title: "Owners",
      render: (context) => ownersTable(context.scenarios),
    });

    // The same table on the page of a group or module, for the scenarios under it.
    api.registerPanel({
      id: "owners",
      level: "node",
      title: "Owners",
      badge: (context) => owners(context.scenarios).length,
      render: (context) => ownersTable(context.scenarios),
    });
  },
};

export default panel;
