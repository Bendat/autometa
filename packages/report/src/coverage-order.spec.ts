// The Coverage tab with more than one spec: the specs the run exercised first, an index to every spec,
// the quiet line for the ones it did not exercise; and the header and the run's scope.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openReport } from "./__tests__/open.js";
import { fixturePath, fixtureRun } from "./__tests__/helpers.js";
import type { BuildReportOptions } from "./build.js";
import type { CoverageDoc, OperationCoverage } from "./model/coverage.js";
import type { ProjectInput } from "./model/project.js";

type Doc = CoverageDoc;

let dir: string;
const base: Doc = JSON.parse(
  readFileSync(fixturePath("api-coverage.coverage.json"), "utf8")
);
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "autometa-report-order-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const open = (
  hash: string,
  extra: Partial<BuildReportOptions>
): Promise<Document> => openReport(dir, "api-coverage-run", hash, undefined, extra);
const tick = (): Promise<void> =>
  new Promise((resolveTick) => setTimeout(resolveTick, 80));

/** The fixture's document, renamed, with this many exchanges and operations called. */
function spec(name: string, exchanges: number, called: number): Doc {
  const doc = structuredClone(base);
  doc.spec.name = name;
  doc.spec.title = `${name} API`;
  doc.spec.hash = `sha256:${name.padEnd(64, "0")}`;
  doc.inputs.exchanges = exchanges;
  doc.measures.operations = { covered: called, total: 5, percent: called * 20 };
  doc.findings = [];
  return doc;
}

const ADMIN = spec("admin-api", 0, 0);
const CITIES = spec("cdc-cities", 3, 2);
const API = spec("api", 12, 3);
const COUNTRIES = spec("cdc-countries", 0, 0);

const text = (document: Document): string =>
  document.getElementById("app")?.textContent ?? "";
const cards = (document: Document): string[] =>
  [...document.querySelectorAll(".cv-spec .cv-title")].map(
    (heading) => heading.textContent ?? ""
  );

describe("the Coverage tab of a run with several specs", () => {
  it("draws the specs the run exercised first, most exchanges first, and the others in one quiet line", async () => {
    // Argument order is admin-api, cdc-cities, api, cdc-countries: the run used only the middle two.
    const document = await open("#/x/coverage", {
      coverage: [ADMIN, CITIES, API, COUNTRIES],
    });
    const drawn = cards(document);
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toContain("api API");
    expect(drawn[1]).toContain("cdc-cities API");

    const quiet = document.querySelector(".cv-unused");
    expect(quiet?.textContent).toContain(
      "Not exercised by this run: admin-api, cdc-countries"
    );
    expect(
      [...(quiet?.querySelectorAll("button") ?? [])].map((b) => b.textContent)
    ).toEqual(["admin-api", "cdc-countries"]);
  });

  it("breaks a tie by name", async () => {
    const document = await open("#/x/coverage", {
      coverage: [spec("zeta", 4, 1), spec("alpha", 4, 1)],
    });
    expect(cards(document).map((card) => card.split(" ")[0])).toEqual([
      "alpha",
      "zeta",
    ]);
  });

  it("opens the card of an unexercised spec from the quiet line", async () => {
    const document = await open("#/x/coverage", { coverage: [ADMIN, API] });
    expect(cards(document)).toHaveLength(1);
    document.querySelector<HTMLElement>(".cv-unused button")?.click();
    await tick();
    expect(cards(document)).toHaveLength(2);
    expect(cards(document)[1]).toContain("admin-api API");
  });

  it("draws every card, in the given order, when no spec was exercised (a smoke run)", async () => {
    const document = await open("#/x/coverage", {
      coverage: [spec("b-api", 0, 0), spec("a-api", 0, 0)],
    });
    expect(cards(document).map((card) => card.split(" ")[0])).toEqual([
      "b-api",
      "a-api",
    ]);
    expect(document.querySelector(".cv-unused")).toBeNull();
  });

  it("has an index with a row for every spec: its figure, or that it was not exercised, and a link to its card", async () => {
    const document = await open("#/x/coverage", {
      coverage: [ADMIN, CITIES, API, COUNTRIES],
    });
    const rows = [...document.querySelectorAll(".cv-index li")];
    expect(rows.map((row) => row.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "api 3/5",
      "cdc-cities 2/5",
      "admin-api not exercised",
      "cdc-countries not exercised",
    ]);
    // Each row is a link that goes to the card.
    for (const row of rows.slice(0, 2)) {
      const target = row.querySelector("a")?.getAttribute("data-target") ?? "";
      expect(document.getElementById(target)?.classList.contains("cv-spec")).toBe(true);
    }
    // The link of a spec that was not exercised opens its card.
    rows[2]?.querySelector<HTMLElement>("a, button")?.click();
    await tick();
    expect(cards(document)).toHaveLength(3);
  });

  it("has no index for a single spec", async () => {
    const document = await open("#/x/coverage", { coverage: [API] });
    expect(document.querySelector(".cv-index")).toBeNull();
    expect(document.querySelector(".cv-unused")).toBeNull();
    expect(cards(document)).toHaveLength(1);
  });

  it("lists the uncovered operations once: the ranked list, not an inline one as well", async () => {
    const document = await open("#/x/coverage", { coverage: [API, CITIES] });
    expect(text(document)).not.toContain("Never called:");
    expect(document.querySelectorAll(".cv-next").length).toBe(2);
    expect(text(document)).toContain("Not covered yet");
    // The headline figure stays.
    expect(text(document)).toContain("3 of 5 operations called");
  });
});

