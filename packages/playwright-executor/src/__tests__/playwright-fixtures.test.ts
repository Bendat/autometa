import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { currentHostFixtures } from "@autometa/executor/internal";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * D-192: Playwright sets up a test's fixtures from the names its function destructures, before the body runs. So each
 * scenario's test function names what its nodes declared, plus `request` and `browserName`, and nothing else: a
 * scenario that did not ask for `page` or `context` launches no browser.
 */

type Body = (fixtures: Record<string, unknown>) => Promise<void>;

const host = vi.hoisted(() => ({
  tests: [] as Array<{ kind: string; title: string; body: unknown }>,
  runtimes: [] as unknown[],
}));

vi.mock("@playwright/test", () => {
  const declare = (kind: string) => (title: string, body: unknown) => void host.tests.push({ kind, title, body });
  const test = Object.assign(declare("test"), {
    describe: Object.assign(() => undefined, { skip: () => undefined, only: () => undefined }),
    skip: declare("skip"),
    only: declare("only"),
    setTimeout: () => undefined,
    info: () => ({ attach: async () => undefined }),
    step: async (_title: string, body: () => unknown) => body(),
    extend: () => test,
  });
  return { test, expect: () => undefined };
});

vi.mock("@autometa/executor", async (original) => ({
  ...(await original<typeof import("@autometa/executor")>()),
  registerFeaturePlan: (options: { runtime: unknown }) => void host.runtimes.push(options.runtime),
}));

import { execute, playwrightRuntime } from "../index";

/** The names Playwright itself reads off a test function: its own parser, not a copy of it. */
const namesPlaywrightReads = (body: unknown): string[] => {
  const fromTest = createRequire(createRequire(import.meta.url).resolve("@playwright/test/package.json"));
  const root = dirname(fromTest.resolve("playwright/package.json"));
  const { fixtureParameterNames } = fromTest(join(root, "lib", "common", "fixtures.js")) as {
    fixtureParameterNames: (fn: unknown, location: object, onError: (error: { message: string }) => void) => string[];
  };
  return fixtureParameterNames(body, { file: "x.ts", line: 1, column: 1 }, (error) => {
    throw new Error(error.message);
  });
};

/** Declares one test through the runtime `execute` builds for a feature, and hands back what Playwright was given. */
const declared = (playwrightFixtures: readonly ("page" | "context")[] | undefined, kind: "test" | "only", handler: () => void | Promise<void>): Body => {
  execute({ plan: {} as never, adapter: {} as never, config: {} as never, ...(playwrightFixtures ? { playwrightFixtures } : {}) });
  const runtime = host.runtimes.at(-1) as typeof playwrightRuntime;
  (kind === "only" ? runtime.test.only : runtime.test)("a scenario", handler);
  return host.tests.at(-1)?.body as Body;
};

beforeEach(() => {
  host.tests.length = 0;
  host.runtimes.length = 0;
});

describe("the test function of a scenario", () => {
  it.each([
    [undefined, ["request", "browserName"]],
    [[], ["request", "browserName"]],
    // A page is made in a context, which Playwright sets up anyway: asking for `page` gives both.
    [["page"], ["page", "context", "request", "browserName"]],
    [["context"], ["context", "request", "browserName"]],
    [["page", "context"], ["page", "context", "request", "browserName"]],
  ] as const)("with %j declared asks Playwright for %j", (declaration, names) => {
    for (const kind of ["test", "only"] as const) {
      expect(namesPlaywrightReads(declared(declaration, kind, () => undefined))).toEqual(names);
    }
  });

  it("is what the default runtime declares too, with nothing but request and browserName", () => {
    playwrightRuntime.test("a scenario", () => undefined);
    expect(namesPlaywrightReads(host.tests.at(-1)?.body)).toEqual(["request", "browserName"]);
  });

  it("hands the test's own objects to what the scenario runs, for as long as it runs", async () => {
    const fixtures = { page: {}, context: {}, request: {}, browserName: "chromium", trace: "not handed on" };
    let seen: Readonly<Record<string, unknown>> | undefined;
    const body = declared(["page", "context"], "test", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      seen = currentHostFixtures();
    });

    await body(fixtures);

    expect(Object.keys(seen ?? {})).toEqual(["page", "context", "request", "browserName"]);
    expect(seen?.["page"]).toBe(fixtures.page);
    expect(seen?.["context"]).toBe(fixtures.context);
    expect(seen?.["request"]).toBe(fixtures.request);
    expect(currentHostFixtures()).toBeUndefined();
  });

  it("hands on the context of the page, where only the page was declared", async () => {
    const fixtures = { page: {}, context: {}, request: {}, browserName: "chromium" };
    let seen: Readonly<Record<string, unknown>> | undefined;
    const body = declared(["page"], "test", () => void (seen = currentHostFixtures()));

    await body(fixtures);

    expect(seen?.["context"]).toBe(fixtures.context);
  });

  it("leaves a name it did not ask for absent, not undefined", async () => {
    let seen: Readonly<Record<string, unknown>> | undefined;
    const body = declared([], "test", () => void (seen = currentHostFixtures()));

    await body({ request: {}, browserName: "chromium" });

    expect("page" in (seen ?? {})).toBe(false);
    expect("context" in (seen ?? {})).toBe(false);
  });
});
