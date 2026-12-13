// Draws the panels of the registry: the tabs of a group, feature or scenario page, the tabs of the page
// header, and the notes under an HTTP exchange. A panel that throws, while it is drawn or while its
// condition is read, shows a quiet card in its own tab and nothing else changes.
import type { ComponentChildren } from "preact";
import { useErrorBoundary, useState } from "preact/hooks";

import type {
  ExchangeNote,
  PanelContent,
  PanelContext,
  PanelContextBase,
  PanelDefinition,
  PanelLevel,
} from "../../panels/types.js";
import type {
  FeatureInfo,
  NodeInfo,
  Run,
  Scenario,
} from "../../model/types.js";
import { exchangeNotes, panels } from "../panels.js";
import { config, coverage, go, history } from "../state.js";

// ---- what a panel is given ----------------------------------------------------------------------------

const base = (
  current: Run,
  scenarios: readonly Scenario[]
): PanelContextBase => ({
  run: current,
  history: history.value,
  coverage: coverage.value,
  config: config.value,
  scenarios,
  navigate: go,
});

export const runContext = (current: Run): PanelContext<"run"> =>
  base(current, current.scenarios);

export const nodeContext = (
  current: Run,
  node: NodeInfo,
  scenarios: readonly Scenario[]
): PanelContext<"node"> => ({ ...base(current, scenarios), node });

export const featureContext = (
  current: Run,
  feature: FeatureInfo,
  scenarios: readonly Scenario[]
): PanelContext<"feature"> => ({ ...base(current, scenarios), feature });

export const scenarioContext = (
  current: Run,
  feature: FeatureInfo,
  scenario: Scenario
): PanelContext<"scenario"> => ({
  ...base(current, [scenario]),
  feature,
  scenario,
});

// ---- the quiet error card -----------------------------------------------------------------------------

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export function PanelError({
  title,
  error,
}: {
  title: string;
  error: unknown;
}) {
  return (
    <div class="panel-error" role="status">
      <p>The “{title}” panel could not be drawn. The rest of the report is not affected.</p>
      <p class="muted small mono">{messageOf(error)}</p>
    </div>
  );
}

/** Catches what its children throw while they render, and draws the card instead. */
function Boundary({
  title,
  children,
}: {
  title: string;
  children: ComponentChildren;
}) {
  const [error] = useErrorBoundary((caught) => console.error(caught));
  return error ? <PanelError title={title} error={error} /> : <>{children}</>;
}

/** The panel's own component, so the hooks a panel calls belong to the panel and not to the page around it. */
function PanelBody({
  definition,
  context,
}: {
  definition: PanelDefinition;
  context: PanelContext;
}) {
  return <>{definition.render(context as never) as ComponentChildren}</>;
}

// ---- tabs ---------------------------------------------------------------------------------------------

export interface Tab {
  /**
   * Names the tab among the tabs of the page. A page's own tabs and the tabs of panels are told apart
   * by `panel`, so a panel may have any id, `summary` and `steps` included.
   */
  id: string;
  /** True for the tab of a registered panel. */
  panel?: boolean;
  title: string;
  badge?: string | number | undefined;
  body: () => ComponentChildren;
}

/** The element id of a tab: `tab-p-<id>` for a panel and `tab-b-<id>` for a tab of the page, which cannot meet. */
const domId = (tab: Tab): string =>
  `tab-${tab.panel ? "p" : "b"}-${tab.id.replace(/[^\w-]/g, "_")}`;

/** The key a tab is picked by: the id, with the kind of tab, so a panel's `summary` is not the page's. */
const keyOf = (tab: Tab): string => `${tab.panel ? "panel" : "page"}:${tab.id}`;

/**
 * A row of tabs and the body of the selected one. With one tab there is no row: the body is shown
 * as it is. The selected tab is remembered while the page stays (and falls back to the first when
 * the one picked is not offered for the next thing shown).
 */
