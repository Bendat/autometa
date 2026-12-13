import path from "node:path";

import { isFrameworkStackFile } from "@autometa/errors/node";

interface NormalizedFrame {
  readonly text: string;
  readonly framework: boolean;
}

/**
 * The stack lines to print under an error: the project's frames, in order, with the framework's and Node's
 * dropped. The framework rule is the one the executor uses to place a failure's code frame (`@autometa/errors`),
 * so the frame the report points at is always one of the frames printed here. When every frame is the
 * framework's, they are all printed. At most `limit` are printed; `truncated` says more were left out.
 */
export function formatStackLines(
  lines: readonly string[],
  limit: number
): { lines: string[]; truncated: boolean } {
  const cwd = process.cwd();
  const max = Math.max(limit, 0);
  const frames: NormalizedFrame[] = lines.map((line) => {
    const info = normalizeStackLine(line.trimEnd(), cwd);
    return { text: info.text, framework: isFrameworkFrame(line, info.absolutePath) };
  });

  const shown = filterFrameworkFrames(frames);
  if (max && shown.length > max) {
    return { lines: shown.slice(0, max), truncated: true };
  }
  return { lines: shown, truncated: false };
}

export function partitionErrorLines(lines: readonly string[]): {
  messageLines: string[];
  stackLines: string[];
} {
  const messageLines: string[] = [];
  const stackLines: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (isStackLine(trimmed)) {
      stackLines.push(line);
    } else {
      messageLines.push(line);
    }
  }

  while (messageLines.length > 0) {
    const last = messageLines[messageLines.length - 1];
    if (!last || last.trim().length === 0) {
      messageLines.pop();
      continue;
    }
    break;
  }

  return { messageLines, stackLines };
}

function normalizeStackLine(
  line: string,
  cwd: string
): { text: string; absolutePath?: string } {
  // eslint-disable-next-line no-useless-escape
  const stackRegex = /(.*?\()?(?<filepath>(?:[a-zA-Z]:)?[\\/][^:\)]+)(?<position>:\d+:\d+)(\))?/;
  const match = line.match(stackRegex);

  if (!match || !match.groups) {
    return { text: line };
  }

  const { filepath, position } = match.groups as { filepath: string; position: string };
  const absolute = path.normalize(filepath);
  const relative = path.relative(cwd, absolute) || absolute;

  return {
    text: line.replace(`${filepath}${position}`, `${relative}${position}`),
    absolutePath: absolute,
  };
}

/** A frame is the framework's (or Node's) by the same rule that places a failure's code frame. */
function isFrameworkFrame(line: string, absolutePath: string | undefined): boolean {
  // Checked first: a `node:internal/...` location also matches the path pattern, on the part after its first slash.
  if (/(?:\(|\bat )node:/.test(line)) {
    return true;
  }
  return absolutePath !== undefined && isFrameworkStackFile(absolutePath);
}

function filterFrameworkFrames(frames: NormalizedFrame[]): string[] {
  const project = frames.filter((frame) => !frame.framework);
  return (project.length > 0 ? project : frames).map((frame) => frame.text);
}

function isStackLine(line: string): boolean {
  if (!line) {
    return false;
  }
  if (line.startsWith("at ")) {
    return true;
  }
  return /\((?:[a-zA-Z]:)?[^():]+:\d+:\d+\)$/.test(line);
}
