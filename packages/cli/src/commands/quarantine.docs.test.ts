import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parseQuarantine } from "@autometa/project/pure";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { verifyProject } from "./verify";

/**
 * The quarantine reference's examples are the real thing: the example file parses with no finding, and the feature
 * and the file of "An outline, with the rows picked out" are written to disk as they appear there, with the project's
 * own config and steps, and `verify` must print what the page shows (the revision and the timings change from run to run,
 * so both sides are normalised before they are compared).
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const page = readFileSync(resolve(packageDir, "../../documentation/website/docs/reference/technical/quarantine.md"), "utf8").replace(/\r\n/gu, "\n");

/** The part of the page under `heading`, up to the next heading of the same or a higher level. */
const section = (heading: string): string => {
  const level = heading.match(/^#+/u)?.[0].length ?? 2;
  const start = page.indexOf(`\n${heading}\n`);
  if (start === -1) throw new Error(`section not found: ${heading}`);
  const next = new RegExp(`\\n#{1,${level}} `, "u").exec(page.slice(start + 1));
  return page.slice(start, next === null ? undefined : start + 1 + next.index);
};

/** The `title="..."` code blocks of a piece of Markdown, in order. */
const filesIn = (markdown: string): [string, string][] =>
  Array.from(markdown.matchAll(/```\w+ title="([^"]+)"\n([\s\S]*?)\n```/gu), (match): [string, string] => [match[1] as string, `${match[2]}\n`]);

const STAGE_ROW = /^ {2}(?:parse|resolve|bind) /u;
const normalise = (text: string): string =>
  text
    .split("\n")
    .map((line) => (STAGE_ROW.test(line) ? line.trim().replace(/\s+/gu, " ").replace(/\d+ ms/u, "<ms>") : line))
    .join("\n")
    .replace(/^rev [0-9a-f]+$/gmu, "rev <rev>");

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps/*.steps.ts"] } },
});
`;
const SUITE = `import { defineSuite } from "@autometa/suite-tree";

export const root = defineSuite({});
export const { Given, When, Then } = root;
`;
const STEPS = `import { Given } from "./suite";

Given("a card", () => {});
Given("a {word} method", () => {});
`;

const scratch = join(packageDir, ".conformance", "quarantine-docs");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  base = mkdtempSync(join(scratch, "page-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

describe("the quarantine reference's examples are the real thing", () => {
  it("accepts the example file", () => {
    const [[, text]] = filesIn(section("## The file"));
    const parsed = parseQuarantine(text as string, { today: "2026-12-13" });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.entries).toHaveLength(3);
  });

  it("prints what the page shows for the outline example, whose five entries give an expired one and one that names nothing", async () => {
    const worked = section("### An outline, with the rows picked out");
    const files: [string, string][] = [
      ["autometa.config.ts", CONFIG],
      ["steps/suite.ts", SUITE],
      ["steps/pay.steps.ts", STEPS],
      ...filesIn(worked),
    ];
    const root = join(base, "worked");
    for (const [path, content] of files) {
      const target = join(root, ...path.split("/"));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    const env = { ...process.env };
    for (const key of ["AUTOMETA_ENVIRONMENT", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_CONFIG"]) delete env[key];

    const run = await verifyProject({ cwd: root, env });
    const open = worked.indexOf("```text\n", worked.indexOf("pnpm exec autometa verify")) + "```text\n".length;
    const shown = worked.slice(open, worked.indexOf("\n```", open) + 1);
    expect(normalise(run.text)).toBe(normalise(shown));
    expect(run.report.exitCode).toBe(4);
    expect(run.report.diagnostics.map((entry) => [entry.code, entry.details?.entry])).toEqual([
      ["AM7002", 4],
      ["AM7003", 3],
    ]);
  }, 60_000);
});
