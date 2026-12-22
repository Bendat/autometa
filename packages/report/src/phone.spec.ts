// The Features tab on a phone: a list, then a detail. A DOM without layout cannot show which pane is on
// screen, so these tests hold the state the stylesheet reads, and the address.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fixtureRun, scenarioNamed } from "./__tests__/helpers.js";
import { openReport, type ReportDocument } from "./__tests__/open.js";

const RUN = "all-features";
const SCENARIO = scenarioNamed(
  fixtureRun(`${RUN}.ndjson`),
  "Order a drink that is out of stock"
);

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "report-phone-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 80));

interface FakeWindow {
  location: { hash: string; replace(url: string): void };
  history?: {
    state: unknown;
    replaceState(state: unknown): void;
    back(): void;
  };
  matchMedia(query: string): { matches: boolean };
  dispatchEvent(event: Event): boolean;
  Event: typeof Event;
}

/** A report open at `hash`, in a window of phone width unless `narrow` is false. */
async function open(hash: string, narrow = true) {
  const document = await openReport(dir, RUN, hash);
  const window = document.defaultView as unknown as FakeWindow;
  window.matchMedia = () => ({ matches: narrow });
  const changed = async (): Promise<void> => {
    window.dispatchEvent(new window.Event("hashchange"));
    await tick();
  };
  const back = vi.fn();
  const replace = vi.fn((url: string) => {
    window.location.hash = url;
  });
  window.location.replace = replace;
  window.history = {
    state: null,
    replaceState(state: unknown) {
      this.state = state;
    },
    back,
  };
  return { document, window, changed, back, replace };
}

const split = (document: ReportDocument): string =>
  document.querySelector(".split")?.getAttribute("class") ?? "";
const backButton = (document: ReportDocument): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("button")].find(
    (button) => button.textContent?.trim() === "Back to features"
  );
const row = (document: ReportDocument, name: string): HTMLElement => {
  const found = [
    ...document.querySelectorAll<HTMLElement>("[role=treeitem]"),
  ].find((item) => item.querySelector(".nm")?.textContent === name);
  if (!found) {
    throw new Error(`No tree row named "${name}"`);
  }
  return found;
};

/** Lifts the default filter, under which every folder draws open. */
async function showAll(document: ReportDocument): Promise<void> {
  document.querySelector<HTMLElement>(".deffilter button")?.click();
  await tick();
}

