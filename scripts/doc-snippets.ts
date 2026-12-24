/**
 * The guide's code is the code of `examples/cafe-guide`. A code block under `documentation/website/docs/guide/` names the file
 * it shows in the fence's meta (Docusaurus ignores what it does not know), and this script checks, or with `--write` rewrites,
 * the block so it says what the file says:
 *
 *     ```ts title="src/suite.ts" file=examples/cafe-guide/src/suite.ts region=root
 *
 * - `file=<path>`: a path from the repository root. No `region` shows the whole file.
 * - `region=<name>`: the lines between `// #region <name>` and `// #endregion` (`# #region` in Gherkin and YAML). Regions may
 *   nest; the markers of a region inside the one shown are left out, and the lines are dedented.
 * - `file=none reason="..."`: a block that cannot come from the example (a form the finished project no longer has). A page may
 *   use it only where `FILE_NONE_ALLOWED` lists it.
 * - `output=<id>`: a block of a command's output. It shows `examples/cafe-guide/outputs/<id>.txt`, which the example's
 *   integration test writes from a real run.
 *
 * Every `ts`, `tsx`, `gherkin`, `json` and `yaml` block under the guide must have `file=`. `scripts/doc-snippets.spec.ts` runs
 * the check in `pnpm test`; `pnpm docs:snippets` runs it alone, and `pnpm docs:snippets --write` rewrites the blocks.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Languages whose blocks must name a file. Shell and text blocks are commands and output, and may stand alone. */
export const FILE_REQUIRED_LANGUAGES: ReadonlySet<string> = new Set(["ts", "tsx", "gherkin", "json", "yaml"]);

/**
 * The blocks allowed to say `file=none`: `<page path under the guide>#<the block's title>`. A form an earlier chapter shows and
 * the finished project no longer has goes here, with its reason in the block. Keep it short: each entry is a block a spec
 * cannot check.
 */
export const FILE_NONE_ALLOWED: readonly string[] = [];

/** Where a command's output is kept, from the repository root. */
export const OUTPUT_DIR = "examples/cafe-guide/outputs";

export interface Fence {
  /** The page, from the guide folder, with `/`. */
  readonly page: string;
  /** The line of the opening fence, from 1. */
  readonly line: number;
  readonly language: string;
  readonly meta: Readonly<Record<string, string>>;
  /** The fence's own indentation (a block inside a tab or a list item), which the body lines carry too. */
  readonly indent: string;
  /** The lines between the fences, without the fence's indentation. */
  readonly body: readonly string[];
  /** The index of the opening fence's line in the page's lines (from 0), and of the closing one. */
  readonly open: number;
  readonly close: number;
}

export interface Problem {
  readonly page: string;
  readonly line: number;
  readonly message: string;
}

export interface Region {
  readonly name: string;
  /** The lines of the region, markers of nested regions left out, dedented. */
  readonly lines: readonly string[];
}

export interface RegionTable {
  readonly regions: ReadonlyMap<string, Region>;
  readonly lines: readonly string[];
  readonly problems: readonly string[];
}

const REGION_START = /^\s*(?:\/\/|#)\s*#region\s+([A-Za-z0-9_-]+)\s*$/u;
const REGION_END = /^\s*(?:\/\/|#)\s*#endregion(?:\s+[A-Za-z0-9_-]+)?\s*$/u;
const isMarker = (line: string): boolean => REGION_START.test(line) || REGION_END.test(line);

const FENCE = /^(\s*)(`{3,}|~{3,})\s*(.*)$/u;
const META = /([A-Za-z][A-Za-z0-9_-]*)=("[^"]*"|\S+)/gu;

/** `key=value` and `key="a value"` pairs of a fence's info string. */
export function parseMeta(info: string): Readonly<Record<string, string>> {
  const meta: Record<string, string> = {};
  for (const [, key, raw] of info.matchAll(META)) {
    if (key !== undefined && raw !== undefined) {
      meta[key] = raw.startsWith('"') ? raw.slice(1, -1) : raw;
    }
  }
  return meta;
}

/** The fenced blocks of a Markdown page. A fence closes on a line of the same character, at least as long. */
export function parseFences(page: string, text: string): Fence[] {
  const lines = text.replace(/\r\n/gu, "\n").split("\n");
  const fences: Fence[] = [];
  for (let at = 0; at < lines.length; at += 1) {
    const opening = FENCE.exec(lines[at] ?? "");
    if (!opening) continue;
    const [, indent = "", ticks = "```", info = ""] = opening;
    let close = -1;
    for (let next = at + 1; next < lines.length; next += 1) {
      const closing = FENCE.exec(lines[next] ?? "");
      if (closing && closing[2]?.[0] === ticks[0] && (closing[2]?.length ?? 0) >= ticks.length && (closing[3] ?? "").trim() === "") {
        close = next;
        break;
      }
    }
    if (close === -1) break;
    fences.push({
      page,
      line: at + 1,
      language: info.trim().split(/\s+/u)[0] ?? "",
      meta: parseMeta(info),
      indent,
      body: lines.slice(at + 1, close).map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)),
      open: at,
      close,
    });
    at = close;
  }
  return fences;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** Removes the indentation every non-blank line has in common. */
