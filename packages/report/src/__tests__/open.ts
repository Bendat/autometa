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
 * The window's timers and animation frames, run only when the test says so. Preact runs effects from one or the
 * other, so a test that waits a length of time instead is a race on a slow machine (a coverage run).
 */
export function manualScheduler() {
  const tasks = new Map<number, { due: number; run: () => void }>();
  let now = 0;
  let last = 0;
  const add = (run: () => void, delay = 0): number => {
    last += 1;
    tasks.set(last, { due: now + delay, run });
    return last;
  };
  const cancel = (id: number): void => {
    tasks.delete(id);
  };
  return {
    globals: {
      setTimeout: (run: () => void, delay?: number) => add(run, delay),
      clearTimeout: cancel,
      requestAnimationFrame: (run: (time: number) => void) =>
        add(() => run(now), 16),
      cancelAnimationFrame: cancel,
    },
    /** Runs everything the page has scheduled, soonest first, until it has nothing left to do. */
    async flush(): Promise<void> {
      for (let turn = 0; turn < 1000; turn += 1) {
        // The page's promise callbacks (a re-render) go first: they may schedule more.
        await new Promise((resolve) => setImmediate(resolve));
        const next = [...tasks].sort(
          ([a, one], [b, two]) => one.due - two.due || a - b
        )[0];
        if (!next) {
          return;
        }
        const [id, task] = next;
        tasks.delete(id);
        now = task.due;
        task.run();
      }
      throw new Error("The report never stopped scheduling work");
    },
  };
}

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
  extra: Partial<BuildReportOptions> = {},
  scheduler?: ReturnType<typeof manualScheduler>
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
  Object.assign(stubbed, scheduler?.globals);
  // A page runs its script with the window as its global object.
  runInNewContext(script, window);
  await (scheduler
    ? scheduler.flush()
    : new Promise((resolve) => setTimeout(resolve, 150)));
  return document;
}
