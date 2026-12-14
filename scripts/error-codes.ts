/**
 * Checks the error-code registry page (`documentation/website/docs/reference/technical/error-codes.md`)
 * against package source. Pure: it takes the page text and the source files and returns the
 * problems it finds, so each rule can be tested on fixtures (`error-codes.spec.ts`).
 *
 * A `retired` section keeps the page's entry for a code that nothing emits any more, so a link to it
 * and a search for it still land somewhere. Source that emits a retired code is a stale marker.
 *
 * Environment variables share the `AUTOMETA_` prefix, so the caller passes the names to skip.
 */

export type Rule =
  | "missing-section"
  | "emitted-without-source"
  | "stale-marker"
  | "unknown-status"
  | "missing-part"
  | "bad-anchor"
  | "bad-index-link";

export interface Problem {
  readonly rule: Rule;
  readonly code: string;
  readonly message: string;
}

export interface SourceFile {
  /** Repo-relative path, for messages. */
  readonly path: string;
  readonly text: string;
}

export interface CodeInSource {
  readonly code: string;
  readonly where: string;
}

export const STATUSES = ["emitted", "planned", "pending", "retired"] as const;
export const SECTION_LABELS = [
  "**Status:**",
  "**Meaning.**",
  "**Emitted by.**",
  "**Message.**",
  "**Triggered by.**",
  "**Fix.**",
] as const;

/** Codes written into source: `"AM1001"`, `"AUTOMETA_X"`, and the family `AUTOMETA_X_${...}`. */
export function scanSources(files: readonly SourceFile[], envVars: ReadonlySet<string>): CodeInSource[] {
  const found: CodeInSource[] = [];
  for (const file of files) {
    file.text.split(/\r?\n/).forEach((line, index) => {
      const where = `${file.path}:${index + 1}`;
      for (const match of line.matchAll(/["'`](AM\d{4})["'`]/g)) {
        found.push({ code: match[1] as string, where });
      }
      // A descriptive code is a whole string literal, or the fixed prefix of a template.
      for (const match of line.matchAll(/["'`](AUTOMETA_[A-Z][A-Z0-9_]*)(\$\{)?["'`]?/g)) {
        const name = match[1] as string;
        if (match[2]) {
          found.push({ code: name.replace(/_$/, ""), where });
        } else if (/["'`]$/.test(match[0]) && !envVars.has(name)) {
          found.push({ code: name, where });
        }
      }
    });
  }
  return found;
}

export interface Section {
  readonly title: string;
  readonly anchor: string;
  readonly body: string;
  readonly status: string | undefined;
}

/** Sections are `### \`CODE\` {#anchor}` headings, and the text up to the next heading. */
export function parseSections(docs: string): Section[] {
  const matches = [...docs.matchAll(/^###\s+(.+?)\s+\{#([A-Za-z0-9_-]+)\}\s*$/gm)];
  return matches.map((match) => {
    const start = (match.index ?? 0) + match[0].length;
    const next = /^#{1,3}\s/m.exec(docs.slice(start));
    const body = docs.slice(start, next ? start + next.index : undefined);
    return {
      title: (match[1] as string).replace(/`/g, ""),
      anchor: match[2] as string,
      body,
      status: /\*\*Status:\*\*\s*([A-Za-z]+)/.exec(body)?.[1]?.toLowerCase(),
    };
  });
}

/** The code a section title names: `AM1001`, or `AUTOMETA_X_*` as the family `AUTOMETA_X`. */
export const registryCode = (title: string): string | undefined => {
  const am = /^AM\d{4}$/.exec(title);
  if (am) return am[0];
  return /^(AUTOMETA_[A-Z0-9_]*[A-Z0-9])(?:_\*)?$/.exec(title)?.[1];
};

export function checkRegistry(input: {
  readonly docs: string;
  readonly sources: readonly SourceFile[];
  readonly envVars?: ReadonlySet<string>;
}): Problem[] {
  const problems: Problem[] = [];
  const found = scanSources(input.sources, input.envVars ?? new Set());
  const sourceCodes = new Map<string, string>();
  for (const entry of found) {
    if (!sourceCodes.has(entry.code)) sourceCodes.set(entry.code, entry.where);
  }
  const sections = parseSections(input.docs);
  const bySection = new Map<string, Section>();
  for (const section of sections) {
    const code = registryCode(section.title);
    if (code !== undefined) bySection.set(code, section);
  }

  for (const [code, where] of sourceCodes) {
    if (!bySection.has(code)) {
      problems.push({ rule: "missing-section", code, message: `${code} is in source (${where}) but has no section` });
    }
  }

  for (const section of sections) {
    const code = registryCode(section.title);
    const label = code ?? section.title;
    if (!(STATUSES as readonly string[]).includes(section.status ?? "")) {
      problems.push({
        rule: "unknown-status",
        code: label,
        message: `${label}: Status must be one of ${STATUSES.join(", ")}`,
      });
    }
    if (code !== undefined) {
      const inSource = sourceCodes.has(code);
      if (section.status === "emitted" && !inSource) {
        problems.push({
          rule: "emitted-without-source",
          code,
          message: `${code} is marked emitted but no package source emits it`,
        });
      }
      if ((section.status === "planned" || section.status === "pending" || section.status === "retired") && inSource) {
        problems.push({
          rule: "stale-marker",
          code,
          message: `${code} is marked ${section.status} but source emits it (${sourceCodes.get(code)})`,
        });
      }
      if (section.anchor !== code.toLowerCase()) {
        problems.push({
          rule: "bad-anchor",
          code,
          message: `${code}: anchor #${section.anchor} should be #${code.toLowerCase()}`,
        });
      }
    }
    for (const part of SECTION_LABELS) {
      if (!section.body.includes(part)) {
        problems.push({ rule: "missing-part", code: label, message: `${label}: missing ${part}` });
      }
    }
  }

  for (const match of input.docs.matchAll(/\[`(AM\d{4})`\]\(#(am\d{4})\)/g)) {
    const code = match[1] as string;
    if (code.toLowerCase() !== match[2] || !bySection.has(code)) {
      problems.push({ rule: "bad-index-link", code, message: `index link ${match[0]} has no matching section` });
    }
  }

  return problems;
}
