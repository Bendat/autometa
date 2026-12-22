import { runWithHostFixtures } from "@autometa/executor/internal";
import { beforeEach, describe, expect, it } from "vitest";

import { defineSuite, fixture, getRegistry, named, provide, readNode, resetRegistry } from "../index";
import { createTreeEnvironment } from "../executor";
import type { NodeMeta } from "../registry";
import { chainOf, runFeature } from "./run-feature";

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Playwright's `page`, `context`, `request` and `browserName` on the world (D-191, D-192). The host hands a scenario's
 * fixtures over around the test's body; a node says with `playwright: [...]` which of `page` and `context` it needs.
 */

const NAMES = ["page", "context", "request", "browserName"] as const;

const FEATURE = `Feature: Screen

  Scenario: One
    Given a screen step
`;

const handed = () => ({ page: { kind: "page" }, context: { kind: "context" }, request: { kind: "request" }, browserName: "chromium" });

/** Runs a feature the way the Playwright host does: with the fixtures of one test around everything the scenario runs. */
const onPlaywright = (fixtures: object, root: unknown, node?: unknown): Promise<string[]> =>
  runWithHostFixtures(fixtures as Record<string, unknown>, () => runFeature(root, FEATURE, node ?? root));

const declaredFor = (node: unknown): unknown => {
  const meta = readNode(node) as NodeMeta;
  const built = createTreeEnvironment({
    feature: { name: "Feature", tags: [], uri: "features/test.feature" },
    node: meta.path,
    chain: chainOf(meta),
    steps: [],
    hooks: [],
  }) as any;
  return built.environment.playwrightFixtures;
};

beforeEach(() => resetRegistry());

describe("a node declares which of page and context its scenarios need", () => {
  it("hands the host the union of the chain, in one order", () => {
    const root = defineSuite({ playwright: ["context"] } as never);
    const web = (root as any).group("web", { playwright: ["page", "context"] });
    const api = (root as any).group("api");

    expect(declaredFor(web)).toEqual(["page", "context"]);
    expect(declaredFor(api)).toEqual(["context"]);
  });

  it("is empty when nothing declares any", () => {
    expect(declaredFor(defineSuite({}))).toEqual([]);
  });

  it.each([["request"], ["browserName"], ["browser"]])("refuses %s in the list", (name) => {
    expect(() => defineSuite({ playwright: [name] } as never)).toThrow(/AM2502.*"page" and "context".*request and browserName are always there/su);
  });

  it("refuses a value that is not a list", () => {
    expect(() => defineSuite({ playwright: "page" } as never)).toThrow(/AM2502.*playwright/su);
  });
});

