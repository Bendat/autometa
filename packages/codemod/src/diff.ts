import { createTwoFilesPatch } from "diff";

/** Unified diff for one file, or an empty string when nothing changed. */
export function unifiedDiff(path: string, before: string, after: string): string {
  if (before === after) return "";
  const patch = createTwoFilesPatch(`a/${path}`, `b/${path}`, before, after, "", "", {
    context: 3,
  });
  // Drop the "Index:" and "=====" preamble; keep from the "---" line.
  const start = patch.indexOf("--- ");
  const body = start === -1 ? patch : patch.slice(start);
  // The library pads the file headers with a tab when no timestamp is given.
  return body.replace(/^((?:---|\+\+\+) .*?)\t(?=\n)/gm, "$1");
}
