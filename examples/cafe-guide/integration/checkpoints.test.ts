/**
 * The guide, followed from an empty folder. For each chapter a clean folder is built from what the chapters up to it show and
 * nothing else: every code block that shows a whole file is saved under the path in its title, and every `pnpm add` links that
 * package from the workspace. Then the folder is type-checked, verified and run, as a reader at the end of that chapter would.
 *
 * - A block with `file=` and no `region` is a whole file. A block with a `region` is an excerpt, and the file the reader has at
 *   the end of its chapter has to hold it.
 * - `package.json` blocks are merged, as a reader adds a key to the file they have.
 * - Drafts (`integration/drafts/`) are files the reader writes and deletes again, so they are left out. The one exception is the
 *   `#groups/*` alias, which stays.
 * - `src/cafe-api/server.ts` is the system under test: chapter 2 tells the reader to copy it, and the guide never shows it.
 * - A file that changes from chapter to chapter is kept as it stands in `integration/stages/`, one file for each stage. Every
 *   line of a stage is a line of the finished file, so a stage cannot drift from it.
 */
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

import { dedent, parseFences, readRegions, withoutMarkers, type Fence } from "../../../scripts/doc-snippets";

const here = dirname(fileURLToPath(import.meta.url));
const example = join(here, "..");
const repoRoot = join(example, "..", "..");
const website = join(repoRoot, "documentation", "website");
const EXAMPLE_PREFIX = "examples/cafe-guide/";

/** The chapters of the café, in the order the sidebar gives them. */
const sidebars = createRequire(import.meta.url)(join(website, "sidebars.js")) as { guide: unknown[] };
const idsOf = (items: readonly unknown[]): string[] =>
  items.flatMap((item) => (typeof item === "string" ? [item] : idsOf((item as { items?: unknown[] }).items ?? [])));
const CHAPTERS = idsOf(sidebars.guide).filter((id) => id.startsWith("guide/part-"));

const text = (path: string): string => readFileSync(path, "utf8").replace(/\r\n/gu, "\n");
const stripped = (path: string): string => `${withoutMarkers(text(path)).join("\n").replace(/\n+$/u, "")}\n`;
const fencesOf = (id: string): Fence[] => parseFences(id, text(join(website, "docs", `${id}.md`)));

/** The path, inside the reader's project, of the file a block shows. */
const targetOf = (fence: Fence): string => {
  const title = fence.meta.title ?? "";
  expect(title, `${fence.page}.md:${fence.line} names its file in its title`).not.toBe("");
  return title;
};

const isDraft = (file: string): boolean => file.startsWith(`${EXAMPLE_PREFIX}integration/drafts/`);
const isAlias = (file: string): boolean => file === `${EXAMPLE_PREFIX}integration/drafts/imports.json`;

/** The blocks of a chapter that show a file of the example the reader keeps. The workflow runs in CI, not here. */
const fileBlocks = (id: string): { fence: Fence; file: string }[] =>
  fencesOf(id).flatMap((fence) => {
    const file = fence.meta.file;
    if (file === undefined || !file.startsWith(EXAMPLE_PREFIX) || (isDraft(file) && !isAlias(file))) return [];
    if ((fence.meta.title ?? "").startsWith(".github/")) return [];
    return [{ fence, file }];
  });

/** The packages the chapter's `pnpm add` lines name. */
const installed = (id: string): string[] =>
  fencesOf(id).flatMap((fence) =>
    fence.body.flatMap((line) => {
      const added = /^pnpm add (?:--save-dev|-D) (.+)$/u.exec(line.trim());
      return added?.[1]?.split(/\s+/u) ?? [];
    })
  );

const save = (project: string, path: string, content: string): void => {
  const target = join(project, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
};

const link = (project: string, name: string): void => {
  const source = join(example, "node_modules", name);
  expect(existsSync(source), `the example depends on ${name}, which a chapter installs`).toBe(true);
  const target = join(project, "node_modules", name);
  if (existsSync(target)) return;
  mkdirSync(dirname(target), { recursive: true });
  symlinkSync(realpathSync(source), target, "junction");
};

const folders: string[] = [];

/** A clean folder holding what the chapters up to and including `last` show. */
const build = (last: number): string => {
  // The real path: macOS keeps its temporary folder behind a link, and TypeScript resolves through it.
  const project = realpathSync(mkdtempSync(join(tmpdir(), "cafe-guide-")));
  folders.push(project);
  CHAPTERS.slice(0, last).forEach((id, index) => {
    for (const name of installed(id)) link(project, name);
    for (const { fence, file } of fileBlocks(id)) {
      if (fence.meta.region !== undefined) continue;
      const path = targetOf(fence);
      const content = stripped(join(repoRoot, file));
      if (path === "package.json") {
        const current = existsSync(join(project, path)) ? (JSON.parse(text(join(project, path))) as object) : {};
        save(project, path, `${JSON.stringify({ ...current, ...(JSON.parse(content) as object) }, null, 2)}\n`);
      } else {
        save(project, path, content);
      }
    }
    // Chapter 2: "copy `src/cafe-api/server.ts` from the example".
    if (index === 1) cpSync(join(example, "src", "cafe-api", "server.ts"), join(project, "src", "cafe-api", "server.ts"), { recursive: true });
  });
  return project;
};

const node = (args: readonly string[], cwd: string): Promise<{ code: number; output: string }> =>
  new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { NO_COLOR: "1" };
    for (const [key, value] of Object.entries(process.env)) {
      if (!/^(VITEST|AUTOMETA_|NODE_OPTIONS|NODE_ENV|FORCE_COLOR|NO_COLOR|CI$|GITHUB_ACTIONS$|CONTINUOUS_INTEGRATION$)/u.test(key)) env[key] = value;
    }
    execFile(process.execPath, [...args], { cwd, env, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, output: `${stdout}${stderr}` });
    });
  });