describe("the Features tab, list then detail", () => {
  it("shows the list alone until something is selected", async () => {
    const { document } = await open("#/features");
    expect(split(document)).not.toContain("has-detail");
    expect(backButton(document)).toBeUndefined();
  });

  it("opens the detail of a tapped scenario, and goes back the way it came", async () => {
    const { document, window, changed, back, replace } = await open(
      "#/features"
    );
    row(document, SCENARIO.name).click();
    expect(window.location.hash).toBe(`#/s/${SCENARIO.key}`);
    await changed();
    expect(split(document)).toContain("has-detail");
    backButton(document)?.click();
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it("opens a deep link on the detail, and Back leads to the list", async () => {
    const { document, changed, back, replace } = await open(
      `#/s/${SCENARIO.key}`
    );
    expect(split(document)).toContain("has-detail");
    backButton(document)?.click();
    expect(back).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("#/features");
    await changed();
    expect(split(document)).not.toContain("has-detail");
    expect(backButton(document)).toBeUndefined();
  });

  it("opens each detail at its top", async () => {
    const { document, window, changed } = await open(`#/s/${SCENARIO.key}`);
    const detail = document.querySelector(".detail") as HTMLElement;
    detail.scrollTop = 300;
    window.location.hash = "#/f/f:features/orders.feature";
    await changed();
    expect(detail.scrollTop).toBe(0);
  });

  it("opens and closes a folder from its chevron without leaving the list", async () => {
    const { document, window } = await open("#/features");
    await showAll(document);
    const folder = document.querySelector<HTMLElement>(
      "[role=treeitem][aria-expanded=true]"
    ) as HTMLElement;
    const id = folder.id;
    folder
      .querySelector(".chev")
      ?.dispatchEvent(new window.Event("click", { bubbles: true }));
    await tick();
    expect(window.location.hash).toBe("#/features");
    expect(document.getElementById(id)?.getAttribute("aria-expanded")).toBe(
      "false"
    );
  });

  it("leaves an open folder open when its row is tapped for its page", async () => {
    const { document, window, changed } = await open("#/features");
    await showAll(document);
    const folder = document.querySelector<HTMLElement>(
      "[role=treeitem][aria-expanded=true]"
    ) as HTMLElement;
    const id = folder.id;
    folder.click();
    expect(window.location.hash).toBe(`#/f/${id.slice(4)}`);
    await changed();
    expect(document.getElementById(id)?.getAttribute("aria-expanded")).toBe(
      "true"
    );
  });

  it("keeps the desktop's row: one click opens the page and toggles the folder", async () => {
    const { document, window } = await open("#/features", false);
    await showAll(document);
    const folder = document.querySelector<HTMLElement>(
      "[role=treeitem][aria-expanded=true]"
    ) as HTMLElement;
    const id = folder.id;
    folder.click();
    await tick();
    expect(window.location.hash).toBe(`#/f/${id.slice(4)}`);
    expect(document.getElementById(id)?.getAttribute("aria-expanded")).toBe(
      "false"
    );
  });

  it("returns to the list when the detail filters it by a tag", async () => {
    const { document, replace } = await open("#/f/f:features/orders.feature");
    const tag = document.querySelector<HTMLElement>(".detail button.tagc");
    expect(tag).not.toBeNull();
    tag?.click();
    expect(replace).toHaveBeenCalledWith("#/features");
  });

  it("moves a highlight with the arrow keys, and opens with Enter", async () => {
    const { document, window } = await open("#/features");
    const tree = document.querySelector("[role=tree]") as HTMLElement;
    const press = async (key: string): Promise<void> => {
      const event = new window.Event("keydown", { bubbles: true });
      tree.dispatchEvent(Object.assign(event, { key }));
      await tick();
    };
    await press("End");
    expect(window.location.hash).toBe("#/features");
    const marked = document.querySelector(
      "[role=treeitem][aria-selected=true]"
    );
    expect(marked).not.toBeNull();
    await press("Enter");
    expect(window.location.hash).toBe(`#/s/${marked?.id.slice(4)}`);
  });
});

describe("focus follows the drill-down", () => {
  type Proto = { focus?: (this: HTMLElement) => void };

  /** A DOM without layout has no focus of its own: record what the report asks to focus. */
  async function watchFocus(window: unknown) {
    const proto = (window as { HTMLElement: { prototype: Proto } }).HTMLElement
      .prototype;
    const own = Object.getOwnPropertyDescriptor(proto, "focus");
    const focused: HTMLElement[] = [];
    proto.focus = function (this: HTMLElement) {
      focused.push(this);
    };
    restore = () => {
      if (own) {
        Object.defineProperty(proto, "focus", own);
      } else {
        delete proto.focus;
      }
    };
    return focused;
  }
  let restore = (): void => undefined;
  afterEach(() => restore());

  it("moves to Back when a detail opens", async () => {
    const { document, window, changed } = await open("#/features");
    const focused = await watchFocus(window);
    row(document, SCENARIO.name).click();
    await changed();
    expect(focused.at(-1)).toBe(backButton(document));
  });

  it("returns to the row that was opened", async () => {
    const { document, window, changed } = await open("#/features");
    row(document, SCENARIO.name).click();
    await changed();
    const focused = await watchFocus(window);
    backButton(document)?.click();
    window.location.hash = "#/features";
    await changed();
    expect(focused.at(-1)).toBe(row(document, SCENARIO.name));
  });

  it("leaves focus where it is on a wide window", async () => {
    const { document, window, changed } = await open("#/features", false);
    const focused = await watchFocus(window);
    row(document, SCENARIO.name).click();
    await changed();
    window.location.hash = "#/features";
    await changed();
    expect(focused).toEqual([]);
  });
});

describe("the tabs of the header", () => {
  it("scrolls the tab of the page shown into view", async () => {
    const { document, window, changed } = await open("#/");
    const shown: string[] = [];
    for (const link of document.querySelectorAll<HTMLElement>("nav.tabs a")) {
      link.scrollIntoView = () => {
        shown.push(link.textContent ?? "");
      };
    }
    window.location.hash = "#/features";
    await changed();
    expect(shown).toEqual(["Features"]);
  });
});
