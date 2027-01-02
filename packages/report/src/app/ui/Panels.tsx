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
import { PANEL_FAILED, exchangeNotes, panels, sourceOf } from "../panels.js";
import { config, coverage, go, history, route, run as current } from "../state.js";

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

/** Where a panel is drawn: the run, a group or module, a feature or a scenario. */
function placeOf(level: PanelLevel, context: PanelContext): string {
  switch (level) {
    case "node": {
      const { node } = context as PanelContext<"node">;
      return `${node.kind} ${node.id}`;
    }
    case "feature":
      return `feature “${(context as PanelContext<"feature">).feature.name}”`;
    case "scenario":
      return `scenario “${(context as PanelContext<"scenario">).scenario.name}”`;
    default:
      return "the run";
  }
}

/** What failed, where, and from which module: the facts the card gives its reader. */
interface Failure {
  /** `The “Owners” panel`, `An exchange note`. */
  what: string;
  /** The module that registered it. */
  module: string;
  /** `the run`, `module backoffice`, `scenario “…”`. */
  place: string;
}

export function PanelError({
  failure,
  error,
}: {
  failure: Failure;
  error: unknown;
}) {
  const stack = error instanceof Error ? error.stack : undefined;
  return (
    <div class="panel-error" role="status">
      <p>
        {PANEL_FAILED}: {failure.what} ({failure.module}) could not be drawn for{" "}
        {failure.place}. The rest of the report is not affected.
      </p>
      <p class="muted small mono">{messageOf(error)}</p>
      {stack !== undefined && (
        <details class="small">
          <summary>Stack</summary>
          <pre class="mono small">{stack}</pre>
        </details>
      )}
    </div>
  );
}

/** Catches what its children throw while they render, and draws the card instead. */
function Boundary({
  failure,
  children,
}: {
  failure: Failure;
  children: ComponentChildren;
}) {
  const [error] = useErrorBoundary((caught) => console.error(caught));
  return error ? <PanelError failure={failure} error={error} /> : <>{children}</>;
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
  const failure: Failure = {
    what: `The “${definition.title}” panel`,
    module: sourceOf(definition),
    place: placeOf(definition.level, context),
  };
  return {
    id: definition.id,
    panel: true,
    title: definition.title,
    badge: entry.badge,
    body: () => (
      <Boundary key={`${scope}|${definition.id}`} failure={failure}>
        {entry.failed === undefined ? (
          <PanelBody definition={definition} context={context} />
        ) : (
          <PanelError failure={failure} error={entry.failed} />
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
  return isNote(content) ? <p class="note xnote">{content as ComponentChildren}</p> : null;
}

/** The scenario the reader is looking at, which is where a note under an exchange is drawn. */
function noteFailure(note: ExchangeNote): Failure {
  const key = route.value.scenario;
  const scenario = current.value?.scenarios.find((candidate) => candidate.key === key);
  return {
    what: "An exchange note",
    module: sourceOf(note),
    place: scenario ? `scenario “${scenario.name}”` : "an exchange",
  };
}

const isNote = (content: PanelContent): boolean => content !== null && content !== undefined && content !== false;

/**
 * How many notes these exchanges have between them, for a line that hides them. A note that throws counts: unfolding
 * shows its card.
 */
export function noteCount(
  exchanges: readonly { readonly id: string; readonly exchange: Readonly<Record<string, unknown>> }[]
): number {
  let count = 0;
  for (const note of exchangeNotes.value) {
    for (const { id, exchange } of exchanges) {
      try {
        if (isNote(note(id, exchange))) count += 1;
      } catch {
        count += 1;
      }
    }
  }
  return count;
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
        <Boundary key={at} failure={noteFailure(note)}>
          <Note note={note} id={id} exchange={exchange} />
        </Boundary>
      ))}
    </>
  );
}