const checks = async (project: string): Promise<void> => {
  const bin = join(project, "node_modules", "@autometa", "autometa", "dist", "bin.cjs");
  for (const [name, args] of [
    ["tsc --noEmit", [join(project, "node_modules", "typescript", "bin", "tsc"), "--noEmit", "--skipLibCheck"]],
    ["autometa verify", [bin, "verify"]],
    ["autometa run", [bin, "run"]],
  ] as const) {
    const ran = await node(args, project);
    expect(ran.code, `${name}\n${ran.output}`).toBe(0);
  }
};

afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

describe("the guide, followed from an empty folder", () => {
  // Chapter 1 writes nothing to run.
  it.each(CHAPTERS.slice(1).map((id, index) => [index + 2, id] as const))("builds and runs at the end of chapter %i (%s)", async (number) => {
    await checks(build(number));
  });

  it.each(CHAPTERS.map((id, index) => [index + 1, id] as const))("chapter %i (%s): every excerpt is in a file the reader has", (number) => {
    const project = build(number);
    for (const { fence, file } of fileBlocks(CHAPTERS[number - 1] ?? "")) {
      const region = fence.meta.region;
      if (region === undefined) continue;
      const path = join(project, targetOf(fence));
      expect(existsSync(path), `${fence.page}.md:${fence.line}: ${targetOf(fence)} has been shown whole`).toBe(true);
      const lines = readRegions(text(join(repoRoot, file))).regions.get(region)?.lines ?? [];
      const flat = (block: readonly string[]): string => `\n${dedent(block).map((line) => line.trim()).filter((line) => line !== "").join("\n")}\n`;
      expect(flat(text(path).split("\n")), `${fence.page}.md:${fence.line}: region ${region}`).toContain(flat(lines));
    }
  });

  it("ends as the finished example, file for file", () => {
    const project = build(CHAPTERS.length);
    const NOT_THE_READERS = new Set(["node_modules", ".turbo", ".github", "outputs", "integration", ".scratch", "reports", "test-results", "load", "vitest.integration.config.ts", ".gitignore", "README.md", "package.json", "tsconfig.json"]);
    const files = (root: string, folder = root): string[] =>
      readdirSync(folder)
        .filter((name) => !NOT_THE_READERS.has(name))
        .flatMap((name) => (statSync(join(folder, name)).isDirectory() ? files(root, join(folder, name)) : [relative(root, join(folder, name)).split(sep).join("/")]))
        .sort();
    expect(files(project)).toEqual(files(example));
    for (const file of files(example)) {
      expect(text(join(project, file)), file).toBe(file === "src/cafe-api/server.ts" ? text(join(example, file)) : stripped(join(example, file)));
    }
    const imports = (path: string): unknown => (JSON.parse(text(path)) as { imports?: unknown }).imports;
    expect(imports(join(project, "package.json"))).toEqual(imports(join(example, "package.json")));
  });
});

/**
 * A stage is a file as it stands part of the way through. Each of its lines is a line of the finished file, in order, apart from
 * the lines that list names, which grow: imports, the root's exports and the config's step patterns.
 */
describe("the stages of the files that grow", () => {
  const stages = join(here, "stages");
  const found: string[] = [];
  const walk = (folder: string): void => {
    for (const name of existsSync(folder) ? readdirSync(folder) : []) {
      const path = join(folder, name);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(stages, path).split(sep).join("/"));
    }
  };
  walk(stages);

  const comparable = (content: string): string[] =>
    content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !/^(import |export const \{|steps: \[)/u.test(line));

  it.each(found)("%s says nothing the finished file does not", (stage) => {
    const final = comparable(stripped(join(example, stage.slice(stage.indexOf("/") + 1))));
    let at = 0;
    for (const line of comparable(text(join(stages, stage)))) {
      const next = final.indexOf(line, at);
      expect(next, `"${line}" is in the finished file, after the lines before it`).toBeGreaterThanOrEqual(0);
      at = next + 1;
    }
  });
});
