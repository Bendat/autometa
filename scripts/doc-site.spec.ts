/**
 * Every page under `documentation/website/docs/`: no internal wording or broken fences, no import of a name a package does
 * not export, no command or flag the CLIs do not have, and no environment variable read as a suite loads. See `doc-site.ts`.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, it } from "vitest";

import { createCliProgram } from "../packages/cli/src/index";
import { commandProblems, commandsOn, envProblems, exportedNames, importProblems, processProblems, type Found } from "./doc-site";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = join(repoRoot, "documentation", "website", "docs");

type Rule = "wording" | "imports" | "commands" | "env";

interface Exemption {
  /** The page, from the docs folder, without its extension. */
  readonly page: string;
  readonly rule: Rule;
  /** Part of the problem's message. */
  readonly match: string;
  /** Why the page is right to say it. */
  readonly reason: string;
}

/** Deliberate examples only. An entry that no longer matches anything fails the spec, so the list cannot rot. */
const EXEMPT: readonly Exemption[] = [
  {
    page: "reference/technical/cli",
    rule: "commands",
    match: "--no-such-option",
    reason: "the page shows what an unknown option exits with",
  },
  {
    page: "reference/technical/cli",
    rule: "commands",
    match: "--shard",
    reason: "the page says there is no `autometa run --shard`",
  },
  {
    page: "how-to/checking/preflight",
    rule: "env",
    match: "AM1102",
    reason: "the page shows what the preflight says of a step file that throws, or does more than register steps",
  },
];

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.mdx?$/u.test(name)) yield path;
  }
}

const pages = [...files(docsDir)].map((file) => ({
  id: relative(docsDir, file).split(sep).join("/").replace(/\.mdx?$/u, ""),
  text: readFileSync(file, "utf8"),
}));

const used = new Set<Exemption>();

const report = (rule: Rule, check: (text: string) => Found[]): string[] =>
  pages.flatMap(({ id, text }) =>
    check(text).flatMap(({ line, message }) => {
      const exemption = EXEMPT.find((entry) => entry.page === id && entry.rule === rule && message.includes(entry.match));
      if (exemption) used.add(exemption);
      return exemption ? [] : [`${id}:${line} ${message}`];
    })
  );

let exported: ReadonlyMap<string, ReadonlySet<string>>;
let program: Awaited<ReturnType<typeof createCliProgram>>;

beforeAll(async () => {
  exported = exportedNames(repoRoot);
  program = await createCliProgram();
}, 120_000);

describe("the checks", () => {
  it("find tracker ids, slice numbers and a closing fence with text on it", () => {
    const page = ["Decided in D-12 (Slice 1).", "```ts", "a();", "``` The rest."].join("\n");
    expect(processProblems(page).map((found) => found.line)).toEqual([4, 1, 1]);
  });

  it("find a name a subpath does not export, and a subpath that is not there", () => {
    const page = [
      "```ts",
      'import { defineSuite, defineDocStringType } from "@autometa/autometa";',
      'import { x } from "@autometa/autometa/nope";',
      "```",
      '```ts title="v0: old.ts"',
      'import { Bind } from "@autometa/bind";',
      "```",
    ].join("\n");
    expect(importProblems(page, exported).map((found) => found.message)).toEqual([
      '"@autometa/autometa" does not export defineDocStringType',
      '"@autometa/autometa/nope" is not a package subpath',
    ]);
  });

  it("find commands and flags that are not there", () => {
    const page = [
      "```bash",
      "CI=1 pnpm exec autometa run -e ci --tags '@a and @b' --env ci",
      "pnpm exec autometa-report build reports/run.ndjson --out r.html",
      "autometa project list",
      "autometa generate openapi --check && autometa-report reports/*.ndjson -o r.html",
      "```",
      "Run `autometa report` next.",
      "Quote `autometa --version --verbose` or `autometa -V --verbose`, not `autometa --verbose`.",
    ].join("\n");
    expect(commandProblems(page, program).map((found) => `${found.line} ${found.message}`)).toEqual([
      "2 autometa run has no option --env",
      '3 autometa-report reads "build" as a run file; it has no subcommands',
      '4 autometa has no command "project"',
      '7 autometa has no command "report"',
      "8 autometa has no option --verbose",
    ]);
  });

  it("find an environment variable read as a suite or client loads, and only then", () => {
    const page = [
      "```ts",
      "const api = HTTP.create().url(process.env.URL);",
      "defineSuite({ fixtures() { return { http: httpClient({ baseUrl: process.env.URL }) }; } });",
      "defineSuite({ fixtures: () => ({ http: httpClient(() => ({ baseUrl: process.env.URL })) }) });",
      'When("x", () => api.header("a", process.env.TOKEN));',
      "```",
      "```ts",
      'export default defineConfig({ default: { runner: process.env.RUNNER } });',
      "```",
    ].join("\n");
    expect(envProblems(page).map((found) => found.line)).toEqual([2, 3]);
  });

  it("read a call after environment variables and pnpm, and in a workflow's run line", () => {
    expect(commandsOn("      - run: pnpm exec autometa list --json > list.json")).toEqual([
      { name: "autometa", args: ["list", "--json"] },
    ]);
    expect(commandsOn("pnpm add -D @autometa/autometa")).toEqual([]);
  });
});

describe("every page of the docs", () => {
  it("is read", () => {
    expect(pages.length).toBeGreaterThan(80);
  });

  it("has no tracker id or slice number, and closes its code fences", () => {
    expect(report("wording", processProblems)).toEqual([]);
  });

  it("imports only what each @autometa package exports", () => {
    expect(report("imports", (text) => importProblems(text, exported))).toEqual([]);
  });

  it("shows only commands and flags the CLIs have", () => {
    expect(report("commands", (text) => commandProblems(text, program))).toEqual([]);
  });

  it("reads no environment variable as a suite or a client loads", () => {
    expect(report("env", envProblems)).toEqual([]);
  });

  it("uses every exemption", () => {
    expect(EXEMPT.filter((entry) => !used.has(entry))).toEqual([]);
  });
});
