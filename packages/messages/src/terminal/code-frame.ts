// `@babel/code-frame` is a CommonJS dependency: a named import fails to link under some ESM loaders, and a default
// import is undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as codeFrameNs from "@babel/code-frame";

const { codeFrameColumns } =
  "codeFrameColumns" in codeFrameNs
    ? codeFrameNs
    : (codeFrameNs as unknown as { default: typeof codeFrameNs }).default;

/**
 * The lines of source around a position: two above, the line with a `>` and a caret under the column, one below.
 * No colour, so the text is the same in a file and on a terminal. Empty when the line is not in the source.
 */
export function codeFrameLines(source: string, line: number, column: number | undefined): string[] {
  if (line < 1 || line > source.split("\n").length) {
    return [];
  }
  const frame = codeFrameColumns(
    source,
    { start: column !== undefined ? { line, column } : { line } },
    { linesAbove: 2, linesBelow: 1, highlightCode: false }
  );
  return frame.length === 0 ? [] : frame.split("\n");
}
