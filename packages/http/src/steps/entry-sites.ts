import { readFileSync } from "node:fs";

import type { SourceRef } from "@autometa/suite-tree/internal";

/*
 * Where each entry of a mapping is written. A stack says only where `defineHttpSteps` was called, and an object's property
 * carries no position of its own, so the entry is found in the text of the file that made the call: the line whose key is
 * the step's expression. An entry that is not written as a literal key there (a mapping built in code, or spread in from
 * another file) keeps the call's location.
 */

/** The expression as a source file may write it as a key: in any quotes, escaped or not, or bare when it is one word. */
function keyPattern(expression: string): RegExp {
  const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const json = JSON.stringify(expression).slice(1, -1);
  const forms = [
    ...[expression, json].map((text) => `"${literal(text)}"`),
    ...[expression, json.replace(/\\"/g, '"').replace(/'/g, "\\'")].map((text) => `'${literal(text)}'`),
    `\`${literal(expression)}\``,
  ];
  const bare = /^[A-Za-z_$][\w$]*$/.test(expression) ? `|(?<![\\w$.'"])${literal(expression)}` : "";
  return new RegExp(`(?:${forms.join("|")}${bare})\\s*\\]?\\s*:`);
}

const COMMENT = /^\s*(?:\/\/|\/\*|\*)/;

/**
 * For the call at `source`, a function from an entry's expression to the place the entry is written. The entry is looked
 * for between the call and the next call in its file; failing that, anywhere in the file when it is written only once.
 */
export function entrySites(source: SourceRef | undefined): (expression: string) => SourceRef | undefined {
  const file = source?.file;
  const line = source?.line;
  if (file === undefined || line === undefined) {
    return () => source;
  }
  let lines: readonly string[] | undefined;
  const read = (): readonly string[] => {
    if (lines === undefined) {
      try {
        lines = readFileSync(file, "utf8").split(/\r?\n/);
      } catch {
        lines = [];
      }
    }
    return lines;
  };
  return (expression) => {
    const all = read();
    const start = Math.max(0, line - 1);
    const next = all.findIndex((text, at) => at > start && text.includes("defineHttpSteps("));
    const key = keyPattern(expression);
    const written = (text: string): boolean => !COMMENT.test(text) && key.test(text);
    const placeOf = (at: number): SourceRef => ({ file, line: at + 1, column: (all[at] as string).search(key) + 1 });
    let found = all.slice(start, next === -1 ? all.length : next).findIndex(written);
    if (found !== -1) {
      return placeOf(start + found);
    }
    const anywhere = all.flatMap((text, at) => (written(text) ? [at] : []));
    found = anywhere.length === 1 ? (anywhere[0] as number) : -1;
    return found === -1 ? source : placeOf(found);
  };
}