describe("the header", () => {
  it("carries the brand mark, inline", async () => {
    const document = await open("", { coverage: [API] });
    const logo = document.querySelector("header.top svg.logo");
    expect(logo?.getAttribute("data-mark")).toBe("autometa");
    // The check-bar A: the crossbar is a tick that runs past the right leg.
    const paths = [...(logo?.querySelectorAll("path") ?? [])].map((path) =>
      path.getAttribute("d")
    );
    expect(paths).toEqual([
      "M36.5 108 L64 23 L91.5 108",
      "M42 80 L56.5 92.5 L95 55",
    ]);
    expect(document.querySelector("rect.logo-tile")).toBeNull();
  });

  it("has the brand mark as its favicon", async () => {
    const document = await open("", {});
    const icon = document.querySelector("link[rel=icon]")?.getAttribute("href") ?? "";
    expect(decodeURIComponent(icon)).toContain("M36.5 108 L64 23 L91.5 108");
  });

  it("shows the title the caller passed, as it is, parentheses and all", async () => {
    const title = "places-service hardening (cdc-cities + api)";
    const document = await open("", { config: { title } });
    const small = document.querySelector("header.top h1 small");
    expect(small?.textContent).toBe(title);
    // Long titles are cut by the stylesheet and whole in the tooltip: the text is never rewritten.
    expect(small?.getAttribute("title")).toBe(title);
    expect(document.querySelector(".run-scope")).toBeNull();
  });
});

describe("the scope of the run", () => {
  const CAFE = "cafe-run";
  const uris = [...new Set(fixtureRun(`${CAFE}.ndjson`).features.map((f) => f.uri))];

  /** A project with a group for each feature of the cafe run, and some groups the run never touched. */
  const project = (kind: "group" | "module", idle = 5): ProjectInput => ({
    nodes: [
      ...uris.map((_, at) => ({
        id: `g${at}`,
        kind,
        name: `${kind}-${String(at + 1).padStart(2, "0")}`,
        parent: "root",
      })),
      ...Array.from({ length: idle }, (_, at) => ({
        id: `idle${at}`,
        kind,
        name: `idle-${at}`,
        parent: "root",
      })),
    ],
    features: uris.map((uri, at) => ({ uri, node: `g${at}` })),
  });
  const scope = (document: Document): Element | null =>
    document.querySelector(".run-scope");

  it("names the groups that had a scenario in the run, compactly, from the project listing", async () => {
    const document = await openReport(dir, CAFE, "", undefined, {
      project: project("group"),
      config: { title: "cafe" },
    });
    const line = scope(document);
    expect(uris.length).toBeGreaterThan(5);
    expect(line?.textContent).toContain(`In scope (${uris.length}):`);
    expect(line?.textContent).toContain("group-01, group-02, group-03");
    expect(line?.textContent).not.toContain("group-04");
    // A group of the project that the run did not touch is not in scope.
    expect(line?.textContent).not.toContain("idle");
    expect(line?.textContent).toContain(`+${uris.length - 3} more`);
    // The header stays the title and nothing more.
    expect(document.querySelector("header.top h1 small")?.textContent).toBe("cafe");

    line?.querySelector<HTMLElement>("button")?.click();
    await tick();
    const opened = scope(document)?.textContent ?? "";
    for (let at = 1; at <= uris.length; at += 1) {
      expect(opened).toContain(`group-${String(at).padStart(2, "0")}`);
    }
    expect(opened).not.toContain("idle");
  });

  it("names every group in full when there are three or fewer", async () => {
    const modules = await openReport(dir, "modules-run", "", undefined, {
      project: fixturePath("modules-project.json"),
    });
    const line = scope(modules);
    expect(line?.textContent).toMatch(/^In scope: /);
    expect(line?.querySelector("button")).toBeNull();
  });

  it("names the modules when the project has no groups", async () => {
    const document = await openReport(dir, CAFE, "", undefined, {
      project: project("module"),
    });
    expect(scope(document)?.textContent).toContain(`In scope (${uris.length}): module-01, module-02, module-03`);
  });

  it("has no scope line when the report is built without a project", async () => {
    const document = await openReport(dir, CAFE, "", undefined, {
      config: { title: "x (a + b + c + d)" },
    });
    expect(scope(document)).toBeNull();
    expect(document.querySelector("header.top h1 small")?.textContent).toBe("x (a + b + c + d)");
  });
});

