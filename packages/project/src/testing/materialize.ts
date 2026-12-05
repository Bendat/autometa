import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { ConformanceProject } from "./types";

/**
 * Writes a project's files under `directory` and returns it. `extraFiles` are added on top, for a
 * host's own runner config. The directory should sit below a `node_modules` that holds the packages
 * the step files import (`@autometa/runner` and friends).
 */
export const materializeProject = (
  project: ConformanceProject,
  directory: string,
  extraFiles: Readonly<Record<string, string>> = {}
): string => {
  for (const [path, content] of Object.entries({ ...project.files, ...extraFiles })) {
    const target = join(directory, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return directory;
};
