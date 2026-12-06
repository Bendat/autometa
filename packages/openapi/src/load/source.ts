import { readFileSync } from "node:fs";

import type { Document, LineCounter as LineCounterType, Node } from "yaml";
// CommonJS dependency: a named import fails to link under some ESM loaders, and a default import is
// undefined in the CJS build when the package sets __esModule. Read the names off the namespace instead.
import * as yamlNs from "yaml";

const { LineCounter, isMap, isPair, isScalar, isSeq, parseDocument } = "parseDocument" in yamlNs ? yamlNs : (yamlNs as unknown as { default: typeof yamlNs }).default;

import { AM4401, AM4402, SpecError, type SpecDiagnostic } from "../errors";
import type { JsonValue } from "../json";
import type { Segments } from "../pointer";

/** One spec file, read once: its data, and the means to say which line a path in it is on. */
export interface SourceFile {
  /** Absolute path. */
  readonly path: string;
  readonly data: JsonValue;
  /** Where `segments` is in this file; falls back to the nearest parent that exists. */
  locate(segments: Segments): { readonly line: number; readonly column: number };
}

const keyOf = (pair: unknown): unknown => {
  if (isPair(pair) && isScalar(pair.key)) {
    return pair.key.value;
  }
  return undefined;
};

const positionOf = (node: Node | null | undefined, lineCounter: LineCounterType): { line: number; column: number } => {
  const offset = node?.range?.[0] ?? 0;
  const { line, col } = lineCounter.linePos(offset);
  return { line, column: col };
};

const makeLocator = (document: Document.Parsed, lineCounter: LineCounterType): SourceFile["locate"] => {
  return (segments) => {
    let node: Node | null | undefined = document.contents as Node | null;
    // The node the answer is read from: a map entry is located by its key, as an editor does.
    let reported: Node | null | undefined = node;
    for (const segment of segments) {
      if (isMap(node)) {
        const pair = node.items.find((candidate) => keyOf(candidate) === segment);
        if (pair === undefined) {
          break;
        }
        reported = (isScalar(pair.key) ? pair.key : (pair.value as Node | null)) as Node | null;
        node = pair.value as Node | null;
      } else if (isSeq(node)) {
        const item = node.items[Number(segment)] as Node | undefined;
        if (item === undefined) {
          break;
        }
        reported = item;
        node = item;
      } else {
        break;
      }
    }
    return positionOf(reported, lineCounter);
  };
};

/** Reads and parses one YAML or JSON file. JSON is parsed as YAML, which accepts it. */
export const readSource = (path: string): SourceFile => {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const reason = error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.message : String(error);
    throw new SpecError([
      {
        code: AM4401,
        severity: "error",
        message: `Cannot read the OpenAPI spec (${reason}).`,
        file: path,
      },
    ]);
  }

  const lineCounter = new LineCounter();
  const document = parseDocument(text, { lineCounter });
  if (document.errors.length > 0) {
    const diagnostics: SpecDiagnostic[] = document.errors.map((error) => {
      const position = error.linePos?.[0];
      // The reader appends " at line N, column M:" and a code frame; the diagnostic carries the position.
      const first = error.message.split("\n")[0] ?? error.message;
      const cut = first.indexOf(" at line ");
      return {
        code: AM4402,
        severity: "error",
        message: `Not valid YAML or JSON: ${cut === -1 ? first : first.slice(0, cut)}.`,
        file: path,
        line: position?.line,
        column: position?.col,
      };
    });
    throw new SpecError(diagnostics);
  }

  return {
    path,
    data: document.toJS({ maxAliasCount: 100 }) as JsonValue,
    locate: makeLocator(document, lineCounter),
  };
};
