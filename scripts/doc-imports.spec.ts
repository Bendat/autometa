/**
 * A project installs `@autometa/autometa` and one host package, and imports from those. A docs page that shows
 * an import from any other `@autometa/*` package teaches a reader to depend on something they were told not to.
 *
 * `ALLOWED` is the one list of what the docs teach. Pages under "For tool authors" and Migrating are about
 * other packages and are not checked. `PENDING` lists the imports that a page still has and that its rewrite
 * removes; the spec fails when a page has an import that is on neither list, and when a `PENDING` entry is no
 * longer needed, so the list only gets shorter.
 *
 * The same file keeps tab characters out of the pages: a browser draws a tab eight columns wide, so a block that
 * is indented with tabs looks far wider than the same block indented with spaces.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { importedSpecifiers } from "./doc-imports";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const docsDir = join(repoRoot, "documentation", "website", "docs");

/** What the docs teach: the one package and its taught subpaths, and the host packages. */
const ALLOWED: ReadonlySet<string> = new Set([
  "@autometa/autometa",
  "@autometa/autometa/config",
  "@autometa/autometa/env",
  "@autometa/autometa/openapi",
  "@autometa/autometa/gherkin",
  "@autometa/autometa/http/steps",
  "@autometa/autometa/http/envelopes",
  "@autometa/vitest-plugins",
  "@autometa/jest-transformer",
  "@autometa/playwright-loader",
  "@autometa/playwright-loader/register",
]);

/** Pages about other packages, or about the old line: they name any package. */
const UNCHECKED = [/^concepts\/for-tool-authors\//, /^migrating\//];

/**
 * Imports a page still has that the taught list does not cover. The rewrite of each page removes its entries:
 * the packages that `@autometa/autometa` re-exports move to it, and the rest (events, messages, the executor's
 * `attach` and `onHostEnd`, the generated-code subpaths of OpenAPI) need a taught entry point first.
 */
const PENDING: Readonly<Record<string, readonly string[]>> = {
  "concepts/lifecycle-and-scopes": ["@autometa/events"],
  "guide/installation": ["@autometa/http", "@autometa/project/pure"],
  "how-to/running/flaky-scenarios": ["@autometa/events"],
  "how-to/running/repeat-runs": ["@autometa/events"],
  "reference/api/assertions": ["@autometa/assertions", "@autometa/autometa/assert"],
  "reference/api/dto-builder": ["@autometa/autometa/dto"],
  "reference/api/http-client": ["@autometa/events", "@autometa/messages/testing"],
  "reference/api/openapi": ["@autometa/openapi/generate", "@autometa/openapi/runner"],
  "reference/api/suite-tree-api": ["@autometa/autometa/executor"],
  "reference/technical/error-codes": ["@autometa/assertions", "@autometa/errors", "@autometa/project/runtime"],
  "reference/technical/events": ["@autometa/autometa/executor", "@autometa/errors/node", "@autometa/events", "@autometa/injection", "@autometa/messages/view"],
  "reference/technical/messages": ["@autometa/autometa/executor", "@autometa/messages", "@autometa/messages/testing"],
  "reference/technical/report": ["@autometa/report"],
  "reference/technical/statuses": ["@autometa/events"],
  "reference/technical/terminal-output": ["@autometa/errors/node", "@autometa/events", "@autometa/messages/terminal", "@autometa/messages/view"],
};

function* pages(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* pages(full);
    else if (/\.mdx?$/.test(name)) yield full;
  }
}

describe("importedSpecifiers", () => {
  it("reads imports, re-exports, dynamic imports and requires in code blocks", () => {
    const page = [
      "Some prose that says `import { x } from \"@autometa/nope\"`.",
      "",
      "```ts title=\"src/suite.ts\"",
      "import { defineSuite } from \"@autometa/autometa\";",
      "import type { Env } from '@autometa/env';",
      "export { a } from \"@autometa/errors/node\";",
      "const loader = await import(\"@autometa/messages\");",
      "const c = require(\"@autometa/config\");",
      "```",
    ].join("\n");
    expect(importedSpecifiers(page).map((found) => found.specifier)).toEqual([
      "@autometa/autometa",
      "@autometa/env",
      "@autometa/errors/node",
      "@autometa/messages",
      "@autometa/config",
    ]);
  });

  it("does not read prose, shell blocks or blocks that show v0 code", () => {
    const page = [
      "```bash",
      "pnpm add @autometa/http",
      "```",
      "```ts title=\"v0: subscriber.ts\"",
      "import { Bind } from \"@autometa/bind\";",
      "```",
      "```json",
      "{ \"from\": \"@autometa/events\" }",
      "```",
    ].join("\n");
    expect(importedSpecifiers(page)).toEqual([]);
  });

  it("reads a block with no language, and reports the line", () => {
    const page = ["Intro", "```", "import { a } from \"@autometa/events\";", "```"].join("\n");
    expect(importedSpecifiers(page)).toEqual([{ specifier: "@autometa/events", line: 3 }]);
  });
});

describe("the imports the docs pages show", () => {
  const checked = [...pages(docsDir)]
    .map((file) => ({ id: relative(docsDir, file).split(sep).join("/").replace(/\.mdx?$/, ""), file }))
    .filter(({ id }) => !UNCHECKED.some((pattern) => pattern.test(id)));

  it("checks the pages it is meant to", () => {
    expect(checked.length).toBeGreaterThan(30);
  });

  it("are all taught, or pending a rewrite", () => {
    const problems: string[] = [];
    for (const { id, file } of checked) {
      const pending = new Set(PENDING[id] ?? []);
      for (const { specifier, line } of importedSpecifiers(readFileSync(file, "utf8"))) {
        if (!ALLOWED.has(specifier) && !pending.has(specifier)) {
          problems.push(`${id}:${line} imports "${specifier}", which a project is not told to import`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("lists no pending import that the page no longer has", () => {
    const stale: string[] = [];
    for (const [id, specifiers] of Object.entries(PENDING)) {
      const file = checked.find((page) => page.id === id)?.file;
      if (!file) {
        stale.push(`${id}: no such page`);
        continue;
      }
      const used = new Set(importedSpecifiers(readFileSync(file, "utf8")).map((found) => found.specifier));
      for (const specifier of specifiers) {
        if (!used.has(specifier) || ALLOWED.has(specifier)) stale.push(`${id}: "${specifier}" is no longer imported`);
      }
    }
    expect(stale).toEqual([]);
  });
});

describe("the whitespace of the docs pages", () => {
  it("has no tab character in any page", () => {
    const tabs: string[] = [];
    for (const file of pages(docsDir)) {
      readFileSync(file, "utf8").split(/\r?\n/).forEach((text, index) => {
        if (text.includes("\t")) tabs.push(`${relative(docsDir, file).split(sep).join("/")}:${index + 1}`);
      });
    }
    expect(tabs, "indent with two spaces per level, not tabs").toEqual([]);
  });
});
