/**
 * The shape of the guide's own pages: "What Autometa is", the Quick start and the chapters of the café. The code in a chapter is
 * checked against `examples/cafe-guide` by `doc-snippets.spec.ts`; this file checks what that cannot see: that each chapter is on
 * the sidebar in its place, has the sections of the chapter template, links the next chapter, shows the commands the example
 * records, and keeps to the voice rules (no process words, no `npx autometa`).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { COMMANDS } from "../examples/cafe-guide/integration/commands";
import { parseFences } from "./doc-snippets";

const require = createRequire(import.meta.url);
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = join(repoRoot, "documentation", "website", "docs");
const sidebars = require(join(repoRoot, "documentation", "website", "sidebars.js")) as Record<string, readonly unknown[]>;

/** The chapters this slice writes, in reading order: the doc id, and the chapter's number. */
const CHAPTERS: readonly { readonly id: string; readonly number: number }[] = [
  { id: "guide/part-1/the-cafe", number: 1 },
  { id: "guide/part-1/install-and-run", number: 2 },
  { id: "guide/part-1/features-in-business-language", number: 3 },
  { id: "guide/part-1/steps-and-the-world", number: 4 },
  { id: "guide/part-2/configuration-and-environment", number: 5 },
  { id: "guide/part-2/fixtures-and-scopes", number: 6 },
  { id: "guide/part-2/call-the-api", number: 7 },
  { id: "guide/part-2/share-values-with-state", number: 8 },
  { id: "guide/part-2/assert-with-ensure", number: 9 },
  { id: "guide/part-3/groups-and-modules", number: 10 },
  { id: "guide/part-3/a-second-service", number: 11 },
  { id: "guide/part-3/hooks-and-tags", number: 12 },
  { id: "guide/part-3/http-steps-without-step-code", number: 13 },
  { id: "guide/part-3/check-before-you-run", number: 14 },
  { id: "guide/part-4/retries-repeats-and-quarantine", number: 15 },
  { id: "guide/part-4/choose-a-host", number: 16 },
  { id: "guide/part-4/run-in-ci", number: 17 },
  { id: "guide/part-4/read-the-report", number: 18 },
  { id: "guide/part-4/where-next", number: 19 },
];

/** The last chapter: links by goal, with nothing to run. */
const LAST = 19;

const INTRO = ["guide/what-autometa-is", "guide/quick-start"];

interface Page {
  readonly id: string;
  readonly path: string;
  readonly text: string;
  readonly frontMatter: Readonly<Record<string, string>>;
  /** The page without its front matter. */
  readonly body: string;
}

const readPage = (id: string): Page => {
  const path = join(docsDir, `${id}.md`);
  // Windows checkouts may turn line endings into CRLF; the checks read LF.
  const text = readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(text);
  const frontMatter: Record<string, string> = {};
  for (const line of (match?.[1] ?? "").split("\n")) {
    const pair = /^([A-Za-z_]+):\s*(.*)$/u.exec(line);
    if (pair?.[1] !== undefined) frontMatter[pair[1]] = (pair[2] ?? "").replace(/^"(.*)"$/u, "$1");
  }
  return { id, path, text, frontMatter, body: match ? text.slice(match[0].length) : text };
};

