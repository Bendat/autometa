import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  GUIDE_DIR,
  CHECKED_FILE_NONE_ALLOWED,
  CHECKED_PAGES,
  DOCS_DIR,
  LANDING_PAGES,
  SITE_SRC_DIR,
  checkGuide,
  checkRegionFiles,
  dedent,
  parseFences,
  parseMeta,
  readRegions,
  withoutMarkers,
} from "./doc-snippets";

/**
 * Pages moved into the guide folder by the docs move (D4) that keep their old code blocks until the guide's
 * rewrite (D5) replaces them with chapters drawn from `examples/cafe-guide`. Their problems are not reported;
 * the list only shrinks: a page that passes the check must come off it.
 */
const PENDING_REWRITE: readonly string[] = [
  "authoring.md",
  "suite-tree.md",
];

function pageOf(problem: { readonly page: string }): string {
  return problem.page;
}

function isNotPendingRewrite(problem: { readonly page: string }): boolean {
  return !PENDING_REWRITE.includes(problem.page);
}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const readExample = (path: string): string => readFileSync(join(repoRoot, path), "utf8");

describe("the fences of a page", () => {
  it("reads the language and the meta of a fence, quoted or not", () => {
    const text = ["# Page", "", '```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=root', "const a = 1;", "```", ""].join("\n");
    const [fence] = parseFences("one.md", text);
    expect(fence?.language).toBe("ts");
    expect(fence?.meta).toEqual({ title: "src/suite.ts", file: "examples/cafe-guide/src/suite.ts", region: "root" });
    expect(fence?.body).toEqual(["const a = 1;"]);
    expect(fence?.line).toBe(3);
  });

  it("keeps a longer fence open until a fence as long closes it", () => {
    const text = ["````md", "```ts", "not a block", "```", "````", "", "```bash", "pnpm exec autometa run", "```"].join("\n");
    expect(parseFences("one.md", text).map((fence) => fence.language)).toEqual(["md", "bash"]);
  });

  it("reads a quoted value with spaces", () => {
    expect(parseMeta('file=none reason="the finished project has no such file"')).toEqual({
      file: "none",
      reason: "the finished project has no such file",
    });
  });
});

describe("the regions of a file", () => {
  const source = [
    "export const a = 1;",
    "// #region outer",
    "const root = {",
    "  // #region inner",
    "  inner: true,",
    "  // #endregion",
    "  other: false,",
    "};",
    "// #endregion",
  ].join("\n");

  it("shows a region without its markers, dedented, with a nested region's markers left out", () => {
    const { regions, problems } = readRegions(source);
    expect(problems).toEqual([]);
    expect(regions.get("outer")?.lines).toEqual(["const root = {", "  inner: true,", "  other: false,", "};"]);
    expect(regions.get("inner")?.lines).toEqual(["inner: true,"]);
  });

  it("reads the markers of Gherkin and YAML", () => {
    const { regions } = readRegions(["Feature: F", "", "  # #region first", "  Scenario: S", "    Given a step", "  # #endregion"].join("\n"));
    expect(regions.get("first")?.lines).toEqual(["Scenario: S", "  Given a step"]);
  });

  it("reports a region that is never closed, closes nothing or is declared twice", () => {
    expect(readRegions("// #region a\nx").problems).toEqual(['region "a" (line 1) is never closed']);
    expect(readRegions("x\n// #endregion").problems).toEqual(["#endregion on line 2 closes nothing"]);
    expect(readRegions("// #region a\n// #endregion\n// #region a\n// #endregion").problems).toEqual(['region "a" is declared twice (line 3)']);
  });

  it("shows a whole file without its marker lines", () => {
    expect(withoutMarkers(source)).not.toContainEqual(expect.stringContaining("#region"));
  });

  it("dedents by the least indented line and leaves blank lines blank", () => {
    expect(dedent(["    a", "", "      b"])).toEqual(["a", "", "  b"]);
  });
});

