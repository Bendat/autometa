// Group and module pages, and panels, in the built report app: a report is built from a real run of
// `examples/modules-examples` (with its project listing), opened in a DOM, and read like a reader would.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { buildReport } from "./build.js";
import type { BuildReportOptions } from "./build.js";
import { AM3411 } from "./errors.js";
import {
  fixtureEnvelopes,
  fixturePath,
  fixtureRun,
} from "./__tests__/helpers.js";
import { openReport } from "./__tests__/open.js";
import { REDACTED } from "./model/redact.js";
import type { ProjectInput } from "./model/project.js";

const RUN = "modules-run";
const FAILING = "modules-failing-run";
const PROJECT = fixturePath("modules-project.json");
const COVERAGE = "api-coverage.coverage.json";
/** The example panel of `examples/modules-examples`: the docs show it, and this test builds it. */
const EXAMPLE_PANEL = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../examples/modules-examples/report/owners.panel.ts"
);

let dir: string;
beforeAll(async () => {
  // Panels that throw on purpose are logged to the console, as a reader's console would show them.
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  dir = await mkdtemp(join(tmpdir(), "autometa-report-nodes-"));
  await mkdir(join(dir, "panels"), { recursive: true });
});
afterAll(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

const open = (
  name: string,
  hash = "",
  extra: Partial<BuildReportOptions> = {}
): Promise<Document> => openReport(dir, name, hash, undefined, extra);
const tick = (): Promise<void> =>
  new Promise((resolveTick) => setTimeout(resolveTick, 80));
const text = (document: Document): string =>
  document.getElementById("app")?.textContent ?? "";
const tabs = (document: Document, selector = "[role=tab]"): string[] =>
  [...document.querySelectorAll(selector)].map(
    (tab) => tab.textContent?.trim() ?? ""
  );
const headerTabs = (document: Document): string[] =>
  [...document.querySelectorAll("nav.tabs a")].map(
    (link) => link.textContent?.trim() ?? ""
  );

const panel = async (name: string, source: string): Promise<string> => {
  const file = join(dir, "panels", name);
  await writeFile(file, source, "utf8");
  return file;
};

/** The key of the scenario with this name in the run of that fixture. */
const keyOf = (fixture: string, name: string): string => {
  const found = fixtureRun(`${fixture}.ndjson`).scenarios.find(
    (scenario) => scenario.name === name
  );
  expect(found, `scenario "${name}"`).toBeDefined();
  return found?.key ?? "";
};

const MENU = "Discover brew-buddy/menu steps and features";
const MENU_NODE = "#/f/n:brew-buddy/menu";

describe("group and module pages", () => {
  it("come from the project listing, with the tree gaining group and module levels", async () => {
    const document = await open(FAILING, "#/features", { project: PROJECT });
    expect(document.querySelector(".treemode")).not.toBeNull();
    const rows = [...document.querySelectorAll("[role=treeitem]")].map(
      (row) => row.textContent ?? ""
    );
    expect(rows.some((row) => row.includes("Group") && row.includes("backoffice"))).toBe(true);
    expect(rows.some((row) => row.includes("Group") && row.includes("brew-buddy"))).toBe(true);
  });

  it("leave the tree as it was when the report has no project", async () => {
    const document = await open(FAILING, "#/features");
    expect(document.querySelector(".treemode")).toBeNull();
    expect(text(document)).not.toContain("Groups and modules");
    const rows = [...document.querySelectorAll("[role=treeitem]")].map(
      (row) => row.textContent ?? ""
    );
    expect(rows.some((row) => row.includes("Group"))).toBe(false);
    expect(rows.some((row) => row.includes("Brew Buddy - Menu module discovery"))).toBe(true);
  });

  it("show a module: breadcrumb, status, feature count, what is not passing, and its features", async () => {
    const document = await open(FAILING, MENU_NODE, { project: PROJECT });
    const page = document.querySelector("article.scn");
    expect(page?.querySelector("h2")?.textContent).toBe("menu");
    // The breadcrumb names the kind and links to the group above.
    const crumbs = page?.querySelector(".crumbs");
    expect(crumbs?.textContent).toContain("Module in");
    expect(crumbs?.querySelector("a")?.getAttribute("href")).toBe("#/f/n:brew-buddy");
    expect(page?.querySelector(".meta")?.textContent).toContain("1 of 2 scenarios not passing");
    expect(page?.querySelector(".meta")?.textContent).toContain("1 feature");
    expect(page?.querySelector(".meta")?.textContent).toContain("Filter the tree to this module");
    // What is not passing links to the scenario by its identity key.
    const failing = keyOf(FAILING, "Each scenario gets its own world and app");
    const links = [...(page?.querySelectorAll("ul.causes a") ?? [])];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([`#/s/${failing}`]);
    expect(page?.textContent).toContain("Brew Buddy - Menu module discovery");
  });

  it("show a group: the modules under it, each with what is not passing in it, and the nested ones within their module", async () => {
    const document = await open(FAILING, "#/f/n:backoffice", { project: PROJECT });
    const page = document.querySelector("article.scn");
    expect(page?.querySelector(".crumbs")?.textContent).toContain("Group");
    const modules = [...(page?.querySelectorAll(".nodelist li") ?? [])].map(
      (row) => row.textContent ?? ""
    );
    expect(modules[0]).toContain("orders");
    expect(modules[0]).toContain("1 not passing");
    expect(modules.find((row) => row.startsWith("reports"))).toContain("all passed");
    const nested = await open(FAILING, "#/f/n:backoffice/orders", { project: PROJECT });
    expect(nested.querySelector(".crumbs a")?.getAttribute("href")).toBe("#/f/n:backoffice");
    expect(text(nested)).toContain("cancellations");
  });

  it("say so in one line when nothing under them fails, and list nothing that is not passing", async () => {
    const document = await open(RUN, "#/f/n:backoffice", { project: PROJECT });
    const page = document.querySelector("article.scn");
    expect(page?.querySelector(".meta")?.textContent).toContain("All 3 scenarios passed");
    expect(page?.querySelector("ul.causes")).toBeNull();
  });

  it("filter the tree to the node when asked", async () => {
    const document = await open(FAILING, MENU_NODE, { project: PROJECT });
    const filter = document.querySelector<HTMLButtonElement>(".meta .linkish");
    expect(filter?.textContent).toBe("Filter the tree to this module");
    const rowsOf = (): string[] =>
      [...document.querySelectorAll("[role=treeitem]")].map((row) => row.textContent ?? "");
    expect(rowsOf().some((row) => row.includes("backoffice"))).toBe(true);
    filter?.click();
    await tick();
    const rows = rowsOf();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.includes("menu"))).toBe(true);
    expect(rows.some((row) => row.includes("backoffice"))).toBe(false);
  });

  it("show the owner a project file declares, and mark one inherited from a group", async () => {
    const project: ProjectInput = {
      nodes: [
        { id: "root", kind: "root", name: "root" },
        { id: "brew-buddy", kind: "group", name: "brew-buddy", parent: "root", owner: "brew-team" },
        { id: "brew-buddy/menu", kind: "module", name: "menu", parent: "brew-buddy" },
        { id: "brew-buddy/orders", kind: "module", name: "orders", parent: "brew-buddy", owner: "orders-guild" },
      ],
      features: [
        { uri: "src/groups/brew-buddy/menu/.features/discovery.feature", node: "brew-buddy/menu" },
        { uri: "src/groups/brew-buddy/orders/.features/discovery.feature", node: "brew-buddy/orders" },
      ],
    };
    const group = await open(RUN, "#/f/n:brew-buddy", { project });
    expect(group.querySelector(".meta")?.textContent).toContain("Owner brew-team");
    expect(group.querySelector(".meta")?.textContent).not.toContain("inherited");
    const inherited = await open(RUN, MENU_NODE, { project });
    expect(inherited.querySelector(".meta")?.textContent).toContain("Owner brew-team (inherited)");
    const own = await open(RUN, "#/f/n:brew-buddy/orders", { project });
    expect(own.querySelector(".meta")?.textContent).toContain("Owner orders-guild");
    expect(own.querySelector(".meta")?.textContent).not.toContain("inherited");
  });

  it("show no owner line when no project file declares one", async () => {
    const document = await open(RUN, MENU_NODE, { project: PROJECT });
    expect(document.querySelector(".meta")?.textContent).not.toContain("Owner");
  });

  it("have a Coverage tab only when the report has coverage, with the findings that name the node's scenarios", async () => {
    const without = await open(FAILING, MENU_NODE, { project: PROJECT });
    expect(tabs(without)).toEqual([]);
    expect(without.querySelector("[role=tablist]")).toBeNull();

    const doc = JSON.parse(await readFile(fixturePath(COVERAGE), "utf8"));
    doc.findings[0].scenarios = [
      { name: MENU, uri: "src/groups/brew-buddy/menu/.features/discovery.feature" },
    ];
    const withTab = await open(FAILING, MENU_NODE, { project: PROJECT, coverage: [doc] });
    expect(tabs(withTab)).toEqual(["Summary", "Coverage1"]);
    withTab.getElementById("tab-p-coverage")?.click();
    await tick();
    const found = withTab.getElementById("tabpanel")?.textContent ?? "";
    expect(found).toContain("Coverage is measured for the whole run");
    expect(found).toContain("Seen, but not in the spec");
    expect(found).toContain(MENU);

    // A node whose scenarios no finding names says so, and does not show the findings of others.
    const quiet = await open(FAILING, "#/f/n:backoffice", { project: PROJECT, coverage: [doc] });
    expect(tabs(quiet)).toEqual(["Summary", "Coverage"]);
    quiet.getElementById("tab-p-coverage")?.click();
    await tick();
    const body = quiet.getElementById("tabpanel")?.textContent ?? "";
    expect(body).toContain("No call made by this group");
    expect(body).not.toContain("Seen, but not in the spec");
  });
});