export function dedent(lines: readonly string[]): string[] {
  const widths = lines.filter((line) => line.trim() !== "").map(indentOf);
  const common = widths.length === 0 ? 0 : Math.min(...widths);
  return lines.map((line) => (line.trim() === "" ? "" : line.slice(common)));
}

/** The regions of a file, by name. Unbalanced markers and a name used twice are problems. */
export function readRegions(text: string): RegionTable {
  const lines = text.replace(/\r\n/gu, "\n").split("\n");
  const problems: string[] = [];
  const open: { name: string; start: number }[] = [];
  const found = new Map<string, { start: number; end: number }>();
  lines.forEach((line, index) => {
    const start = REGION_START.exec(line);
    if (start?.[1] !== undefined) {
      if (found.has(start[1]) || open.some((entry) => entry.name === start[1])) {
        problems.push(`region "${start[1]}" is declared twice (line ${index + 1})`);
      }
      open.push({ name: start[1], start: index });
      return;
    }
    if (REGION_END.test(line)) {
      const entry = open.pop();
      if (entry === undefined) {
        problems.push(`#endregion on line ${index + 1} closes nothing`);
      } else if (!found.has(entry.name)) {
        found.set(entry.name, { start: entry.start, end: index });
      }
    }
  });
  for (const entry of open) {
    problems.push(`region "${entry.name}" (line ${entry.start + 1}) is never closed`);
  }
  const regions = new Map<string, Region>();
  for (const [name, { start, end }] of found) {
    regions.set(name, { name, lines: dedent(lines.slice(start + 1, end).filter((line) => !isMarker(line))) });
  }
  return { regions, lines, problems };
}

/** The whole file, without the lines that only mark a region. */
export function withoutMarkers(text: string): string[] {
  return text
    .replace(/\r\n/gu, "\n")
    .split("\n")
    .filter((line) => !isMarker(line));
}

const trimEnd = (lines: readonly string[]): string[] => {
  const kept = lines.map((line) => line.replace(/\s+$/u, ""));
  while (kept.length > 0 && kept[kept.length - 1] === "") kept.pop();
  while (kept.length > 0 && kept[0] === "") kept.shift();
  return kept;
};

export interface Source {
  /** What the block should say, or why it cannot be known. */
  readonly lines?: readonly string[];
  readonly problem?: string;
}

/** What a fence's `file`, `region` and `output` say its block shows. `undefined` for a block that names nothing. */
export function sourceOf(fence: Fence, repoRoot: string, cache: Map<string, string | undefined> = new Map()): Source | undefined {
  const read = (path: string): string | undefined => {
    if (!cache.has(path)) {
      const absolute = join(repoRoot, path);
      cache.set(path, existsSync(absolute) && statSync(absolute).isFile() ? readFileSync(absolute, "utf8") : undefined);
    }
    return cache.get(path);
  };
  const { file, region, output } = fence.meta;
  if (output !== undefined) {
    const text = read(`${OUTPUT_DIR}/${output}.txt`);
    return text === undefined ? { problem: `output=${output}: ${OUTPUT_DIR}/${output}.txt does not exist` } : { lines: text.replace(/\r\n/gu, "\n").split("\n") };
  }
  if (file === undefined || file === "none") return undefined;
  const text = read(file);
  if (text === undefined) return { problem: `file=${file} does not exist` };
  if (region === undefined) return { lines: withoutMarkers(text) };
  const table = readRegions(text);
  const found = table.regions.get(region);
  if (found === undefined) return { problem: `${file} has no region "${region}"` };
  return { lines: found.lines };
}

export interface CheckOptions {
  readonly repoRoot: string;
  /** The folder of the guide's pages, absolute. */
  readonly guideDir: string;
  /** Only these pages of the folder, by their path from it. A how-to page that opts into the check is listed here. */
  readonly pages?: readonly string[];
  /** Rewrite a block that differs from its source instead of reporting it. */
  readonly write?: boolean;
  readonly fileNoneAllowed?: readonly string[];
}

export interface CheckResult {
  readonly problems: readonly Problem[];
  readonly pages: number;
  readonly blocks: number;
  /** The blocks checked against a file. */
  readonly checked: number;
  /** The pages rewritten under `write`. */
  readonly rewritten: readonly string[];
}