describe("the example the guide is written from", () => {
  it("has well-formed regions in every file", () => {
    expect(checkRegionFiles(repoRoot, "examples/cafe-guide")).toEqual([]);
  });

  // The guide's chapters name these regions. Removing or renaming one fails here, in the pull request that does it.
  const REGIONS: Readonly<Record<string, readonly string[]>> = {
    "examples/cafe-guide/src/suite.ts": ["drink-type", "matcher", "env", "root", "state", "fixtures", "cafe-fixture", "tab-fixture", "http-fixture", "exports"],
    "examples/cafe-guide/src/features/opening.feature": ["opening-feature"],
    "examples/cafe-guide/src/features/environment.feature": ["env-scenario"],
    "examples/cafe-guide/src/features/board.feature": ["menu-table", "menu-doc-string"],
    "examples/cafe-guide/src/features/published-menu.feature": ["menu-call"],
    "examples/cafe-guide/src/features/ordering.feature": ["ordering-first"],
    "examples/cafe-guide/src/features/collecting.feature": ["ordering-collect", "ordering-fresh"],
    "examples/cafe-guide/src/features/tabs.feature": ["tab-scenarios"],
    "examples/cafe-guide/src/features/matching.feature": ["menu-matcher"],
    "examples/cafe-guide/src/features/payment.feature": ["payment-pending"],
    "examples/cafe-guide/src/features/vouchers.feature": ["payment-voucher"],
    "examples/cafe-guide/src/steps/opening.steps.ts": ["opening-step", "env-step"],
    "examples/cafe-guide/src/features/menu.feature": ["menu-outline"],
    "examples/cafe-guide/src/steps/menu.steps.ts": ["menu-steps", "table-step", "doc-string-step", "menu-call-step"],
    "examples/cafe-guide/src/steps/ordering.steps.ts": ["order-first", "order-when", "order-request", "order-remember", "order-then", "order-collect", "order-fresh"],
    "examples/cafe-guide/src/steps/matching.steps.ts": ["menu-matcher-step", "queued-step"],
    "examples/cafe-guide/src/steps/tab.steps.ts": ["tab-steps"],
    "examples/cafe-guide/src/steps/hooks.steps.ts": ["hook-before-all", "hook-before", "hook-after"],
    "examples/cafe-guide/src/steps/payment.steps.ts": ["payment-pending-step"],
    "examples/cafe-guide/src/steps/vouchers.steps.ts": ["payment-voucher-step"],
    "examples/cafe-guide/src/glue/orders/node.ts": ["orders-node"],
    "examples/cafe-guide/src/glue/orders/orders.steps.ts": ["orders-before", "orders-tagged-before", "orders-steps"],
    "examples/cafe-guide/src/features/orders/customers.feature": ["orders-walk-in", "orders-tagged"],
    "examples/cafe-guide/src/glue/orders/takeaway/node.ts": ["takeaway-node"],
    "examples/cafe-guide/src/glue/orders/takeaway/takeaway.steps.ts": ["takeaway-steps"],
    "examples/cafe-guide/src/glue/loyalty/node.ts": ["loyalty-node", "loyalty-fixtures", "loyalty-http"],
    "examples/cafe-guide/src/glue/loyalty/loyalty.steps.ts": ["loyalty-steps", "loyalty-flaky"],
    "examples/cafe-guide/src/features/loyalty/waking.feature": ["loyalty-flaky-feature"],
    "examples/cafe-guide/src/lib/loyalty/loyalty-cards.ts": ["loyalty-cards"],
    "examples/cafe-guide/src/glue/orders/counter/node.ts": ["counter-node"],
    "examples/cafe-guide/src/glue/orders/counter/counter.pack.ts": ["counter-head", "counter-take", "counter-lookup-actions", "counter-checks"],
    "examples/cafe-guide/autometa.config.ts": ["config-import", "config", "config-runner", "config-roots", "config-test", "config-groups", "config-mask", "config-openapi", "config-profile"],
    "examples/cafe-guide/vitest.config.ts": ["vitest-config"],
    "examples/cafe-guide/jest.config.cjs": ["jest-config"],
    "examples/cafe-guide/playwright.config.ts": ["playwright-config"],
    "examples/cafe-guide/src/features.spec.ts": ["playwright-spec"],
    "examples/cafe-guide/.github/workflows/features.yml": ["ci-workflow", "ci-head", "ci-plan", "ci-features", "ci-report", "ci-upload"],
    "examples/cafe-guide/integration/how-to/one-job.yml": ["one-job", "one-job-run", "one-job-artifacts"],
  };
  it.each(Object.entries(REGIONS))("%s keeps the regions the guide names", (file, names) => {
    const { regions } = readRegions(readExample(file));
    expect([...regions.keys()].sort()).toEqual(expect.arrayContaining([...names].sort()));
  });
});

