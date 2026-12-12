import path from "node:path";

import type { SourceLocation } from "@autometa/errors";
import { toPosix } from "@autometa/project/pure";

export function formatSourceLocation(location: SourceLocation): string {
  return `${relativePath(location.filePath)}:${location.start.line}:${location.start.column}`;
}

/** A path as the reporter shows it: relative to the working folder, with forward slashes on every platform. */
export function relativePath(filePath: string): string {
  const cwd = process.cwd();
  const relative = path.relative(cwd, filePath);
  return toPosix(relative || filePath);
}
