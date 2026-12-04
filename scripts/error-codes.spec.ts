/**
 * Keeps the error-code registry page (`documentation/website/docs/reference/error-codes.md`) and
 * the package source in step.
 *
 * - A code in package source (a quoted `"AM####"`, or a descriptive `AUTOMETA_*` string) needs a
 *   section on the page.
 * - A section marked `Status: emitted` needs that code in package source.
 * - A section marked `planned` or `pending` must not be in package source (the marker is stale
 *   once the code ships).
 * - Every section has the same parts, and an anchor that is the code in lower case.
 *
 * Environment variables share the `AUTOMETA_` prefix, so they are listed in ENV_VARS and skipped.
 * A new `AUTOMETA_*` string that is not a code must be added there.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const docPath = join(repoRoot, "documentation", "website", "docs", "reference", "error-codes.md");

/** Environment variables (and similar names) that start with `AUTOMETA_` but are not codes. */
const ENV_VARS = new Set([
  "AUTOMETA_BRIDGE_DEBUG",
  "AUTOMETA_CACHE_DIR",
  "AUTOMETA_CONFIG",
  "AUTOMETA_DEBUG",
  "AUTOMETA_DRY_RUN",
  "AUTOMETA_ENV",
  "AUTOMETA_ENVIRONMENT",
  "AUTOMETA_HOME",
  "AUTOMETA_TAGS",
]);

const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "coverage", "legacy", "__tests__", ".turbo"]);
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const TEST_FILE = /\.(?:test|spec|test-d)\.[cm]?[jt]sx?$/;

const SECTION_LABELS = ["**Status:**", "**Meaning.**", "**Emitted by.**", "**Message.**", "**Triggered by.**", "**Fix.**"];

interface Found {
  readonly code: string;
  readonly where: string;
}

function* sourceFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIPPED_DIRS.has(name)) continue;
    const full = join(dir, name);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      yield* sourceFiles(full);
    } else if (SOURCE_FILE.test(name) && !TEST_FILE.test(name)) {
      yield full;
    }
  }
}

/** Codes written into package source: `"AM1001"`, `"AUTOMETA_X"`, and the family `AUTOMETA_X_${...}`. */
function codesInSource(): Found[] {
  const found: Found[] = [];
  const packagesDir = join(repoRoot, "packages");
  for (const pkg of readdirSync(packagesDir)) {
    const srcDir = join(packagesDir, pkg, "src");
    try {
      if (!statSync(srcDir).isDirectory()) continue;
    } catch {
      continue;
    }
    for (const file of sourceFiles(srcDir)) {
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        const where = `${relative(repoRoot, file).split(sep).join("/")}:${index + 1}`;
        for (const match of line.matchAll(/["'`](AM\d{4})["'`]/g)) {
          found.push({ code: match[1] as string, where });
        }
        // A descriptive code is a whole string literal, or the fixed prefix of a template.
        for (const match of line.matchAll(/["'`](AUTOMETA_[A-Z][A-Z0-9_]*)(\$\{)?["'`]?/g)) {
          const name = match[1] as string;
          if (match[2]) {
            found.push({ code: name.replace(/_$/, ""), where });
          } else if (/["'`]$/.test(match[0]) && !ENV_VARS.has(name)) {
            found.push({ code: name, where });
          }
        }
      });
    }
  }
  return found;
}

interface Section {
  readonly code: string;
  readonly anchor: string;
  readonly body: string;
  readonly status: string | undefined;
}

/** Sections are `### \`CODE\` {#anchor}` headings, and the text up to the next heading. */
function sectionsInDocs(): Section[] {
  const text = readFileSync(docPath, "utf8");
  const sections: Section[] = [];
  const heading = /^###\s+(.+?)\s+\{#([A-Za-z0-9_-]+)\}\s*$/gm;
  const matches = [...text.matchAll(heading)];
  matches.forEach((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const nextHeading = /^#{1,3}\s/m.exec(text.slice(start));
    const body = text.slice(start, nextHeading ? start + nextHeading.index : undefined);
    const status = /\*\*Status:\*\*\s*([A-Za-z]+)/.exec(body)?.[1]?.toLowerCase();
    const title = (match[1] as string).replace(/`/g, "");
    sections.push({ code: title, anchor: match[2] as string, body, status });
  });
  return sections;
}

const registryCode = (title: string): string | undefined => {
  const am = /^AM\d{4}$/.exec(title);
  if (am) return am[0];
  const family = /^(AUTOMETA_[A-Z0-9_]*[A-Z0-9])(?:_\*)?$/.exec(title);
  return family?.[1];
};

describe("error-code registry", () => {
  const found = codesInSource();
  const sections = sectionsInDocs();
  const sourceCodes = new Set(found.map((entry) => entry.code));
  const codedSections = sections.filter((section) => registryCode(section.code) !== undefined);
  const docCodes = new Map(codedSections.map((section) => [registryCode(section.code) as string, section]));

  it("finds the codes the registry was written from", () => {
    // Guards the scanner itself: if it finds nothing, every other check passes vacuously.
    for (const code of ["AM1001", "AM1004", "AM1006", "AM1201", "AM2108", "AM5001", "AUTOMETA_INVALID_DURATION"]) {
      expect(sourceCodes, `${code} should be found in package source`).toContain(code);
    }
    expect(sourceCodes).toContain("AUTOMETA_DEPRECATED_TAG");
  });

  it("has a section for every code in package source", () => {
    const missing = [...sourceCodes]
      .filter((code) => !docCodes.has(code))
      .map((code) => `${code} (${found.find((entry) => entry.code === code)?.where})`);
    expect(missing, "add a section to documentation/website/docs/reference/error-codes.md").toEqual([]);
  });

  it("has no section marked emitted for a code no package source emits", () => {
    const stale = [...docCodes]
      .filter(([code, section]) => section.status === "emitted" && !sourceCodes.has(code))
      .map(([code]) => code);
    expect(stale, "mark these `planned` or `pending`, or remove them").toEqual([]);
  });

  it("does not mark a code planned or pending once the source emits it", () => {
    const shipped = [...docCodes]
      .filter(([code, section]) => (section.status === "planned" || section.status === "pending") && sourceCodes.has(code))
      .map(([code]) => code);
    expect(shipped, "change their Status to `emitted`").toEqual([]);
  });

  it("gives every section a known status, an anchor that is the code in lower case, and every part", () => {
    const problems: string[] = [];
    for (const section of sections) {
      const code = registryCode(section.code);
      if (!["emitted", "planned", "pending"].includes(section.status ?? "")) {
        problems.push(`${section.code}: Status must be emitted, planned or pending`);
      }
      if (code !== undefined && section.anchor !== code.toLowerCase()) {
        problems.push(`${section.code}: anchor #${section.anchor} should be #${code.toLowerCase()}`);
      }
      for (const label of SECTION_LABELS) {
        if (!section.body.includes(label)) {
          problems.push(`${section.code}: missing ${label}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("lists AM codes in the index only when they have a section", () => {
    const text = readFileSync(docPath, "utf8");
    const linked = [...text.matchAll(/\[`(AM\d{4})`\]\(#(am\d{4})\)/g)];
    const problems = linked
      .filter((match) => match[1]?.toLowerCase() !== match[2] || !docCodes.has(match[1] as string))
      .map((match) => match[0]);
    expect(problems).toEqual([]);
  });
});