describe("the check of the guide's pages", () => {
  let guideDir: string;
  beforeEach(() => {
    guideDir = mkdtempSync(join(tmpdir(), "doc-snippets-"));
  });
  afterEach(() => {
    rmSync(guideDir, { recursive: true, force: true });
  });
  const page = (name: string, text: string): string => {
    const path = join(guideDir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  const check = (write = false, fileNoneAllowed: readonly string[] = []) => checkGuide({ repoRoot, guideDir, write, fileNoneAllowed });

  const orderBlock = (body: string): string =>
    [
      "# A page",
      "",
      '```ts title="src/steps/ordering.steps.ts" file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-request',
      body,
      "```",
      "",
    ].join("\n");
  const ORDER_REQUEST = 'const response = await http.route("orders").data({ drink: name }).returns<OrderReply>().post();';

  it("passes a block that says what its region says", () => {
    page("one.md", orderBlock(ORDER_REQUEST));
    expect(check()).toMatchObject({ problems: [], pages: 1, blocks: 1, checked: 1 });
  });

  it("fails a block that differs, naming the page, the line and the file", () => {
    page("one.md", orderBlock("const response = 1;"));
    const { problems } = check();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ page: "one.md", line: 3 });
    expect(problems[0]?.message).toContain("examples/cafe-guide/src/steps/ordering.steps.ts (region order-request)");
  });

  it("rewrites a block that differs under write, and a second check is clean", () => {
    const path = page("one.md", orderBlock("const response = 1;"));
    const written = check(true);
    expect(written.rewritten).toEqual(["one.md"]);
    expect(readFileSync(path, "utf8")).toContain(ORDER_REQUEST);
    expect(check().problems).toEqual([]);
  });

  it("rewrites a block that sits inside a tab, keeping its indentation", () => {
    const text = [
      "<Tabs>",
      '  <TabItem value="a">',
      "",
      '  ```ts file=examples/cafe-guide/src/steps/ordering.steps.ts region=order-request',
      "  stale",
      "  ```",
      "",
      "  </TabItem>",
      "</Tabs>",
      "",
    ].join("\n");
    const path = page("tabs.md", text);
    expect(check().problems).toHaveLength(1);
    check(true);
    expect(readFileSync(path, "utf8")).toContain(`  ${ORDER_REQUEST}\n  \`\`\``);
    expect(check().problems).toEqual([]);
  });

  it("shows a whole file when no region is named, without its markers", () => {
    const body = withoutMarkers(readExample("examples/cafe-guide/src/steps/payment.steps.ts")).join("\n").trim();
    page("whole.md", ["```ts file=examples/cafe-guide/src/steps/payment.steps.ts", body, "```", ""].join("\n"));
    expect(check().problems).toEqual([]);
  });

  it("fails a file or a region that is not there", () => {
    page("missing.md", ["```ts file=examples/cafe-guide/src/nowhere.ts", "x", "```", "", "```ts file=examples/cafe-guide/src/suite.ts region=nothing", "x", "```", ""].join("\n"));
    expect(check().problems.map((problem) => problem.message)).toEqual([
      "file=examples/cafe-guide/src/nowhere.ts does not exist",
      'examples/cafe-guide/src/suite.ts has no region "nothing"',
    ]);
  });

  it("fails a ts, gherkin, json or yaml block that names no file, and leaves shell and text blocks alone", () => {
    page(
      "bare.md",
      ["```ts", "x", "```", "", "```gherkin", "Feature: F", "```", "", "```bash", "pnpm exec autometa run", "```", "", "```text title=\"Output\"", "ok", "```", ""].join("\n")
    );
    const { problems } = check();
    expect(problems.map((problem) => problem.line)).toEqual([1, 5]);
    expect(problems[0]?.message).toContain("needs file=<path>");
  });

  it("allows file=none only with a reason and only where the list says so", () => {
    page("none.md", ['```ts title="old.ts" file=none reason="the finished project no longer has this form"', "x", "```", ""].join("\n"));
    expect(check().problems[0]?.message).toContain("file=none is not allowed here");
    expect(check(false, ["none.md#old.ts"]).problems).toEqual([]);
    page("none.md", ['```ts title="old.ts" file=none', "x", "```", ""].join("\n"));
    expect(check(false, ["none.md#old.ts"]).problems[0]?.message).toContain("needs a reason");
  });

  it("reads the pages of folders below the guide", () => {
    page("part-1/two.md", orderBlock(ORDER_REQUEST));
    page("part-1/readme.txt", "not a page");
    expect(check()).toMatchObject({ pages: 1, problems: [] });
  });

  it("checks the real guide, whatever pages it holds", () => {
    const result = checkGuide({ repoRoot, guideDir: GUIDE_DIR });
    expect(result.problems.filter(isNotPendingRewrite)).toEqual([]);
  });

  it("lists only pages that still wait for their rewrite", () => {
    const result = checkGuide({ repoRoot, guideDir: GUIDE_DIR });
    const withProblems = new Set(result.problems.map(pageOf));
    const done = PENDING_REWRITE.filter((pending) => !withProblems.has(pending));
    expect(done, "these pages pass the check now: take them off PENDING_REWRITE").toEqual([]);
  });
});

