import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

/**
 * The example on `reference/technical/statuses.md` is the real thing: the files on the page are written to disk as they appear
 * there, run with the standalone runtime, and what is printed must be the output block on the page (durations aside).
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = resolve(packageDir, "../../documentation/website/docs");
/** Windows can check files out with `\r\n`; the blocks are compared with `\n`. */
const page = readFileSync(join(docsDir, "reference/technical/statuses.md"), "utf8").replace(/\r\n/gu, "\n");

const scratch = join(packageDir, ".conformance", "statuses-docs");
const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_CACHE_DIR",
];

/**
 * Durations differ from run to run, and so do the frames and code excerpts under an error: they name the monorepo's own
 * files, so a frame line and the count of hidden frames are compared as a placeholder.
 */
const isStackNoise = (line: string): boolean =>
  /^\s*at /u.test(line) || /^\s*>?\s*\d+ \|/u.test(line) || /^\s*\|\s*\^*\s*$/u.test(line) || /^\s*… \d+ more$/u.test(line);

const normalise = (text: string): string[] =>
  text
    .split("\n")
    .map((line) =>
      line
        .replace(/ \(\d+(\.\d+)? (ms|s)\)/gu, " (<t>)")
        .replace(/Duration: \d+(\.\d+)? (ms|s)/u, "Duration: <t>")
        .replace(/^(\s+)\S+:\d+:\d+$/u, "$1<frame>")
        .replace(/^(\s+)\d+ frames? inside Autometa hidden/u, "$1<n> frames inside Autometa hidden")
        .trimEnd()
    )
    .filter((line) => !isStackNoise(line));

describe("reference/technical/statuses.md", () => {
  const saved: Record<string, string | undefined> = {};
  let root = "";
  let printed: string[] = [];

  beforeAll(() => {
    mkdirSync(scratch, { recursive: true });
    root = mkdtempSync(join(scratch, "page-"));
    for (const match of page.matchAll(/```\w+ title="([^"]+)"\n([\s\S]*?)\n```/gu)) {
      const title = match[1] as string;
      // Only the files of the project: a title that is a command (`autometa run --standalone`) or a listener is not one.
      if (title === "autometa.config.ts" || title.startsWith("src/features/") || title === "src/suite.ts") {
        const target = join(root, ...title.split("/"));
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, `${match[2]}\n`, "utf8");
      }
    }
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  beforeEach(() => {
    for (const key of environmentKeys) {
      saved[key] = process.env[key];
      delete process.env[key];
    }
    process.env.AUTOMETA_CACHE_DIR = join(root, ".cache");
    printed = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      printed.push(stripVTControlCharacters(args.map(String).join(" ")));
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("prints, for its example project, what the page says it prints", async () => {
    const start = page.indexOf('```text title="autometa run --standalone"\n');
    expect(start, "the output block is on the page").toBeGreaterThan(-1);
    const from = start + '```text title="autometa run --standalone"\n'.length;
    const documented = page.slice(from, page.indexOf("\n```", from));

    const summary = await runFeatures({ cwd: root, mode: "standalone" });

    expect(summary.success).toBe(false);
    expect([summary.total, summary.passed, summary.failed, summary.inconclusive]).toEqual([2, 1, 0, 1]);
    expect(normalise(printed.flatMap((entry) => entry.split("\n")).join("\n"))).toEqual(normalise(documented));
  }, 60_000);
});
