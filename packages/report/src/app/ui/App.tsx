import { useEffect, useRef } from "preact/hooks";

import {
  backToTree,
  config,
  density,
  go,
  history,
  isNarrow,
  isProblem,
  route,
  run,
  theme,
  type Route,
} from "../state.js";
import { loadSummaryOf } from "../load-summary.js";
import { panelProblems } from "../panels.js";
import { HistoryPage } from "./History.js";
import { toneOf } from "./bits.js";
import { Icon, StatusMark } from "./icons.js";
import { NodeView } from "./Nodes.js";
import { Overview, RunProblems } from "./Overview.js";
import { panelEntries, panelTab, runContext } from "./Panels.js";
import { FeatureView, ScenarioView } from "./Scenario.js";
import { Toolbar, Tree } from "./Tree.js";

/**
 * The brand mark (the check-bar A: the crossbar is a tick that runs past the right leg), inline so the report
 * stays one file. No tile: the A is indigo on the light theme and white on the dark one, the tick is amber
 * (a little deeper on white).
 */
const Logo = () => {
  const dark = theme.value === "dark";
  return (
    <svg
      class="logo"
      data-mark="autometa"
      width="22"
      height="22"
      viewBox="0 0 128 128"
      aria-hidden="true"
    >
      <path
        d="M36.5 108 L64 23 L91.5 108"
        fill="none"
        stroke={dark ? "#ffffff" : "#4f46e5"}
        stroke-width="12"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <path
        d="M42 80 L56.5 92.5 L95 55"
        fill="none"
        stroke={dark ? "#fbbf24" : "#f59e0b"}
        stroke-width="10.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
};

/** What the detail pane says before anything is selected: the run's state in one line, and the keyboard hint. */
function DetailEmpty() {
  const current = run.value;
  if (!current) {
    return null;
  }
  const problems = current.scenarios.filter(isProblem);
  const wrong = problems.length;
  if (current.scenarios.length === 0 && loadSummaryOf(current)) {
    return (
      <div class="detail-empty">
        <span>
          This run is a load with no scenarios of its own.{" "}
          <a href="#/x/load">See what the load measured.</a>
        </span>
      </div>
    );
  }
  return (
    <div class="detail-empty">
      {wrong ? (
        <span class="stat">
          <StatusMark status={toneOf(problems)} size={16} label={false} />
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
  const nav = useRef<HTMLElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  // The run-level panels that apply: each is a tab of the header, at #/x/<id>.
  const context = current ? runContext(current) : undefined;
  const entries = context ? panelEntries("run", context) : [];
  const entry =
    route.value.page === "panel"
      ? entries.find((candidate) => candidate.definition.id === route.value.panel)
      : undefined;
  // A link to a panel or to #/history in a report built without it shows the overview, not an empty tab.
  const hasHistory = history.value.length > 0;
  const where: Route =
    (route.value.page === "panel" && !entry) ||
    (route.value.page === "history" && !hasHistory)
      ? { page: "overview" }
      : route.value;
  // A load may attach its summary to a run with no scenarios (D-208): the Overview is then the Load panel.
  const loadOnly =
    current && current.scenarios.length === 0
      ? entries.find((candidate) => candidate.definition.id === "load" && loadSummaryOf(current))
      : undefined;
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
  // On a narrow window the tabs scroll inside their row: keep the one of this page on screen.
  useEffect(() => {
    nav.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [!!current, where.page, where.panel]);
  // On a phone the detail takes the tree's place: it opens at its top (hidden between visits, it would keep
  // the last one's scroll position), with focus on the way back.
  useEffect(() => {
    if (isNarrow() && detail.current) {
      detail.current.scrollTop = 0;
      back.current?.focus({ preventScroll: true });
    }
  }, [!!current, route.value.scenario, route.value.feature]);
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
            {config.value.title && (
              <small title={config.value.title}>{config.value.title}</small>
            )}
          </h1>
        </div>
        <nav class="tabs" ref={nav} aria-label="Report sections">
          {tab("#/", where.page === "overview", "Overview")}
          {tab("#/features", where.page === "features", "Features")}
          {entries.map(({ definition, badge }) => (
            <a
              key={definition.id}
              href={`#/x/${encodeURIComponent(definition.id)}`}
              aria-current={
                where.page === "panel" && where.panel === definition.id
                  ? "page"
                  : undefined
              }
            >
              {definition.title}
              {badge !== undefined && <span class="tab-badge">{badge}</span>}
            </a>
          ))}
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
      {panelProblems.value.length > 0 && (
        <div class="panel-problems" role="status">
          {panelProblems.value.map((problem) => (
            <p key={problem}>{problem}</p>
          ))}
        </div>
      )}
      <main id="main" tabIndex={-1}>
        {where.page === "overview" && (
          <div class="page">
            {loadOnly && context ? (
              <>
                <div class="ov">
                  <RunProblems current={current} />
                </div>
                {panelTab(loadOnly, context, "run").body()}
              </>
            ) : (
              <Overview />
            )}
          </div>
        )}
        {where.page === "panel" && entry && context && (
          <div class="page" key={entry.definition.id}>
            {panelTab(entry, context, "run").body()}
          </div>
        )}
        {where.page === "history" && (
          <div class="page page-fill">
            <HistoryPage />
          </div>
        )}
        {where.page === "features" && (
          <div
            class={`split ${
              where.scenario || where.feature ? "has-detail" : ""
            }`}
          >
            <div class="treepane">
              <Toolbar />
              <Tree />
            </div>
            <div class="detail" ref={detail} aria-live="polite">
              <div class="sheet">
                {(where.scenario || where.feature) && (
                  <button
                    ref={back}
                    class="linkish back"
                    onClick={backToTree}
                  >
                    <Icon name="chevron" size={12} />
                    Back to features
                  </button>
                )}
                {where.scenario ? (
                  <ScenarioView keyId={where.scenario} />
                ) : where.feature ? (
                  where.feature.startsWith("n:") ? (
                    <NodeView key={where.feature} id={where.feature} />
                  ) : (
                    <FeatureView key={where.feature} id={where.feature} />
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
