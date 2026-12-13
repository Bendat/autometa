import { useEffect } from "preact/hooks";

import {
  config,
  coverage,
  density,
  go,
  history,
  isProblem,
  route,
  run,
  theme,
  type Route,
} from "../state.js";
import { CoveragePage } from "./Coverage.js";
import { HistoryPage } from "./History.js";
import { Icon, StatusMark } from "./icons.js";
import { NodeView } from "./Nodes.js";
import { Overview } from "./Overview.js";
import { FeatureView, ScenarioView } from "./Scenario.js";
import { Toolbar, Tree } from "./Tree.js";

const Logo = () => (
  <svg
    class="logo"
    width="20"
    height="20"
    viewBox="0 0 20 20"
    aria-hidden="true"
  >
    <rect width="20" height="20" rx="6" fill="var(--accent)" />
    <path
      d="M6 14l4-8 4 8M7.6 11h4.8"
      stroke="var(--on-status)"
      stroke-width="1.8"
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
  </svg>
);

/** What the detail pane says before anything is selected: the run's state in one line, and the keyboard hint. */
function DetailEmpty() {
  const current = run.value;
  if (!current) {
    return null;
  }
  const wrong = current.scenarios.filter(isProblem).length;
  return (
    <div class="detail-empty">
      {wrong ? (
        <span class="stat">
          <StatusMark status="failed" size={16} label={false} />
          {wrong} of {current.scenarios.length} scenarios need attention. Their
          features are open in the tree.
        </span>
      ) : (
        <span class="stat">
          <StatusMark status="passed" size={16} label={false} />
          All {current.scenarios.length} scenarios passed. Open a feature to see
          its scenarios.
        </span>
      )}
      <span>
        Arrow keys move through the tree, → opens a feature, ← closes it, /
        searches.
      </span>
    </div>
  );
}

export function App() {
  const current = run.value;
  const hasCoverage = coverage.value.length > 0;
  // A link to #/coverage or #/history in a report built without one shows the overview, not an empty tab.
  const hasHistory = history.value.length > 0;
  const where: Route =
    (route.value.page === "coverage" && !hasCoverage) ||
    (route.value.page === "history" && !hasHistory)
      ? { page: "overview" }
      : route.value;
  useEffect(() => {
    // "/" focuses search, like most developer tools.
    const onKey = (event: KeyboardEvent): void => {
      const typing =
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        if (route.value.page !== "features") {
          go("#/features");
        }
        setTimeout(() => document.getElementById("q")?.focus(), 30);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  if (!current) {
    return (
      <div class="empty" role="status">
        Loading report…
      </div>
    );
  }
  const dark = theme.value === "dark";
  const compact = density.value === "compact";
  const tab = (href: string, on: boolean, label: string) => (
    <a href={href} aria-current={on ? "page" : undefined}>
      {label}
    </a>
  );
  return (
    <div class="shell">
      <a class="skip" href="#main">
        Skip to content
      </a>
      <header class="top">
        <div class="brand">
          <Logo />
          <h1>
            Autometa Report
            {config.value.title && <small>{config.value.title}</small>}
          </h1>
        </div>
        <nav class="tabs" aria-label="Report sections">
          {tab("#/", where.page === "overview", "Overview")}
          {tab("#/features", where.page === "features", "Features")}
          {hasCoverage &&
            tab("#/coverage", where.page === "coverage", "Coverage")}
          {hasHistory && tab("#/history", where.page === "history", "History")}
        </nav>
        <span class="spacer" />
        <button
          class="ibtn"
          onClick={() => (density.value = compact ? "comfortable" : "compact")}
          aria-pressed={compact}
          aria-label="Compact rows"
          title={compact ? "Comfortable rows" : "Compact rows"}
        >
          <Icon name={compact ? "comfort" : "density"} />
        </button>
        <button
          class="ibtn"
          onClick={() => (theme.value = dark ? "light" : "dark")}
          aria-label={`Switch to ${dark ? "light" : "dark"} theme`}
          title={`Switch to ${dark ? "light" : "dark"} theme`}
        >
          <Icon name={dark ? "sun" : "moon"} />
        </button>
      </header>
      <main id="main" tabIndex={-1}>
        {where.page === "overview" && (
          <div class="page">
            <Overview />
          </div>
        )}
        {where.page === "coverage" && (
          <div class="page">
            <CoveragePage />
          </div>
        )}
        {where.page === "history" && (
          <div class="page page-fill">
            <HistoryPage />
          </div>
        )}
        {where.page === "features" && (
          <div class="split">
            <div class="treepane">
              <Toolbar />
              <Tree />
            </div>
            <div class="detail" aria-live="polite">
              <div class="sheet">
                {where.scenario ? (
                  <ScenarioView keyId={where.scenario} />
                ) : where.feature ? (
                  where.feature.startsWith("n:") ? (
                    <NodeView id={where.feature} />
                  ) : (
                    <FeatureView id={where.feature} />
                  )
                ) : (
                  <DetailEmpty />
                )}
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