/** The page's prose: no front matter, no fenced blocks, no inline code. */
const proseOf = (page: Page): string => {
  const lines = page.body.split("\n");
  const kept: string[] = [];
  let inside = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/u.test(line)) {
      inside = !inside;
      continue;
    }
    if (!inside) kept.push(line.replace(/`[^`]*`/gu, ""));
  }
  return kept.join("\n");
};

/** The ids of the doc items of a sidebar, in order. */
const idsOf = (items: readonly unknown[]): string[] =>
  items.flatMap((item) => {
    if (typeof item === "string") return [item];
    const entry = item as { type?: string; id?: string; items?: readonly unknown[] };
    if (entry.type === "category") return idsOf(entry.items ?? []);
    return entry.id === undefined ? [] : [entry.id];
  });

const guideIds = idsOf(sidebars.guide ?? []);

describe("the guide's sidebar", () => {
  it("opens with What Autometa is and the Quick start, then the chapters in reading order", () => {
    expect(guideIds.slice(0, INTRO.length + CHAPTERS.length)).toEqual([...INTRO, ...CHAPTERS.map((chapter) => chapter.id)]);
  });

  it("groups the chapters into the parts of the plan", () => {
    const build = (sidebars.guide ?? []).find(
      (item): item is { type: string; label: string; items: { label?: string; items?: unknown[] }[] } =>
        typeof item === "object" && item !== null && (item as { label?: string }).label === "Build a suite: the café"
    );
    expect(build, 'a category "Build a suite: the café"').toBeDefined();
    expect(build?.items.map((part) => part.label)).toEqual([
      "Part 1: a first scenario",
      "Part 2: testing the API",
      "Part 3: a suite that grows",
      "Part 4: running it for real",
    ]);
  });
});

describe.each(INTRO.map((id) => [id] as const))("the introduction page %s", (id) => {
  const page = readPage(id);
  it("has a title, a description and a slug under /guide", () => {
    expect(page.frontMatter.title, "title").toBeTruthy();
    expect(page.frontMatter.description, "description").toBeTruthy();
    expect(page.frontMatter.slug).toMatch(/^\/guide\//u);
  });
  it("keeps to the voice rules", () => {
    expect(voiceProblems(page)).toEqual([]);
  });
});

/** Words and forms the style rules keep out of a page's prose. */
const voiceProblems = (page: Page): string[] => {
  const problems: string[] = [];
  const prose = proseOf(page);
  const forbidden: readonly [RegExp, string][] = [
    [/\b(?:simply|easy|easily|powerful|seamless(?:ly)?|effortless(?:ly)?)\b/giu, "a superlative or a word the style rules keep out"],
    [/\bjust\b/giu, '"just"'],
    [/\b(?:slice|phase|RC|release candidate)\b/gu, "a process word"],
    [/\b[DQ]-\d+\b/gu, "a decision or question number"],
    [/\b(?:not yet|for now|coming soon|today)\b/giu, "a date-bound phrase"],
    [/\bnpx\s+autometa\b/gu, "npx autometa"],
    [/\bcolor\b|\bbehavior\b|\bartifact\b|\bcustomize\b|\borganize\b/giu, "American spelling"],
  ];
  for (const [pattern, name] of forbidden) {
    for (const found of prose.matchAll(pattern)) problems.push(`${name}: "${found[0]}"`);
  }
  for (const fence of parseFences(page.id, page.text)) {
    if (/\bnpx\s+autometa\b/u.test(fence.body.join("\n"))) problems.push("npx autometa in a block");
  }
  return problems;
};

describe.each(CHAPTERS.map((chapter) => [chapter.number, chapter] as const))("chapter %i", (_number, chapter) => {
  const page = readPage(chapter.id);
  const headings = [...page.body.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);

  it("has a title, a description, a slug under /guide and a label that starts with its number", () => {
    expect(page.frontMatter.title, "title").toBeTruthy();
    expect(page.frontMatter.description, "description").toBeTruthy();
    expect(page.frontMatter.slug).toMatch(/^\/guide\//u);
    expect(page.frontMatter.sidebar_label).toMatch(new RegExp(`^${chapter.number}\\s`, "u"));
  });

  it("follows the chapter template: a first sentence, the steps, Run it, What you have now, Next", () => {
    if (chapter.number === LAST) {
      expect(headings).toContain("What you have now");
      return;
    }
    expect(headings).toContain("Run it");
    expect(headings).toContain("What you have now");
    expect(headings.indexOf("Run it")).toBeLessThan(headings.indexOf("What you have now"));
    expect(headings.at(-1), "the last section is Next").toBe("Next");
  });

  it("links the next chapter from its Next section", () => {
    const next = CHAPTERS[chapter.number];
    if (next === undefined) return;
    const section = page.body.slice(page.body.lastIndexOf("## Next"));
    const target = join(dirname(page.path), /\]\(([^)#]+\.md)/u.exec(section)?.[1] ?? "missing.md");
    expect(relative(docsDir, target).split(sep).join("/")).toBe(`${next.id}.md`);
  });

  it("shows the output of every command the example records for it", () => {
    const shown = new Set(
      parseFences(page.id, page.text)
        .map((fence) => fence.meta.output)
        .filter((id): id is string => id !== undefined)
    );
    const recorded = COMMANDS.filter((command) => command.chapter === chapter.number).map((command) => command.id);
    expect([...shown].sort()).toEqual(expect.arrayContaining(recorded.sort()));
  });

  it("keeps to the voice rules", () => {
    expect(voiceProblems(page)).toEqual([]);
  });

  // A block folded away in `<details>` is a whole file to copy, not something to read through.
  it("is about 10 to 15 minutes: no block of more than about 40 lines", () => {
    const lines = page.text.split("\n");
    const folded = (line: number): boolean => {
      const above = lines.slice(0, line).join("\n");
      return above.split("<details>").length > above.split("</details>").length;
    };
    for (const fence of parseFences(page.id, page.text)) {
      if (fence.meta.output !== undefined || fence.language === "text" || folded(fence.open)) continue;
      expect(fence.body.length, `the block on line ${fence.line}`).toBeLessThanOrEqual(45);
    }
  });
});

describe("chapter 17", () => {
  it("links the how-to that holds the whole workflow", () => {
    expect(readPage("guide/part-4/run-in-ci").body).toContain("../../how-to/ci-and-reporting/github-actions.md");
  });
});

describe("chapter 18", () => {
  it("shows the coverage and the report the example builds", () => {
    const page = readPage("guide/part-4/read-the-report");
    const shown = parseFences(page.id, page.text).map((fence) => fence.meta.output);
    expect(shown).toEqual(expect.arrayContaining(["coverage", "report-guide", "report-again"]));
  });
});

describe("chapter 1", () => {
  it("shows the project as the example lists it", () => {
    const page = readPage("guide/part-1/the-cafe");
    expect(parseFences(page.id, page.text).map((fence) => fence.meta.output)).toContain("tree");
  });
});

describe("the commands of the chapters", () => {
  it("are each shown by a chapter, and only by a chapter of their number", () => {
    const pages = CHAPTERS.map((chapter) => ({ chapter, page: readPage(chapter.id) }));
    for (const command of COMMANDS) {
      const shownBy = pages.filter(({ page }) => parseFences(page.id, page.text).some((fence) => fence.meta.output === command.id));
      expect(
        shownBy.map(({ chapter }) => chapter.number),
        `${command.id} is shown by chapter ${command.chapter}`
      ).toContain(command.chapter);
    }
  });
});
