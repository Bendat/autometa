// THROWAWAY spike. The node side of the capture: it drains what the page queued and attaches one record per step to the
// Messages stream, through the same seam `@autometa/http`'s ledger uses (`@autometa/executor/attach-api`, D-114), so this
// file imports nothing from the runner.
import { sharedState } from "@autometa/errors";
import type { Page } from "playwright-core";

/** The media type the spike writes. The real name is Q-nn (ui-coverage design). */
export const UI_OBSERVATIONS_MEDIA_TYPE = "application/vnd.autometa.ui-observations+json";

interface AttachApi {
  attach(data: string, mediaType: string, options?: { name?: string }): Promise<void>;
}
const attachApi = sharedState<AttachApi>("@autometa/executor/attach-api", 1, "@autometa/examples-ui-coverage-spike");

export interface UiElement {
  readonly role: string;
  readonly name: string;
  /** A shared landmark (`navigation "Main"`, `banner`, `contentinfo`): counted once for the region, not per route. */
  readonly region?: string;
}

/** One thing the page queued: a view of a route (with what was on it), or an action on an element. */
export type UiEntry =
  | { readonly t: "view"; readonly how: string; readonly url: string; readonly title: string; readonly elements: UiElement[]; readonly at: number }
  | {
      readonly t: "act";
      readonly action: "click" | "fill" | "check" | "select";
      readonly role: string;
      readonly name: string;
      readonly region?: string;
      readonly url: string;
      readonly elements: UiElement[];
      readonly at: number;
    };

/**
 * `application/vnd.autometa.ui-observations+json`, spike version 1: what one step did in the browser. Present elements
 * are folded per route (role, name and how many there were at most), so a record stays small however often the page
 * was inventoried.
 */
export interface UiObservationsRecord {
  readonly version: 1;
  /** The step these happened in: its keyword as written and its type (context, action, outcome). */
  readonly step: { readonly keyword: string; readonly text: string; readonly type: string };
  readonly participant?: string;
  readonly views: { readonly url: string; readonly title: string; readonly how: string }[];
  readonly actions: { readonly action: string; readonly role: string; readonly name: string; readonly region?: string; readonly url: string }[];
  readonly present: { readonly url: string; readonly elements: (UiElement & { readonly count: number })[] }[];
}

const DRAIN = `(() => { const q = JSON.parse(sessionStorage.getItem("__autometaUi") ?? "[]"); sessionStorage.removeItem("__autometaUi"); return q; })()`;

async function drain(page: Page): Promise<UiEntry[]> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.waitForLoadState("domcontentloaded");
      return (await page.evaluate(DRAIN)) as UiEntry[];
    } catch {
      // The step ended mid-navigation: the context was destroyed. Wait for the next document and try again.
      await page.waitForTimeout(50);
    }
  }
  return [];
}

/** Folds a step's entries into one record. */
export function toRecord(step: UiObservationsRecord["step"], entries: readonly UiEntry[]): UiObservationsRecord {
  const present = new Map<string, Map<string, UiElement & { count: number }>>();
  for (const entry of entries) {
    const onRoute = present.get(entry.url) ?? new Map<string, UiElement & { count: number }>();
    present.set(entry.url, onRoute);
    const counts = new Map<string, number>();
    for (const element of entry.elements) {
      const key = `${element.role}\u0000${element.name}\u0000${element.region ?? ""}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counts) {
      const [role, name, region] = key.split("\u0000") as [string, string, string];
      const seen = onRoute.get(key);
      onRoute.set(key, { role, name, ...(region ? { region } : {}), count: Math.max(count, seen?.count ?? 0) });
    }
  }
  return {
    version: 1,
    step,
    views: entries.flatMap((e) => (e.t === "view" ? [{ url: e.url, title: e.title, how: e.how }] : [])),
    actions: entries.flatMap((e) =>
      e.t === "act" ? [{ action: e.action, role: e.role, name: e.name, ...(e.region ? { region: e.region } : {}), url: e.url }] : []
    ),
    present: [...present].map(([url, elements]) => ({ url, elements: [...elements.values()] })),
  };
}

/** Drains the page and attaches the step's record. Called from an AfterStep hook, so the attachment is the scenario's. */
export async function recordStep(page: Page, step: UiObservationsRecord["step"]): Promise<void> {
  const entries = await drain(page);
  if (entries.length === 0) return;
  const record = toRecord(step, entries);
  await attachApi.read()?.attach(JSON.stringify(record), UI_OBSERVATIONS_MEDIA_TYPE, { name: "ui observations" });
}
