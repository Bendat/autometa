import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { runFeatures } from "./run";

/**
 * "Logging from a step" on `getting-started/authoring.md` is the real thing: the suite and the feature on the page are
 * written to disk as they appear there, run with the standalone runtime, and what is printed must be the output block on
 * the page (durations aside). It also runs the page's second claim: with `AUTOMETA_CONSOLE=inherit` the console is not
 * captured, so `placed order 201` is written at the moment it is made and is no entry.
 */
const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = resolve(packageDir, "../../documentation/website/docs");
/** Windows can check files out with `\r\n`; the blocks are compared with `\n`. */
const wholePage = readFileSync(join(docsDir, "getting-started/authoring.md"), "utf8").replace(/\r\n/gu, "\n");
const sectionStart = wholePage.indexOf("\n## Logging from a step\n");
const sectionEnd = wholePage.indexOf("\n## ", sectionStart + 1);
const page = wholePage.slice(sectionStart, sectionEnd);

const scratch = join(packageDir, ".conformance", "logging-docs");
const environmentKeys = [
  "AUTOMETA_MANIFEST",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_TAGS",
  "CUCUMBER_FILTER_TAGS",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_PREFLIGHT",
  "AUTOMETA_CACHE_DIR",
  "AUTOMETA_CONSOLE",
];

/** Durations differ from run to run, and so do the frames and code excerpts under an error: they name this checkout's files. */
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

describe("getting-started/authoring.md: Logging from a step", () => {
  const saved: Record<string, string | undefined> = {};
  let root = "";
  let printed: string[] = [];
  let written: string[] = [];

  beforeAll(() => {
    mkdirSync(scratch, { recursive: true });
    root = mkdtempSync(join(scratch, "page-"));
    writeFileSync(
      join(root, "autometa.config.ts"),
      `import { defineConfig } from "@autometa/autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["src/features"], steps: ["src/suite.ts"] },
  },
});
`,
      "utf8"
    );
    for (const match of page.matchAll(/```\w+ title="([^"]+)"\n([\s\S]*?)\n```/gu)) {
      const title = match[1] as string;
      if (title === "src/suite.ts" || title.startsWith("src/features/")) {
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
    written = [];
    // The runtime's report is written with `console.log`, and so is the step's `console.log` when it is not captured:
    // the report is told apart by the step's own text.
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      const line = stripVTControlCharacters(args.map(String).join(" "));
      printed.push(line);
      if (line === "placed order 201") {
        written.push(line);
      }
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

  const documentedOutput = (): string => {
    const open = '```text title="autometa run --standalone"\n';
    const start = page.indexOf(open);
    expect(start, "the output block is on the page").toBeGreaterThan(-1);
    const from = start + open.length;
    return page.slice(from, page.indexOf("\n```", from));
  };

  it("prints, for its example project, what the page says it prints", async () => {
    const summary = await runFeatures({ cwd: root, mode: "standalone" });

    expect([summary.total, summary.passed, summary.failed]).toEqual([2, 1, 1]);
    expect(normalise(printed.flatMap((entry) => entry.split("\n")).join("\n"))).toEqual(normalise(documentedOutput()));
    // The console was captured: it was written once, as an entry under its step, and not at the moment it was made.
    expect(written).toEqual([]);
  }, 60_000);

  it("writes the console at once, and prints no entry for it, with AUTOMETA_CONSOLE=inherit", async () => {
    process.env.AUTOMETA_CONSOLE = "inherit";

    await runFeatures({ cwd: root, mode: "standalone" });

    // Both scenarios' steps wrote it: one line each, before the report of the scenario they belong to.
    expect(written).toEqual(["placed order 201", "placed order 201"]);
    const report = printed.join("\n");
    expect(report).not.toContain("        placed order 201");
  }, 60_000);
});
