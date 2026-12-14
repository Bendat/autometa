import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import type { Envelope } from "@cucumber/messages";
import { parseHTML } from "linkedom";
import { expect } from "vitest";

import { buildReport } from "../build.js";
import type { BuildReportOptions } from "../build.js";
import { fixturePath } from "./helpers.js";

const noop = (): undefined => undefined;

/** The document of the page the app drew on. */
export type ReportDocument = ReturnType<typeof parseHTML>["document"];

/**
 * Builds a report from a fixture run (or envelopes), and runs its app in a DOM, the way a browser opens the
 * file, at `hash`. The result is the page's document after the app has drawn. Panels registered by a report
 * built with `panels` are loaded like any other.
 */
export async function openReport(
  dir: string,
  name: string,
  hash = "",
  envelopes?: readonly Envelope[],
  extra: Partial<BuildReportOptions> = {}
): Promise<ReportDocument> {
  const out = join(
    dir,
    `${name}-${Math.random().toString(36).slice(2)}.html`
  );
  await buildReport({
    messages: envelopes ?? fixturePath(`${name}.ndjson`),
    out,
    ...extra,
  });
  // The app is one inline module script in the head, which a browser runs once the page is parsed.
  // the test runs it by hand, as a classic script, in a context whose global is the page's window.
  const built = await readFile(out, "utf8");
  const script =
    /<script type="module" crossorigin>(.*?)<\/script>/s.exec(built)?.[1] ??
    "";
  expect(script).not.toBe("");
  const html = built.replace(
    /<script type="module" crossorigin>.*?<\/script>/s,
    ""
  );
  const { window, document } = parseHTML(html);
  const stubbed = window as unknown as Record<string, unknown>;
  stubbed.location = { hash, href: `file:///report.html${hash}` };
  stubbed.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    addEventListener: noop,
    removeEventListener: noop,
    addListener: noop,
    removeListener: noop,
    onchange: null,
    dispatchEvent: () => false,
  });
  stubbed.ResizeObserver = class {
    observe = noop;
    unobserve = noop;
    disconnect = noop;
  };
  stubbed.requestAnimationFrame = (callback: () => void) =>
    setTimeout(callback, 0);
  stubbed.cancelAnimationFrame = clearTimeout;
  stubbed.localStorage = {
    getItem: () => null,
    setItem: noop,
    removeItem: noop,
  };
  // Code made with `new Function` (a panel module) looks `document` up as an own property of the window.
  stubbed.document = document;
  stubbed.setTimeout = setTimeout;
  stubbed.clearTimeout = clearTimeout;
  // A page runs its script with the window as its global object.
  runInNewContext(script, window);
  await new Promise((resolve) => setTimeout(resolve, 150));
  return document;
}
