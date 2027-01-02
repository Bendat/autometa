import type { Browser, BrowserContext, BrowserContextOptions, Page } from "@playwright/test";

import type { FixtureDef } from "@autometa/suite-tree";

import { fakePage } from "./fake-page";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** A stand-in for a Playwright browser context: it keeps the options it was made with, its pages and whether it closed. */
export interface FakeContext {
  readonly options: BrowserContextOptions;
  readonly context: BrowserContext;
  closed: boolean;
  /** Opens a page at an address, as a popup would. */
  open(url: string): Page;
}

/** A stand-in for Playwright's `Browser`: it records every context made in it. */
export function fakeBrowser(state: (options: BrowserContextOptions) => unknown = () => ({ cookies: [], origins: [] })) {
  const contexts: FakeContext[] = [];
  const browser = {
    browserType: () => ({ name: () => "chromium" }),
    newContext: async (options: BrowserContextOptions = {}) => made(options).context,
  } as unknown as Browser;
  const made = (options: BrowserContextOptions): FakeContext => {
    const listeners: ((page: Page) => void)[] = [];
    const pages: Page[] = [];
    const open = (url: string): Page => {
      const page = fakePage().page as unknown as Record<string, unknown>;
      page["url"] = () => url;
      page["video"] = () => null;
      pages.push(page as unknown as Page);
      for (const listener of listeners) listener(page as unknown as Page);
      return page as unknown as Page;
    };
    const fake: FakeContext = {
      options,
      closed: false,
      open,
      context: {
        browser: () => browser,
        pages: () => (fake.closed ? [] : [...pages]),
        on: (event: string, listener: (page: Page) => void) => {
          if (event === "page") listeners.push(listener);
        },
        newPage: async () => open("about:blank"),
        close: async () => {
          fake.closed = true;
        },
        storageState: async () => state(options),
      } as unknown as BrowserContext,
    };
    contexts.push(fake);
    return fake;
  };
  return { browser, contexts, made };
}

/** What the participants fixture's world holds, with what it attached and the cleanups it registered. */
export function fakeWorld(browser: ReturnType<typeof fakeBrowser>) {
  const own = browser.made({});
  const page = own.open("http://localhost/");
  const records: Record<string, any>[] = [];
  const cleanups: { label: string; fn: () => unknown }[] = [];
  const world = {
    context: own.context,
    page,
    cleanup: { add: (label: string, fn: () => unknown) => void cleanups.push({ label, fn }) },
    attach: (_name: string, data: string, options: { mediaType?: string } = {}) => {
      if (options.mediaType === "application/vnd.autometa.activity+json") records.push(JSON.parse(data));
    },
  };
  /** Ends the scenario: its cleanups, last in first out. */
  const end = async (): Promise<void> => {
    for (const { fn } of cleanups.splice(0).reverse()) await fn();
  };
  return { world, own, page, records, cleanups, end };
}

/** Runs a fixture's factory with a world, as the suite tree does when a step first reads it. */
export const create = <T>(fixture: FixtureDef<T, any, any, any>, world: object): T =>
  (fixture as unknown as { factory: (world: object) => T }).factory(world);