export function Tabbed({
  label,
  tabs,
}: {
  label: string;
  tabs: readonly Tab[];
}) {
  const [picked, setPicked] = useState(tabs[0] && keyOf(tabs[0]));
  const shown = tabs.find((tab) => keyOf(tab) === picked) ?? tabs[0];
  if (shown === undefined) {
    return null;
  }
  if (tabs.length === 1) {
    return <div role="tabpanel">{shown.body()}</div>;
  }
  const move = (event: KeyboardEvent): void => {
    const at = tabs.indexOf(shown);
    const next =
      event.key === "ArrowRight"
        ? (at + 1) % tabs.length
        : event.key === "ArrowLeft"
        ? (at + tabs.length - 1) % tabs.length
        : event.key === "Home"
        ? 0
        : event.key === "End"
        ? tabs.length - 1
        : -1;
    if (next < 0) {
      return;
    }
    event.preventDefault();
    const tab = tabs[next] as Tab;
    setPicked(keyOf(tab));
    queueMicrotask(() => document.getElementById(domId(tab))?.focus());
  };
  return (
    <>
      <div class="tabs2" role="tablist" aria-label={label} onKeyDown={move}>
        {tabs.map((tab) => (
          <button
            key={keyOf(tab)}
            role="tab"
            id={domId(tab)}
            aria-selected={tab === shown}
            aria-controls="tabpanel"
            tabIndex={tab === shown ? 0 : -1}
            onClick={() => setPicked(keyOf(tab))}
          >
            {tab.title}
            {tab.badge !== undefined && <span class="bd">{tab.badge}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="tabpanel" aria-labelledby={domId(shown)}>
        {shown.body()}
      </div>
    </>
  );
}

// ---- panels as tabs -----------------------------------------------------------------------------------

/** A registered panel that applies here: its definition, its badge, and the reason its condition failed, if it did. */
export interface PanelEntry {
  definition: PanelDefinition;
  badge: string | number | undefined;
  failed?: unknown;
}

/**
 * The panels of one level that apply to this context, in order. A `when` that throws keeps the panel
 * (its tab then shows the error card); a `badge` that throws shows no badge.
 */
export function panelEntries<L extends PanelLevel>(
  level: L,
  context: PanelContext<L>
): PanelEntry[] {
  return panels.value
    .map((definition, at) => ({ definition, at }))
    .filter(({ definition }) => definition.level === level)
    .sort(
      (a, b) =>
        (a.definition.order ?? 100) - (b.definition.order ?? 100) ||
        a.at - b.at
    )
    .flatMap(({ definition }): PanelEntry[] => {
      let failed: unknown;
      let applies = true;
      try {
        applies = definition.when ? definition.when(context as never) : true;
      } catch (error) {
        console.error(error);
        failed = error;
      }
      if (!applies) {
        return [];
      }
      let badge: string | number | undefined;
      try {
        badge = definition.badge?.(context as never);
      } catch {
        badge = undefined;
      }
      return [{ definition, badge, ...(failed === undefined ? {} : { failed }) }];
    });
}

/**
 * The panel as a tab: drawn inside its own boundary, so a failure stays in the tab. `scope` names
 * what the panel is about (a node, a feature, a scenario), so a panel that failed for one thing is
 * drawn afresh for the next.
 */
export function panelTab(
  entry: PanelEntry,
  context: PanelContext,
  scope: string
): Tab {
  const { definition } = entry;
  return {
    id: definition.id,
    panel: true,
    title: definition.title,
    badge: entry.badge,
    body: () => (
      <Boundary key={`${scope}|${definition.id}`} title={definition.title}>
        {entry.failed === undefined ? (
          <PanelBody definition={definition} context={context} />
        ) : (
          <PanelError title={definition.title} error={entry.failed} />
        )}
      </Boundary>
    ),
  };
}

/** The panels of this level as tabs, for a page to put after its own. `scope` names what the page is about. */
export function panelTabs<L extends PanelLevel>(
  level: L,
  context: PanelContext<L>,
  scope: string
): Tab[] {
  return panelEntries(level, context).map((entry) =>
    panelTab(entry, context as PanelContext, scope)
  );
}

// ---- notes under an HTTP exchange ---------------------------------------------------------------------

function Note({
  note,
  id,
  exchange,
}: {
  note: ExchangeNote;
  id: string;
  exchange: Readonly<Record<string, unknown>>;
}) {
  const content: PanelContent = note(id, exchange);
  return content === null || content === undefined || content === false ? null : (
    <p class="note xnote">{content as ComponentChildren}</p>
  );
}

/** What the panels that registered a note say about one exchange. */
export function ExchangeNotes({
  id,
  exchange,
}: {
  id: string;
  exchange: Readonly<Record<string, unknown>>;
}) {
  const notes = exchangeNotes.value;
  if (notes.length === 0) {
    return null;
  }
  return (
    <>
      {notes.map((note, at) => (
        <Boundary key={at} title="exchange note">
          <Note note={note} id={id} exchange={exchange} />
        </Boundary>
      ))}
    </>
  );
}