function* markdownFiles(dir: string): Generator<string> {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* markdownFiles(path);
    else if (/\.mdx?$/u.test(name)) yield path;
  }
}

/** Checks every block of every page under `guideDir`; with `write`, rewrites the ones that differ. */
export function checkGuide(options: CheckOptions): CheckResult {
  const { repoRoot, guideDir, pages: only, write = false, fileNoneAllowed = FILE_NONE_ALLOWED } = options;
  const problems: Problem[] = [];
  const rewritten: string[] = [];
  const cache = new Map<string, string | undefined>();
  let pages = 0;
  let blocks = 0;
  let checked = 0;
  for (const path of markdownFiles(guideDir)) {
    pages += 1;
    const page = relative(guideDir, path).split(sep).join("/");
    if (only !== undefined && !only.includes(page)) continue;
    const original = readFileSync(path, "utf8");
    const lines = original.replace(/\r\n/gu, "\n").split("\n");
    const fences = parseFences(page, original);
    const edits: { fence: Fence; lines: readonly string[] }[] = [];
    for (const fence of fences) {
      blocks += 1;
      const problem = (message: string): void => {
        problems.push({ page, line: fence.line, message });
      };
      const { file, reason, title } = fence.meta;
      const mustName = FILE_REQUIRED_LANGUAGES.has(fence.language);
      if (file === "none") {
        if (reason === undefined || reason.trim() === "") problem('file=none needs a reason="..."');
        if (!fileNoneAllowed.includes(`${page}#${title ?? ""}`)) {
          problem(`file=none is not allowed here: add "${page}#${title ?? ""}" to FILE_NONE_ALLOWED in scripts/doc-snippets.ts, or show a file`);
        }
        continue;
      }
      if (file === undefined && fence.meta.output === undefined) {
        if (mustName) problem(`a ${fence.language} block under the guide needs file=<path> (and region=<name>), or file=none with a reason`);
        continue;
      }
      const source = sourceOf(fence, repoRoot, cache);
      if (source === undefined) continue;
      if (source.problem !== undefined) {
        problem(source.problem);
        continue;
      }
      checked += 1;
      const expected = trimEnd(source.lines ?? []);
      if (expected.length === 0) {
        problem("the file or region it shows is empty");
        continue;
      }
      const actual = trimEnd(fence.body);
      if (actual.join("\n") !== expected.join("\n")) {
        if (write) edits.push({ fence, lines: expected });
        else problem(`the block differs from ${fence.meta.output !== undefined ? `${OUTPUT_DIR}/${fence.meta.output}.txt` : `${file}${fence.meta.region !== undefined ? ` (region ${fence.meta.region})` : ""}`}: run "pnpm docs:snippets --write"`);
      }
    }
    if (write && edits.length > 0) {
      // From the bottom up, so the indexes of the fences above stay right.
      for (const { fence, lines: replacement } of [...edits].reverse()) {
        lines.splice(
          fence.open + 1,
          fence.close - fence.open - 1,
          ...replacement.map((line) => (line === "" ? "" : `${fence.indent}${line}`))
        );
      }
      writeFileSync(path, lines.join("\n"));
      rewritten.push(page);
    }
  }
  return { problems, pages, blocks, checked, rewritten };
}

/** Every `.ts`, `.feature`, `.yml`, `.yaml` and `.json` file under a folder that carries region markers, and what is wrong with them. */
export function checkRegionFiles(repoRoot: string, folder: string): { file: string; problems: string[] }[] {
  const failures: { file: string; problems: string[] }[] = [];
  const walk = function* (dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "reports" || name === "test-results") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) yield* walk(path);
      else if (/\.(?:[cm]?[jt]s|feature|ya?ml)$/u.test(name)) yield path;
    }
  };
  for (const path of walk(join(repoRoot, folder))) {
    const table = readRegions(readFileSync(path, "utf8"));
    if (table.problems.length > 0) failures.push({ file: relative(repoRoot, path).split(sep).join("/"), problems: [...table.problems] });
  }
  return failures;
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..");
export const GUIDE_DIR = join(repoRoot, "documentation", "website", "docs", "guide");

/**
 * Pages outside the guide whose code is the code of an example project, checked the way the guide is: every `ts`, `gherkin`
 * and `json` block names the file (and region) it shows. Paths are from the docs folder. `scripts/doc-snippets.spec.ts` checks
 * them; `pnpm docs:snippets` does too.
 */
