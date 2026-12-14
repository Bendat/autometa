import { sharedState } from "@autometa/errors";
import { getRegistry } from "@autometa/suite-tree";
import { isAbsolute, relative } from "node:path";

/** What `@autometa/project` records, as shared state (D-114), before it imports a project's step files. */
interface ProjectRootState {
  readonly root: string;
}

// `@autometa/project` keeps it. This package cannot depend on it, so it reads the state the way the contract allows.
const projectRoot = sharedState<ProjectRootState>("@autometa/project/root", 2, "@autometa/http");

/** The folder a project's paths are shown from: the tree's env context once there is one, else the root the project recorded. */
function rootOf(): string {
  return getRegistry().envContext?.root ?? projectRoot.read()?.root ?? process.cwd();
}

/**
 * The place a mapping is named in a message: `file:line` with the file relative to the project root when it is inside it,
 * and `/` on every platform. It is worked out when the message is built, not when the mapping is defined, because a host
 * imports step files before the tree knows the project. A location that is already relative is left as it is.
 */
export function displayLocation(location: string): string {
  const match = /^(.*?)(:\d+)?$/u.exec(location);
  const file = match?.[1] ?? location;
  const line = match?.[2] ?? "";
  if (!isAbsolute(file)) {
    return `${file.replace(/\\/g, "/")}${line}`;
  }
  const shown = relative(rootOf(), file);
  const named = shown === "" || shown.startsWith("..") || isAbsolute(shown) ? file : shown;
  return `${named.replace(/\\/g, "/")}${line}`;
}