describe("the Coverage tab, as a panel", () => {
  it("is a tab of the header at #/x/coverage, drawn by the same code as before", async () => {
    const document = await open("api-coverage-run", "#/x/coverage", {
      coverage: [fixturePath(COVERAGE)],
    });
    expect(headerTabs(document)).toEqual(["Overview", "Features", "Coverage"]);
    expect(document.querySelector("nav.tabs a[aria-current=page]")?.textContent).toBe("Coverage");
    expect(document.querySelector(".cv")).not.toBeNull();
    expect(text(document)).toContain("3 of 4 operations called");
  });

  it("keeps the address #/coverage working", async () => {
    const document = await open("api-coverage-run", "#/coverage", {
      coverage: [fixturePath(COVERAGE)],
    });
    expect(document.querySelector("nav.tabs a[aria-current=page]")?.textContent).toBe("Coverage");
    expect(document.querySelector(".cv")).not.toBeNull();
  });

  it("shows the overview for a panel address the report does not have", async () => {
    const document = await open("api-coverage-run", "#/x/nothing-here");
    expect(text(document)).toContain("All 7 scenarios passed");
    expect(headerTabs(document)).toEqual(["Overview", "Features"]);
  });
});

describe("panels from modules named at build time", () => {
  it("add a tab at each level, with a title, a badge, and a body that keeps its own state", async () => {
    const file = await panel(
      "levels.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          const { h, hooks } = api;
          const Counter = ({ label }) => {
            const [n, setN] = hooks.useState(0);
            return h("button", { id: "counter", onClick: () => setN(n + 1) }, label + " " + n);
          };
          api.registerPanel({ id: "hello", level: "run", title: "Hello", badge: (c) => c.scenarios.length,
            render: (c) => h("p", { id: "run-body" }, "run " + c.run.scenarios.length + " " + c.history.length) });
          api.registerPanel({ id: "hello", level: "node", title: "Hello node",
            render: (c) => h("p", { id: "node-body" }, c.node.kind + " " + c.node.id + " " + c.scenarios.length) });
          api.registerPanel({ id: "hello", level: "feature", title: "Hello feature",
            render: (c) => h("p", { id: "feature-body" }, c.feature.name + " " + c.scenarios.length) });
          api.registerPanel({ id: "hello", level: "scenario", title: "Hello scenario",
            render: (c) => h(Counter, { label: c.scenario.name })});
        },
      };`
    );
    const opts = { project: PROJECT, panels: [file] } as const;
    const run = await open(RUN, "#/x/hello", opts);
    expect(headerTabs(run)).toEqual(["Overview", "Features", "Hello6"]);
    expect(run.getElementById("run-body")?.textContent).toBe("run 6 0");

    const node = await open(RUN, MENU_NODE, opts);
    expect(tabs(node)).toEqual(["Summary", "Hello node"]);
    node.getElementById("tab-p-hello")?.click();
    await tick();
    expect(node.getElementById("node-body")?.textContent).toBe("module brew-buddy/menu 2");

    const feature = await open(RUN, "#/f/f:src/groups/brew-buddy/menu/.features/discovery.feature", opts);
    expect(tabs(feature)).toEqual(["Summary", "Hello feature"]);
    feature.getElementById("tab-p-hello")?.click();
    await tick();
    expect(feature.getElementById("feature-body")?.textContent).toBe("Brew Buddy - Menu module discovery 2");

    const scenario = await open(RUN, `#/s/${keyOf(RUN, MENU)}`, opts);
    expect(tabs(scenario)).toEqual(["Steps", "Timeline", "Details", "Hello scenario"]);
    scenario.getElementById("tab-p-hello")?.click();
    await tick();
    const counter = scenario.getElementById("counter");
    expect(counter?.textContent).toBe(`${MENU} 0`);
    counter?.click();
    await tick();
    expect(scenario.getElementById("counter")?.textContent).toBe(`${MENU} 1`);
  });

  it("show a tab only when its `when` says so, in the order given, then in the order registered", async () => {
    const file = await panel(
      "order.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          const { h } = api;
          const body = (t) => ({ id: t, level: "run", title: t, render: () => h("p", null, t) });
          api.registerPanel({ ...body("late"), order: 200 });
          api.registerPanel({ ...body("first-registered") });
          api.registerPanel({ ...body("early"), order: 5 });
          api.registerPanel({ ...body("hidden"), when: () => false });
          api.registerPanel({ ...body("second-registered") });
        },
      };`
    );
    const document = await open(RUN, "", { panels: [file] });
    expect(headerTabs(document)).toEqual([
      "Overview",
      "Features",
      "early",
      "first-registered",
      "second-registered",
      "late",
    ]);
  });

  it("show a quiet card in their own tab when they throw, and leave the rest of the report alone", async () => {
    const file = await panel(
      "boom.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          const { h } = api;
          api.registerPanel({ id: "boom", level: "run", title: "Boom", render: () => { throw new Error("run panel broke"); } });
          api.registerPanel({ id: "boom", level: "node", title: "Boom node", render: () => { throw new Error("node panel broke"); } });
          api.registerPanel({ id: "when", level: "node", title: "Bad when", when: () => { throw new Error("when broke"); }, render: () => "never" });
          api.registerPanel({ id: "badge", level: "node", title: "Bad badge", badge: () => { throw new Error("badge broke"); }, render: () => h("p", { id: "badge-body" }, "fine") });
          api.registerPanel({ id: "fine", level: "run", title: "Fine", render: () => h("p", { id: "fine-body" }, "still here") });
        },
      };`
    );
    const opts = { project: PROJECT, panels: [file] } as const;
    const run = await open(RUN, "#/x/boom", opts);
    const card = run.querySelector(".panel-error");
    expect(card?.textContent).toContain("The “Boom” panel (boom.mjs) could not be drawn");
    expect(card?.textContent).toContain("run panel broke");
    // The header, the other tabs and the overview are untouched.
    expect(headerTabs(run)).toEqual(["Overview", "Features", "Boom", "Fine"]);
    const fine = await open(RUN, "#/x/fine", opts);
    expect(fine.getElementById("fine-body")?.textContent).toBe("still here");
    const overview = await open(RUN, "", opts);
    expect(text(overview)).toContain("All 6 scenarios passed");

    // On a node page: the summary shows, and each broken tab holds its own card.
    const node = await open(RUN, MENU_NODE, opts);
    expect(tabs(node)).toEqual(["Summary", "Boom node", "Bad when", "Bad badge"]);
    expect(node.getElementById("tabpanel")?.textContent).toContain("Brew Buddy - Menu module discovery");
    node.getElementById("tab-p-boom")?.click();
    await tick();
    expect(node.querySelector(".panel-error")?.textContent).toContain("node panel broke");
    node.getElementById("tab-p-when")?.click();
    await tick();
    expect(node.querySelector(".panel-error")?.textContent).toContain("when broke");
    node.getElementById("tab-p-badge")?.click();
    await tick();
    expect(node.getElementById("badge-body")?.textContent).toBe("fine");
    // Back to the summary: the page is as it was.
    node.getElementById("tab-b-summary")?.click();
    await tick();
    expect(node.getElementById("tabpanel")?.textContent).toContain("Features");
  });

  it("give the card a code, the module and the place it failed for, with the stack behind a disclosure", async () => {
    const file = await panel(
      "where.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          const fail = (what) => () => { throw new Error(what); };
          api.registerPanel({ id: "w", level: "run", title: "Where run", render: fail("run broke") });
          api.registerPanel({ id: "w", level: "node", title: "Where node", render: fail("node broke") });
          api.registerPanel({ id: "w", level: "feature", title: "Where feature", render: fail("feature broke") });
          api.registerPanel({ id: "w", level: "scenario", title: "Where scenario", render: fail("scenario broke") });
          api.registerPanel({ id: "g", level: "node", title: "Where when", when: fail("when broke"), render: () => "never" });
          api.registerExchangeNote(fail("note broke"));
        },
      };`
    );
    const opts = { project: PROJECT, panels: [file] } as const;
    const card = (document: Document): { line: string; all: string; stack: boolean } => {
      const found = document.querySelector(".panel-error");
      expect(found, "a card").not.toBeNull();
      return {
        line: found?.querySelector("p")?.textContent ?? "",
        all: found?.textContent ?? "",
        stack: found?.querySelector("details pre") !== null,
      };
    };
    const choose = async (document: Document, id: string): Promise<void> => {
      document.getElementById(`tab-p-${id}`)?.click();
      await tick();
    };

    const run = card(await open(RUN, "#/x/w", opts));
    expect(run.line).toMatch(/^AM3412: The “Where run” panel \(where\.mjs\) could not be drawn for the run\./);
    expect(run.all).toContain("run broke");
    expect(run.stack).toBe(true);

    const nodePage = await open(RUN, MENU_NODE, opts);
    await choose(nodePage, "w");
    expect(card(nodePage).line).toContain("could not be drawn for module brew-buddy/menu.");
    expect(card(nodePage).line).toContain("(where.mjs)");
    await choose(nodePage, "g");
    expect(card(nodePage).line).toMatch(/^AM3412: The “Where when” panel \(where\.mjs\) .* for module brew-buddy\/menu\./);
    expect(card(nodePage).all).toContain("when broke");

    const featurePage = await open(RUN, "#/f/f:src/groups/brew-buddy/menu/.features/discovery.feature", opts);
    await choose(featurePage, "w");
    expect(card(featurePage).line).toContain("for feature “Brew Buddy - Menu module discovery”.");

    const scenarioPage = await open(RUN, `#/s/${keyOf(RUN, MENU)}`, opts);
    await choose(scenarioPage, "w");
    expect(card(scenarioPage).line).toContain(`for scenario “${MENU}”.`);
  });

  it("name the same on the card of an exchange note", async () => {
    const file = await panel(
      "note-where.mjs",
      `export default { apiVersion: 1, register(api) { api.registerExchangeNote(() => { throw new Error("note broke"); }); } };`
    );
    const run = fixtureRun("api-coverage-run.ndjson");
    const scenario = run.scenarios.find((candidate) =>
      candidate.steps.some((step) =>
        step.attachments.some((id) => run.attachments[id]?.mediaType === "application/vnd.autometa.http-exchange+json")
      )
    );
    const document = await open("api-coverage-run", `#/s/${scenario?.key}`, { panels: [file] });
    const line = document.querySelector(".panel-error p")?.textContent ?? "";
    expect(line).toMatch(/^AM3412: An exchange note \(note-where\.mjs\) could not be drawn for scenario “/);
    expect(document.querySelector(".panel-error")?.textContent).toContain("note broke");
  });

  it("add a note under an HTTP exchange, and a note that throws is a quiet card, not a broken scenario", async () => {
    const file = await panel(
      "note.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          api.registerExchangeNote((id, exchange) => exchange.operationId ? "operation " + exchange.operationId : null);
          api.registerExchangeNote(() => { throw new Error("note broke"); });
        },
      };`
    );
    const run = fixtureRun("api-coverage-run.ndjson");
    const exchange = Object.values(run.attachments).find(
      (attachment) => attachment.mediaType === "application/vnd.autometa.http-exchange+json"
    );
    const scenario = run.scenarios.find((candidate) =>
      candidate.steps.some((step) => step.attachments.includes(exchange?.id ?? ""))
    );
    expect(scenario).toBeDefined();
    const document = await open("api-coverage-run", `#/s/${scenario?.key}`, { panels: [file] });
    const notes = [...document.querySelectorAll(".xnote")].map((note) => note.textContent);
    expect(notes[0]).toMatch(/^operation \w+/);
    expect(document.querySelector(".panel-error")?.textContent).toContain("note broke");
    expect(document.querySelector("article.scn h2")).not.toBeNull();
  });

  it("are given the redacted model, never a value the report masked", async () => {
    const secret = "Authorization: Bearer abcdefghijklmnop123";
    const envelopes = fixtureEnvelopes(`${RUN}.ndjson`).map((envelope) =>
      envelope.pickle?.name === MENU
        ? { ...envelope, pickle: { ...envelope.pickle, name: `${MENU} ${secret}` } }
        : envelope
    );
    const file = await panel(
      "dump.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          api.registerPanel({ id: "dump", level: "run", title: "Dump",
            render: (c) => api.h("pre", { id: "dump" }, JSON.stringify([c.run, c.scenarios])) });
        },
      };`
    );
    const document = await openReport(dir, RUN, "#/x/dump", envelopes, { panels: [file] });
    const dumped = document.getElementById("dump")?.textContent ?? "";
    expect(dumped).toContain(MENU);
    expect(dumped).toContain(REDACTED);
    expect(dumped).not.toContain("abcdefghijklmnop123");
  });

  it("let a panel use any id, including the ones the built-in tabs use", async () => {
    const file = await panel(
      "builtin-ids.mjs",
      `export default {
        apiVersion: 1,
        register(api) {
          const { h } = api;
          api.registerPanel({ id: "summary", level: "node", title: "Mine (node)",
            render: () => h("p", { id: "mine" }, "panel summary of a node") });
          api.registerPanel({ id: "summary", level: "feature", title: "Mine (feature)",
            render: () => h("p", { id: "mine" }, "panel summary of a feature") });
          api.registerPanel({ id: "steps", level: "scenario", title: "Mine (steps)",
            render: () => h("p", { id: "mine" }, "panel steps") });
          api.registerPanel({ id: "details", level: "scenario", title: "Mine (details)",
            render: () => h("p", { id: "mine" }, "panel details") });
        },
      };`
    );
    const opts = { project: PROJECT, panels: [file] } as const;
    const choose = async (document: Document, title: string): Promise<void> => {
      const tab = [...document.querySelectorAll<HTMLElement>("[role=tab]")].find(
        (candidate) => candidate.textContent?.trim() === title
      );
      expect(tab, `tab "${title}"`).toBeDefined();
      tab?.click();
      await tick();
    };
    const mine = (document: Document): string | undefined =>
      document.getElementById("mine")?.textContent ?? undefined;

    const node = await open(RUN, MENU_NODE, opts);
    expect(tabs(node)).toEqual(["Summary", "Mine (node)"]);
    expect(text(node)).toContain("Brew Buddy - Menu module discovery");
    await choose(node, "Mine (node)");
    expect(mine(node)).toBe("panel summary of a node");
    expect(text(node)).not.toContain("Brew Buddy - Menu module discovery");
    await choose(node, "Summary");
    expect(mine(node)).toBeUndefined();
    expect(text(node)).toContain("Brew Buddy - Menu module discovery");

    const feature = await open(RUN, "#/f/f:src/groups/brew-buddy/menu/.features/discovery.feature", opts);
    await choose(feature, "Mine (feature)");
    expect(mine(feature)).toBe("panel summary of a feature");
    await choose(feature, "Summary");
    expect(mine(feature)).toBeUndefined();

    const scenario = await open(RUN, `#/s/${keyOf(RUN, MENU)}`, opts);
    expect(tabs(scenario)).toEqual(["Steps", "Timeline", "Details", "Mine (steps)", "Mine (details)"]);
    expect(text(scenario)).toContain("the common steps are loaded");
    const builtInSteps = text(scenario);
    await choose(scenario, "Mine (steps)");
    expect(mine(scenario)).toBe("panel steps");
    await choose(scenario, "Mine (details)");
    expect(mine(scenario)).toBe("panel details");
    await choose(scenario, "Steps");
    expect(mine(scenario)).toBeUndefined();
    expect(text(scenario)).toBe(builtInSteps);
    await choose(scenario, "Details");
    expect(mine(scenario)).toBeUndefined();
  });

  it("refuse, in the report, a module the build could not check and that declares another API version", async () => {
    // It reads `document` as it loads, so the build cannot run it to read its version; the report can.
    const file = await panel(
      "later.mjs",
      `const title = document.title;
       export default { apiVersion: 2, register() { throw new Error("must not run"); } };`
    );
    const document = await open(RUN, "", { panels: [file] });
    expect(document.querySelector(".panel-problems")?.textContent).toMatch(
      /later\.mjs was written for panel API version 2.*offers version 1/s
    );
    // Nothing else changed: the overview is there, and so is every tab it had.
    expect(text(document)).toContain("All 6 scenarios passed");
    expect(headerTabs(document)).toEqual(["Overview", "Features"]);
  });

  it("name AM3411 in that refusal, as the build does, and AM3410 for a module that fails to run", async () => {
    const later = await panel(
      "coded.mjs",
      `const title = document.title;
       export default { apiVersion: 7, register() {} };`
    );
    const broken = await panel(
      "broken.mjs",
      `const title = document.title;
       export default { apiVersion: 1, register() { throw new Error("register went wrong"); } };`
    );
    const document = await open(RUN, "", { panels: [later, broken] });
    const strip = document.querySelector(".panel-problems")?.textContent ?? "";
    expect(strip).toMatch(/AM3411: coded\.mjs was written for panel API version 7/);
    expect(strip).toMatch(/AM3410: broken\.mjs could not be loaded: register went wrong/);
  });

  it("stop the build with AM3411 for a module that declares another API version", async () => {
    const file = await panel(
      "future.mjs",
      `export default { apiVersion: 2, register() {} };`
    );
    await expect(
      buildReport({
        messages: fixturePath(`${RUN}.ndjson`),
        out: join(dir, "future.html"),
        panels: [file],
      })
    ).rejects.toMatchObject({ code: AM3411 });
  });

  it("make the report carry the module, and nothing to fetch", async () => {
    const file = await panel(
      "embedded.mjs",
      `export default { apiVersion: 1, register(api) { api.registerPanel({ id: "e", level: "run", title: "E", render: () => "e" }); } };`
    );
    const out = join(dir, "embedded.html");
    const built = await buildReport({
      messages: fixturePath(`${RUN}.ndjson`),
      out,
      panels: [file],
    });
    const html = await readFile(out, "utf8");
    expect(html).toContain("registerPanel");
    expect(html).not.toContain(dir);
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(built.bytes).toBeGreaterThan(0);
  });
});