describe("on Playwright", () => {
  it("gives a step the test's own objects, destructured and on `this`, in steps and scenario hooks", async () => {
    const seen: unknown[] = [];
    const fixtures = handed();
    const root = defineSuite({ playwright: ["page", "context"] } as never) as any;
    root.Before(({ page }: any) => void seen.push(page));
    root.Given("a screen step", function (this: any, world: any) {
      seen.push(world.page, this.page, world.context, this.request, world.browserName);
    });
    root.After(function (this: any) {
      seen.push(this.page);
    });

    expect(await onPlaywright(fixtures, root)).toEqual([]);
    expect(seen).toHaveLength(7);
    expect(seen[0]).toBe(fixtures.page);
    expect(seen[1]).toBe(fixtures.page);
    expect(seen[2]).toBe(fixtures.page);
    expect(seen[3]).toBe(fixtures.context);
    expect(seen[4]).toBe(fixtures.request);
    expect(seen[5]).toBe("chromium");
    expect(seen[6]).toBe(fixtures.page);
  });

  it("gives them to a scenario-scoped fixture, and to a dep of a provided class", async () => {
    class Board {
      constructor(readonly page: unknown) {}
    }
    const fixtures = handed();
    const seen: unknown[] = [];
    const root = defineSuite({ playwright: ["page"] } as never) as any;
    const screen = root.group("screen", {
      fixtures: ({ layers }: any) =>
        layers(
          { title: fixture((world: any) => world.page) },
          { board: provide(Board, { deps: [(named as any)(root, "page")] }) }
        ),
    });
    screen.Given("a screen step", ({ app }: any) => void seen.push(app.title, app.board.page));

    expect(await onPlaywright(fixtures, root, screen)).toEqual([]);
    expect(seen).toEqual([fixtures.page, fixtures.page]);
    expect(seen[1]).toBe(fixtures.page);
  });

  it("has request and browserName in a node that declares nothing", async () => {
    const fixtures = { request: {}, browserName: "firefox" };
    const seen: unknown[] = [];
    const root = defineSuite({});
    root.Given("a screen step", (world: any) => void seen.push(world.request, world.browserName));

    expect(await onPlaywright(fixtures, root)).toEqual([]);
    expect(seen).toEqual([fixtures.request, "firefox"]);
  });

  it.each(["page", "context"])("refuses a read of %s the scenario's node does not declare, naming the node and the line", async (name) => {
    const root = defineSuite({}) as any;
    // The step is the root's; the scenario is the group's, and it is the scenario's node that has to declare.
    root.Given("a screen step", (world: any) => void world[name]);
    const web = root.group("web");

    const [failure] = await onPlaywright({ request: {}, browserName: "chromium" }, root, web);

    expect(failure).toContain(`AM2538: world.${name} was read in a scenario of "web", which does not declare it.`);
    expect(failure).toContain(`add playwright: ["${name}"] to the definition of "web" (or of a node above it)`);
  });

  it("asks for page alone where the node declared context, since a page brings its context", async () => {
    const root = defineSuite({}) as any;
    const web = root.group("web", { playwright: ["context"] });
    web.Given("a screen step", (world: any) => void world.page);

    const [failure] = await onPlaywright({ context: {}, request: {}, browserName: "chromium" }, root, web);

    expect(failure).toContain('add playwright: ["page"] to the definition of "web"');
  });

  it("does not throw when the world is spread or listed", async () => {
    const root = defineSuite({});
    root.Given("a screen step", (world: any) => {
      expect(Object.keys({ ...world })).not.toContain("page");
      expect(() => JSON.stringify(Object.keys(world))).not.toThrow();
    });

    expect(await onPlaywright({ request: {}, browserName: "chromium" }, root)).toEqual([]);
  });
});

describe("on another host", () => {
  it.each(NAMES)("refuses any read of %s, declared or not", async (name) => {
    const root = defineSuite({ playwright: ["page", "context"] } as never) as any;
    root.Given("a screen step", (world: any) => void world[name]);

    const [failure] = await runFeature(root, FEATURE);

    expect(failure).toContain(`AM2539: world.${name} is one of Playwright's fixtures`);
    expect(failure).toContain("exist on Playwright only");
  });

  it("ignores the declaration for a scenario that reads none of them", async () => {
    let ran = false;
    const root = defineSuite({ playwright: ["page"] } as never) as any;
    root.Given("a screen step", () => void (ran = true));

    expect(await runFeature(root, FEATURE)).toEqual([]);
    expect(ran).toBe(true);
  });
});

describe("the four names are reserved on every host", () => {
  it.each(NAMES)("refuses a fixture called %s, and says why", (name) => {
    expect(() => defineSuite({ fixtures: () => ({ [name]: () => 1 }) } as never)).toThrow(
      new RegExp(`AM2511: fixtures on "root": "${name}" is a built-in name of the world: page, context, request and browserName are Playwright's fixtures`, "u")
    );
  });

  it.each(NAMES)("refuses a package fixture called %s", (name) => {
    expect(() =>
      defineSuite({ fixtures: ({ packageFixture }: any) => ({ [name]: packageFixture(() => 1) }) } as never)
    ).toThrow(/AM2511/u);
    expect(getRegistry().registrations).toEqual([]);
  });
});
