// The panel registry: every panel the report can show, the bundled ones (the Coverage tab) and the
// modules the report was built with. A panel adds a tab at one of four levels (run, node, feature,
// scenario). The registry holds the definitions; `ui/Panels.tsx` draws them.
import { h } from "preact";
import * as hooks from "preact/hooks";
import { signal } from "@preact/signals";

import { PANEL_GLOBAL, checkPanelModule } from "../panels/module.js";
import {
  PANEL_API_VERSION,
  type EmbeddedPanel,
  type ExchangeNote,
  type PanelApi,
  type PanelDefinition,
  type PanelH,
  type PanelHooks,
  type PanelLevel,
} from "../panels/types.js";

/** The codes the build gives these refusals (`errors.ts`); the report names them the same way when it refuses at view time. */
const UNLOADABLE = "AM3410";
const REFUSED = "AM3411";

/** The code of a panel, or a note, that throws while the report draws it. It is the card's, as it is in no stream the report reads. */
export const PANEL_FAILED = "AM3412";

/** What a panel or note registered by the report itself is said to come from. */
const BUILT_IN = "built in";

/** The module being registered, while its `register` runs; so what it registers can say where it came from. */
let registering: string | undefined;
const sources = new WeakMap<object, string>();

/** The module a panel or a note was registered by (`built in` for the report's own). */
export const sourceOf = (registered: object): string =>
  sources.get(registered) ?? BUILT_IN;

const LEVELS: readonly PanelLevel[] = ["run", "node", "feature", "scenario"];

/** Every registered panel, in the order they were registered. */
export const panels = signal<readonly PanelDefinition[]>([]);
/** The notes panels add under an HTTP exchange. */
export const exchangeNotes = signal<readonly ExchangeNote[]>([]);
/** Modules that could not be run, each as the sentence that says why. Empty when every module ran. */
export const panelProblems = signal<readonly string[]>([]);

const text = (value: unknown): string =>
  value instanceof Error ? value.message : String(value);

/** Registers a panel, or replaces the one with the same id and level. A malformed definition throws a message that names the problem. */
export function registerPanel<L extends PanelLevel>(
  definition: PanelDefinition<L>
): void {
  const candidate = definition as unknown as Record<string, unknown>;
  const problem = (what: string): never => {
    throw new Error(`registerPanel: ${what}`);
  };
  if (typeof candidate !== "object" || candidate === null) {
    problem("expected a definition object");
  }
  if (typeof candidate.id !== "string" || candidate.id === "") {
    problem("id must be a non-empty string");
  }
  if (!LEVELS.includes(candidate.level as PanelLevel)) {
    problem(
      `level must be one of ${LEVELS.join(", ")} (panel "${String(
        candidate.id
      )}" has ${JSON.stringify(candidate.level)})`
    );
  }
  if (typeof candidate.title !== "string" || candidate.title === "") {
    problem(`title must be a non-empty string (panel "${String(candidate.id)}")`);
  }
  if (typeof candidate.render !== "function") {
    problem(`render must be a function (panel "${String(candidate.id)}")`);
  }
  for (const optional of ["when", "badge"] as const) {
    if (candidate[optional] !== undefined && typeof candidate[optional] !== "function") {
      problem(`${optional} must be a function (panel "${String(candidate.id)}")`);
    }
  }
  const next = definition as unknown as PanelDefinition;
  if (registering !== undefined) {
    sources.set(next, registering);
  }
  const at = panels.peek().findIndex(
    (known) => known.id === next.id && known.level === next.level
  );
  panels.value =
    at < 0
      ? [...panels.peek(), next]
      : panels.peek().map((known, index) => (index === at ? next : known));
}

export function registerExchangeNote(note: ExchangeNote): void {
  if (typeof note !== "function") {
    throw new Error("registerExchangeNote: expected a function");
  }
  if (registering !== undefined) {
    sources.set(note, registering);
  }
  exchangeNotes.value = [...exchangeNotes.peek(), note];
}

const panelHooks: PanelHooks = {
  useState: hooks.useState as PanelHooks["useState"],
  useMemo: hooks.useMemo as PanelHooks["useMemo"],
  useEffect: hooks.useEffect as PanelHooks["useEffect"],
  useRef: hooks.useRef as PanelHooks["useRef"],
  useCallback: hooks.useCallback as PanelHooks["useCallback"],
};

/** The object a panel module's `register` is handed. */
export const panelApi: PanelApi = {
  version: PANEL_API_VERSION,
  registerPanel,
  registerExchangeNote,
  h: h as unknown as PanelH,
  hooks: panelHooks,
};

/**
 * Runs the panel modules the report was built with: each is a script that evaluates to the module's
 * exports. A module that is refused, or that throws while it registers, is reported in `panelProblems`
 * and the rest of the report is unaffected.
 */
export function loadEmbeddedPanels(embedded: readonly EmbeddedPanel[]): void {
  const problems: string[] = [];
  for (const panel of embedded) {
    try {
      const exports: unknown = new Function(
        `${panel.code}\n;return ${PANEL_GLOBAL};`
      )();
      const checked = checkPanelModule(exports, panel.file);
      if (!checked.ok) {
        problems.push(`${REFUSED}: ${checked.message}`);
        continue;
      }
      registering = panel.file;
      checked.module.register(panelApi);
    } catch (error) {
      console.error(error);
      problems.push(
        `${UNLOADABLE}: ${panel.file} could not be loaded: ${text(error)}`
      );
    }
  }
  registering = undefined;
  panelProblems.value = problems;
}
