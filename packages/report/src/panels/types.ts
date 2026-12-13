/**
 * The panel extension point: what a panel module is handed and what it registers. A panel adds a tab
 * to the report at one of four levels: the run (a tab of the page's header), a group or module, a
 * feature, or a scenario. The report's own Coverage tab is registered through this API, so the API is
 * enough to write one.
 *
 * The types here name nothing from the report's UI library. A panel draws with `api.h` (a `createElement`)
 * and `api.hooks`, which the report hands it, so a panel module imports nothing from the report at run
 * time and the single-file report stays one file.
 */
import type { CoverageDoc } from "../model/coverage.js";
import type { HistoryPoint } from "../model/history.js";
import type {
  FeatureInfo,
  NodeInfo,
  ReportConfig,
  Run,
  Scenario,
} from "../model/types.js";

/** The version of the panel API this report offers. A panel module declares the one it was written for. */
export const PANEL_API_VERSION = 1;

export type PanelLevel = "run" | "node" | "feature" | "scenario";

/** What `h` returns: an element. A panel passes it back and draws nothing from it. */
export interface PanelElement {
  readonly type: unknown;
  readonly props: unknown;
}

/** What a panel may render: text, numbers, elements, lists of them, or nothing. */
export type PanelContent =
  | PanelElement
  | string
  | number
  | boolean
  | null
  | undefined
  | readonly PanelContent[];

/** A component a panel hands to `h`: a function of its props. */
export type PanelComponent = (props: never) => PanelContent;

/** `createElement`: `h("p", { class: "note" }, "text")`, or `h(Component, props, ...children)`. */
export type PanelH = (
  type: string | PanelComponent,
  props?: Record<string, unknown> | null,
  ...children: PanelContent[]
) => PanelElement;

/**
 * The hooks a panel may call while it renders. They keep a panel's own state (a sort order, an open
 * row) between renders, and are called in the same order every time, as in any component.
 */
export interface PanelHooks {
  useState<T>(
    initial: T | (() => T)
  ): [T, (next: T | ((previous: T) => T)) => void];
  useMemo<T>(compute: () => T, deps: readonly unknown[]): T;
  useEffect(
    effect: () => void | (() => void),
    deps?: readonly unknown[]
  ): void;
  useRef<T>(initial: T): { current: T };
  useCallback<T extends (...args: never[]) => unknown>(
    callback: T,
    deps: readonly unknown[]
  ): T;
}

/**
 * What every panel is given. All of it is read-only data: the run is the redacted model the report
 * itself shows, so a panel never sees a value the report masked. Do not change it.
 */
export interface PanelContextBase {
  readonly run: Run;
  /** The history the report was built with, oldest first, this run last. Empty without one. */
  readonly history: readonly HistoryPoint[];
  /** The coverage documents the report was built with. Empty without any. */
  readonly coverage: readonly CoverageDoc[];
  readonly config: ReportConfig;
  /** The scenarios the panel is about: the whole run, a node's, a feature's, or the one scenario. */
  readonly scenarios: readonly Scenario[];
  /** Go to a place in the report: `navigate("#/s/<scenario key>")`, `navigate("#/f/n:<node>")`. */
  navigate(hash: string): void;
}

export interface PanelContextByLevel {
  run: PanelContextBase;
  /** A group or module. `scenarios` are those of its features and of the modules under it. */
  node: PanelContextBase & { readonly node: NodeInfo };
  feature: PanelContextBase & { readonly feature: FeatureInfo };
  scenario: PanelContextBase & {
    readonly feature: FeatureInfo;
    readonly scenario: Scenario;
  };
}

export type PanelContext<L extends PanelLevel = PanelLevel> =
  PanelContextByLevel[L];

export interface PanelDefinition<L extends PanelLevel = PanelLevel> {
  /** Unique among the panels of its level. A panel registered again under the same id and level replaces the first. */
  readonly id: string;
  readonly level: L;
  /** The tab's name. */
  readonly title: string;
  /** Where the tab sits among the panels of its level: lower first, then in the order they were registered. Default 100. */
  readonly order?: number | undefined;
  /** The tab is shown only when this is true. Left out, it is always shown. */
  when?(context: PanelContext<L>): boolean;
  /** A short figure drawn beside the title, such as a count. */
  badge?(context: PanelContext<L>): string | number | undefined;
  /** The panel's body. It runs as part of a component, so `api.hooks` can be used in it. */
  render(context: PanelContext<L>): PanelContent;
}

/**
 * A line a panel adds under one HTTP exchange in a scenario: what the panel knows about that call.
 * `exchange` is the exchange record as the run holds it (method, status, operation, and the rest of
 * what `application/vnd.autometa.http-exchange+json` carries). Return `null` for an exchange the note has
 * nothing to say about.
 */
export type ExchangeNote = (
  attachmentId: string,
  exchange: Readonly<Record<string, unknown>>
) => PanelContent;

/** What a panel module's `register` function is handed. */
export interface PanelApi {
  /** The API version this object implements: the module's `apiVersion`. */
  readonly version: typeof PANEL_API_VERSION;
  registerPanel<L extends PanelLevel>(definition: PanelDefinition<L>): void;
  registerExchangeNote(note: ExchangeNote): void;
  readonly h: PanelH;
  readonly hooks: PanelHooks;
}

/**
 * A panel module: the default export of the file `reporting.report.panels` names. `apiVersion` is the
 * version of this API the module was written for; a report that does not offer it refuses the module
 * with a message that says which versions it does offer.
 *
 * ```js
 * export default {
 *   apiVersion: 1,
 *   register(api) {
 *     const { h } = api;
 *     api.registerPanel({
 *       id: "hello", level: "run", title: "Hello",
 *       render: (context) => h("p", null, `${context.scenarios.length} scenarios`),
 *     });
 *   },
 * };
 * ```
 */
export interface PanelModule {
  readonly apiVersion: typeof PANEL_API_VERSION;
  register(api: PanelApi): void;
}

/** A panel module as the report file carries it: bundled to one script, so the report needs no file beside it. */
export interface EmbeddedPanel {
  /** The module's path as the config or command line named it, with forward slashes. */
  readonly file: string;
  /** The module and everything it imports, as one script that evaluates to the module's exports. */
  readonly code: string;
}