export const DOCS_DIR = join(repoRoot, "documentation", "website", "docs");
export const CHECKED_PAGES: readonly string[] = [
  "how-to/assertions/domain-matchers.md",
  "how-to/assertions/see-what-a-step-asserted.md",
  "how-to/checking/check-the-environment.md",
  "how-to/ci-and-reporting/build-a-report.md",
  "how-to/ci-and-reporting/fold-passed-scenarios.md",
  "how-to/ci-and-reporting/github-actions.md",
  "how-to/ci-and-reporting/listen-to-events.md",
  "how-to/ci-and-reporting/messages-stream.md",
  "how-to/http-and-apis/technical-http-steps.md",
  "how-to/running/jest.md",
  "how-to/running/playwright.md",
  "how-to/running/playwright-browser.md",
  "how-to/running/playwright-reports.md",
  "how-to/running/quarantine-a-scenario.md",
  "how-to/running/select-what-runs.md",
  "how-to/running/standalone.md",
  "how-to/running/test-kinds.md",
  "how-to/running/vitest.md",
  "migrating/coming-from-karate.md",
  "reference/api/injection.md",
];

/**
 * The landing page's code: its three panes are an MDX file that `src/pages/index.js` imports, so they are fences with `file=`
 * and `output=` like the guide's and are checked the same way. Paths are from the site's `src` folder.
 */
export const SITE_SRC_DIR = join(repoRoot, "documentation", "website", "src");
export const LANDING_PAGES: readonly string[] = ["components/landing/panes.mdx"];

/** The blocks of those pages that show code no example has: the page's path from the docs folder, `#`, the block's title. */
export const CHECKED_FILE_NONE_ALLOWED: readonly string[] = [
  "how-to/assertions/domain-matchers.md#src/steps/menu.steps.ts",
  "how-to/assertions/domain-matchers.md#src/steps/orders.steps.ts",
  "how-to/assertions/see-what-a-step-asserted.md#",
  "how-to/ci-and-reporting/fold-passed-scenarios.md#.github/workflows/features.yml",
  "how-to/ci-and-reporting/fold-passed-scenarios.md#.gitlab-ci.yml",
  "how-to/ci-and-reporting/fold-passed-scenarios.md#azure-pipelines.yml",
  "how-to/ci-and-reporting/fold-passed-scenarios.md#autometa.config.ts",
  "how-to/http-and-apis/technical-http-steps.md#a feature of your own",
  "how-to/running/jest.md#autometa.config.ts",
  "how-to/running/playwright.md#autometa.config.ts",
  "how-to/running/playwright-browser.md#src/suite.ts",
  "how-to/running/playwright-browser.md#src/groups/board/node.ts",
  "how-to/running/playwright-browser.md#src/groups/board/board.steps.ts",
  "how-to/running/playwright-browser.md#src/groups/orders/orders.steps.ts",
  "how-to/running/playwright-reports.md#features/orders.feature",
  "how-to/running/playwright-reports.md#playwright.config.ts",
  "how-to/running/vitest.md#autometa.config.ts",
  "migrating/coming-from-karate.md#orders.feature (Karate)",
  "migrating/coming-from-karate.md#src/suite.ts",
];

function main(argv: readonly string[]): number {
  const write = argv.includes("--write");
  const result = checkGuide({ repoRoot, guideDir: GUIDE_DIR, write });
  const howTo = checkGuide({ repoRoot, guideDir: DOCS_DIR, pages: CHECKED_PAGES, write, fileNoneAllowed: CHECKED_FILE_NONE_ALLOWED });
  const landing = checkGuide({ repoRoot, guideDir: SITE_SRC_DIR, pages: LANDING_PAGES, write });
  for (const problem of landing.problems) {
    console.error(`src/${problem.page}:${problem.line}: ${problem.message}`);
  }
  for (const page of landing.rewritten) {
    console.log(`rewrote src/${page}`);
  }
  for (const problem of result.problems) {
    console.error(`docs/guide/${problem.page}:${problem.line}: ${problem.message}`);
  }
  for (const problem of howTo.problems) {
    console.error(`docs/${problem.page}:${problem.line}: ${problem.message}`);
  }
  for (const page of result.rewritten) {
    console.log(`rewrote docs/guide/${page}`);
  }
  for (const page of howTo.rewritten) {
    console.log(`rewrote docs/${page}`);
  }
  console.log(`${result.pages} guide pages, ${result.blocks} blocks, ${result.checked} checked against the example.`);
  console.log(`${CHECKED_PAGES.length} other pages, ${howTo.blocks} blocks, ${howTo.checked} checked against the example.`);
  console.log(`${LANDING_PAGES.length} landing file, ${landing.blocks} blocks, ${landing.checked} checked against the example.`);
  return result.problems.length === 0 && howTo.problems.length === 0 && landing.problems.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