describe("declared statuses of an operation", () => {
  /** The fixture with its getOrder 404 not seen (a partial operation). */
  const partial = (): Doc => {
    const doc = spec("api", 12, 3);
    const op = doc.operations.find((o: OperationCoverage) => o.id === "getOrder");
    if (!op) throw new Error("fixture has no getOrder");
    op.state = "partial";
    op.statuses[1].covered = false;
    op.statuses[1].exchanges = 0;
    op.statuses[1].seen = [];
    return doc;
  };

  it("shows no status chip for an operation that was never called, only that it was never called", async () => {
    const document = await open("#/x/coverage", { coverage: [partial()] });
    const row = document.querySelector(".cv-row.s-not-hit");
    expect(row?.textContent).toContain("never called");
    expect(row?.querySelectorAll(".cv-chip")).toHaveLength(0);
    expect(row?.textContent).not.toMatch(/\b204\b|\b404\b/);
  });

  it("fills a seen status, and draws a declared status the run did not see dashed, named 'not seen' for a pointer and a screen reader", async () => {
    const document = await open("#/x/coverage", { coverage: [partial()] });
    const row = document.querySelector(".cv-row.s-partial");
    const chips = [...(row?.querySelectorAll(".cv-chip") ?? [])];
    const seen = chips.find((chip) => chip.textContent?.includes("200"));
    const unseen = chips.find((chip) => chip.textContent?.includes("404"));
    expect(seen?.classList.contains("seen")).toBe(true);
    expect(seen?.getAttribute("aria-label")).toBe("200 seen");
    expect(unseen?.classList.contains("unseen")).toBe(true);
    expect(unseen?.getAttribute("aria-label")).toBe("404 not seen");
    expect(unseen?.getAttribute("title")).toBe("404 not seen");
    // The words are said once, in the key under the table, and not printed on every chip.
    expect(unseen?.textContent?.trim()).toBe("404");
    expect(
      document.querySelector(".cv-key")?.textContent ?? ""
    ).toContain("declared, not seen");
  });

  it("still lists the declared statuses of a never-called operation when it is opened", async () => {
    const document = await open("#/x/coverage", { coverage: [partial()] });
    document.querySelector<HTMLElement>(".cv-row.s-not-hit .cv-opbtn")?.click();
    await tick();
    const detail = document.querySelector(".cv-drow")?.textContent ?? "";
    expect(detail).toContain("204");
    expect(detail).toContain("not seen");
  });
});

describe("a large spec followed by another", () => {
  it("keeps each spec in its own card, with the long lists inside their own containers", async () => {
    const big = spec("back-office", 40, 20);
    big.operations = Array.from({ length: 239 }, (_, at) => ({
      id: `operation${at}`,
      method: "GET",
      path: `/shelf/with/a/very/long/path/${"segment/".repeat(12)}{id${at}}`,
      tags: [],
      deprecated: false,
      state: at < 20 ? "full" : "not-hit",
      exchanges: at < 20 ? 2 : 0,
      scenarios: at < 20 ? 1 : 0,
      statuses: [{ status: "200", covered: at < 20, exchanges: at < 20 ? 2 : 0, seen: at < 20 ? [200] : [] }],
      undeclaredStatuses: [],
    }));
    big.measures.operations = { covered: 20, total: 239, percent: 8.4 };
    const document = await open("#/x/coverage", {
      coverage: [big, spec("api", 12, 3)],
    });
    const drawn = [...document.querySelectorAll(".cv-spec")];
    expect(drawn).toHaveLength(2);
    // The large spec is shown by area, the first area with a gap open.
    const first = drawn[0];
    expect(first?.querySelector(".cv-scale")).not.toBeNull();
    expect(first?.textContent).not.toContain("Never called:");
    // Nothing of one card is inside the other, and the second keeps its own rings and list.
    expect(drawn[0]?.contains(drawn[1] ?? null)).toBe(false);
    expect(drawn[1]?.querySelectorAll("svg.cv-ring").length).toBeGreaterThan(0);
    expect(drawn[1]?.querySelector("table.cv-ops")).not.toBeNull();
    // An area's operations scroll inside their own container, and never widen the card.
    expect(first?.querySelector(".cv-tablewrap table.cv-aops")).not.toBeNull();
  });
});
