import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

// TypeScript cuts a doc comment at any `@` that follows whitespace, even inside a code span, so a doc comment such as
// "`@slow and not @wip`" ends its description at `@slow` in editor hovers and in the API reference. An `@` straight
// after a backtick or a bracket is kept, so this check fails on any `@` after whitespace in a `/** ... */` block, unless
// the `@` starts a real JSDoc tag at the head of a line. The fix is to write each tag name as its own code span (see the
// doc-comment bullet in AGENTS.md).

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", "__test__", ".turbo"]);
const SOURCE_FILE = /\.ts$/;
const TEST_FILE = /\.(?:test|spec|test-d)\.ts$/;

/** The JSDoc tags that may follow whitespace because they open a line of the comment. */
const JSDOC_TAGS = new Set([
  "param",
  "returns",
  "example",
  "deprecated",
  "see",
  "throws",
  "internal",
  "remarks",
  "typeParam",
  "default",
  "defaultValue",
  "since",
  "public",
  "beta",
  "alpha",
  "experimental",
  "category",
  "module",
  "packageDocumentation",
  "override",
  "readonly",
  "virtual",
  "sealed",
  "eventProperty",
  "privateRemarks",
  "inheritDoc",
  "inheritdoc",
  "label",
  "type",
  "template",
  "property",
  "typedef",
]);

/** The text before an `@` on its line when the `@` opens the line: the comment's opener, and a line's leading `*`. */
const LINE_HEAD = /^\s*(?:\/\*\*|\*)?\s*$/;
const TAG_NAME = /^@([A-Za-z]+)/;

export interface AtTagHit {
  readonly path: string;
  readonly line: number;
  readonly text: string;
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (SOURCE_FILE.test(name) && !TEST_FILE.test(name)) yield full;
  }
}

function packageSources(): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = [];
  const packagesDir = join(repoRoot, "packages");
  for (const pkg of readdirSync(packagesDir)) {
    const srcDir = join(packagesDir, pkg, "src");
    try {
      if (!statSync(srcDir).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const file of walk(srcDir)) {
      files.push({ path: relative(repoRoot, file).split(sep).join("/"), text: readFileSync(file, "utf8") });
    }
  }
  return files;
}

/**
 * The lines of one file's doc comments where TypeScript would cut the comment: an `@` after whitespace that is not a
 * known tag at the head of a line. Code spans, fenced blocks and `@example` bodies are checked alike. The comments come
 * from the TypeScript parser, so an opener inside a string literal, such as a glob pattern, is not a comment.
 */
export function findAtTagHits(path: string, text: string): AtTagHit[] {
  const hits: AtTagHit[] = [];
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  const seen = new Set<number>();
  const visit = (node: ts.Node): void => {
    for (const range of ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []) {
      if (seen.has(range.pos)) continue;
      seen.add(range.pos);
      const comment = text.slice(range.pos, range.end);
      if (!comment.startsWith("/**")) continue;
      const firstLine = source.getLineAndCharacterOfPosition(range.pos).line + 1;
      comment.split("\n").forEach((line, offset) => {
        for (let column = 1; column < line.length; column++) {
          if (line[column] !== "@" || !/\s/.test(line[column - 1])) continue;
          const tag = TAG_NAME.exec(line.slice(column));
          if (!tag) continue;
          if (LINE_HEAD.test(line.slice(0, column)) && JSDOC_TAGS.has(tag[1])) continue;
          hits.push({ path, line: firstLine + offset, text: line.trim() });
          return;
        }
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return hits;
}

describe("doc comments keep at signs out of tag position", () => {
  it("has no `@` after whitespace in a doc comment, except a real tag at the head of a line, in any package", () => {
    const hits = packageSources().flatMap((file) => findAtTagHits(file.path, file.text));
    expect(hits.map((hit) => `${hit.path}:${hit.line}: ${hit.text}`)).toEqual([]);
  });
});

describe("findAtTagHits", () => {
  const hits = (text: string) => findAtTagHits("packages/x/src/a.ts", text).map((hit) => hit.line);

  it("flags an `@` after whitespace inside a code span, and a line once however many it has", () => {
    expect(hits("/**\n * tags: `@slow and not @wip`\n */")).toEqual([2]);
    expect(hits("/** `a @b @c` */")).toEqual([1]);
  });

  it("flags a tag-shaped `@` in an `@example` body and in a fenced block", () => {
    expect(hits("/**\n * @example\n * const t = `@slow and @wip`\n */")).toEqual([3]);
    expect(hits("/**\n * ```\n * filter: @slow\n * ```\n */")).toEqual([3]);
  });

  it("flags an unlisted tag at the head of a line, and a prose `@` after whitespace", () => {
    expect(hits("/**\n * @foo nope\n * Mail us @support.\n */")).toEqual([2, 3]);
  });

  it("accepts an `@` straight after a backtick or a bracket, and real tags at the head of a line", () => {
    expect(hits("/**\n * Use `@slow` and `@wip`, or {@link Thing}.\n */")).toEqual([]);
    expect(hits("/**\n * Text.\n * @param x the value\n * @example\n */")).toEqual([]);
    expect(hits("/** @deprecated use `@slow` */")).toEqual([]);
  });

  it("accepts an `@` inside a word or an address", () => {
    expect(hits("/** Write to `local@domain.tld`. */")).toEqual([]);
  });

  it("ignores text outside doc comments, including a `//` comment and a plain block comment", () => {
    expect(hits("const x = `a @slow`; // `not @wip`")).toEqual([]);
    expect(hits("/* `a @slow and @wip` */")).toEqual([]);
  });

  it("reads a comment after an opener inside a string literal, such as a glob, as a comment", () => {
    expect(hits('const glob = "features/**/*.feature";\n/** Files: `a @b` */')).toEqual([2]);
  });
});
