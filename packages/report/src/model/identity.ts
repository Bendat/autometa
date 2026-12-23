import { createHash } from "node:crypto";

import { rowCellsKey } from "@autometa/project/pure";

/**
 * Identity (reporting 6.3): a scenario is the hash of its feature path and its name, and an
 * Examples row adds a hash of its cells. The line number is never part of it, so a link to a
 * scenario survives edits above it and a run of the same suite later. An `@id:<value>` tag
 * replaces the path and name.
 *
 * The rule's name joins the path and name only when another scenario of the feature has the name
 * (D-196): the caller says so by giving `rule`, which `@autometa/project` decides with the same
 * function the quarantine file's matcher reads. Any other scenario keeps the key it always had.
 */
const hash = (text: string, length: number): string =>
  createHash("sha1").update(text).digest("hex").slice(0, length);

export function testCaseId(
  uri: string,
  name: string,
  tags: readonly string[],
  rule?: string
): string {
  const idTag = tags.find((tag) => tag.startsWith("@id:"));
  // A name has no line break, so a key with a rule can never be a key without one.
  const named = rule === undefined ? name : `${rule}\n${name}`;
  return hash(idTag ? `id:${idTag.slice(4)}` : `${uri}#${named}`, 14);
}

export function scenarioKey(
  uri: string,
  name: string,
  tags: readonly string[],
  params?: Readonly<Record<string, string>>,
  rule?: string
): string {
  const base = testCaseId(uri, name, tags, rule);
  if (!params || Object.keys(params).length === 0) {
    return base;
  }
  return `${base}.${hash(rowCellsKey(params), 8)}`;
}

const LABEL_TAGS = new Set(["severity", "owner", "epic", "story", "layer"]);
const LINK_TAGS = new Set(["issue", "tms"]);

/** The built-in tag rules (reporting 7.3). Every tag stays a plain tag as well. */
export function labelsFromTags(tags: readonly string[]): {
  labels: Record<string, string>;
  links: { kind: string; id: string }[];
} {
  const labels: Record<string, string> = {};
  const links: { kind: string; id: string }[] = [];
  for (const tag of tags) {
    const match = /^@([a-z-]+):(.+)$/.exec(tag);
    const kind = match?.[1];
    const value = match?.[2];
    if (kind === undefined || value === undefined) {
      continue;
    }
    if (LABEL_TAGS.has(kind)) {
      labels[kind] = value;
    } else if (LINK_TAGS.has(kind)) {
      links.push({ kind, id: value });
    }
  }
  return { labels, links };
}
