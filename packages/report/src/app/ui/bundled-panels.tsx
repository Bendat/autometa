// The panels the report ships. The Coverage tab is one of them, registered through the same
// `registerPanel` an external module uses: the API is enough to write a tab of this size.
import { loadSummaryOf } from "../load-summary.js";
import { registerPanel } from "../panels.js";
import { CoveragePage, NodeCoverage, flaggedBy } from "./Coverage.js";
import { LoadPage } from "./Load.js";

export function registerBundledPanels(): void {
  registerPanel({
    id: "load",
    level: "run",
    title: "Load",
    order: 5,
    when: (context) => loadSummaryOf(context.run) !== undefined,
    render: () => <LoadPage />,
  });
  registerPanel({
    id: "coverage",
    level: "run",
    title: "Coverage",
    order: 10,
    when: (context) => context.coverage.length > 0,
    render: () => <CoveragePage />,
  });
  registerPanel({
    id: "coverage",
    level: "node",
    title: "Coverage",
    order: 10,
    when: (context) => context.coverage.length > 0,
    badge: (context) => {
      const flagged = flaggedBy(context.scenarios);
      return flagged > 0 ? flagged : undefined;
    },
    render: (context) => (
      <NodeCoverage node={context.node} scenarios={context.scenarios} />
    ),
  });
}