/** Whether every bracket a piece of code opens is closed in it, strings and comments aside. */
const closesWhatItOpens = (lines: readonly string[]): boolean => {
  const code = lines.join("\n").replace(/\/\*[\s\S]*?\*\/|\/\/.*$|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/gmu, "");
  const open: string[] = [];
  for (const [bracket] of code.matchAll(/[()[\]{}]/gu)) {
    if ("([{".includes(bracket)) open.push(bracket);
    else if (open.pop() !== { ")": "(", "]": "[", "}": "{" }[bracket]) return false;
  }
  return open.length === 0;
};

const codeLines = (lines: readonly string[]): string[] => lines.map((line) => line.trim()).filter((line) => line !== "");

/**
 * The files a page shows in pieces that a reader cannot put together: a piece ends inside something it opens (a
 * `defineHttpSteps({`, say), and the page's pieces of that file, in the order it shows them, are not the whole file.
 */
const unassembled = (page: string, text: string, read: (file: string) => string): string[] => {
  const pieces = new Map<string, (readonly string[])[]>();
  for (const fence of parseFences(page, text)) {
    const { file, region } = fence.meta;
    if (file === undefined || region === undefined || !["ts", "tsx"].includes(fence.language)) continue;
    pieces.set(file, [...(pieces.get(file) ?? []), fence.body]);
  }
  return [...pieces]
    .filter(([, shown]) => !shown.every(closesWhatItOpens))
    .filter(([file, shown]) => codeLines(shown.flat()).join("\n") !== codeLines(withoutMarkers(read(file))).join("\n"))
    .map(([file]) => file);
};

describe("a file a guide page shows in pieces", () => {
  const whole = ["// #region head", "export const pack = define({", "  actions: {", "// #endregion", "    // #region one", "    one: 1,", "    // #endregion", "// #region tail", "  },", "});", "// #endregion"].join("\n");
  const show = (...regions: readonly [string, readonly string[]][]): string =>
    regions.flatMap(([region, body]) => [`\`\`\`ts file=pack.ts region=${region}`, ...body, "```"]).join("\n");
  const head: [string, readonly string[]] = ["head", ["export const pack = define({", "  actions: {"]];
  const one: [string, readonly string[]] = ["one", ["one: 1,"]];
  const tail: [string, readonly string[]] = ["tail", ["  },", "});"]];

  it("is accepted when the pieces, in order, are the whole file", () => {
    expect(unassembled("a.md", show(head, one, tail), () => whole)).toEqual([]);
  });

  it("is refused when a container is left open, or the pieces are out of order", () => {
    expect(unassembled("a.md", show(head, one), () => whole)).toEqual(["pack.ts"]);
    expect(unassembled("a.md", show(head, tail, one), () => whole)).toEqual(["pack.ts"]);
  });

  it("can be assembled, on every guide page", () => {
    const pages = readdirSync(GUIDE_DIR, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".md") && !PENDING_REWRITE.includes(name))
      .flatMap((name) => unassembled(name, readFileSync(join(GUIDE_DIR, name), "utf8"), readExample).map((file) => `${name}: ${file}`));
    expect(pages).toEqual([]);
  });
});

describe("the landing page", () => {
  it("shows a feature, its steps and its output, each as the example has them", () => {
    const result = checkGuide({ repoRoot, guideDir: SITE_SRC_DIR, pages: LANDING_PAGES });
    expect(result.problems.map((problem) => `${problem.page}:${problem.line} ${problem.message}`)).toEqual([]);
    expect(result.checked).toBe(3);
  });

  it("takes its panes from the checked file, not from text of its own", () => {
    const page = readFileSync(join(SITE_SRC_DIR, "pages", "index.js"), "utf8");
    expect(page).toContain("../components/landing/panes.mdx");
    expect(page).not.toContain("defineSuite(");
  });
});

describe("the other pages that show the example", () => {
  it("show what the example project's files say", () => {
    const result = checkGuide({ repoRoot, guideDir: DOCS_DIR, pages: CHECKED_PAGES, fileNoneAllowed: CHECKED_FILE_NONE_ALLOWED });
    expect(result.problems.map((problem) => `${problem.page}:${problem.line} ${problem.message}`)).toEqual([]);
    expect(result.pages).toBeGreaterThan(0);
    expect(result.checked, "blocks checked against the example").toBeGreaterThan(20);
  });

  it("is checked for every page it lists", () => {
    expect(CHECKED_PAGES.filter((page) => !existsSync(join(DOCS_DIR, page)))).toEqual([]);
  });
});