describe("the example panel of examples/modules-examples", () => {
  it("adds an Owners tab, built from the @owner: tags, with the scenarios that are not passing as links", async () => {
    const document = await open(FAILING, "#/x/owners", {
      project: PROJECT,
      panels: [EXAMPLE_PANEL],
    });
    expect(headerTabs(document)).toEqual(["Overview", "Features", "Owners"]);
    const rows = [...document.querySelectorAll("tbody tr")].map((row) => row.textContent ?? "");
    expect(rows).toEqual([
      "brew-team3Each scenario gets its own world and app",
      "finance-team1all passed",
      expect.stringMatching(/^orders-team2.*Discover backoffice\/orders\/cancellations steps and features$/),
    ]);
    const link = document.querySelector("tbody tr a");
    expect(link?.getAttribute("href")).toBe(
      `#/s/${keyOf(FAILING, "Each scenario gets its own world and app")}`
    );
    // Rows with nothing wrong are quiet.
    expect(document.querySelectorAll("tr.quiet")).toHaveLength(1);
  });

  it("adds an Owners tab to a group, for the scenarios under it", async () => {
    const document = await open(FAILING, "#/f/n:backoffice", {
      project: PROJECT,
      panels: [EXAMPLE_PANEL],
    });
    expect(tabs(document)).toEqual(["Summary", "Owners2"]);
    document.getElementById("tab-p-owners")?.click();
    await tick();
    const rows = [...document.querySelectorAll("tbody tr")].map((row) => row.textContent ?? "");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain("finance-team");
    expect(rows[1]).toContain("orders-team");
  });
});
