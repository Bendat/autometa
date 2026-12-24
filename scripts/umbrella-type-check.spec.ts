import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * The umbrella re-exports the other packages, so its type-check reads them as a consumer does: through the declarations
 * they publish. A path to another package's source would compile that source under the umbrella's compiler options, and
 * fail where the package's own type-check passes (the cli is compiled with the DOM lib, the umbrella is not).
 */

const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..", "packages", "autometa");

function pathTargets(configName: string): string[] {
  const configPath = join(packageDir, configName);
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(read.config, ts.sys, packageDir, undefined, configPath);
  const base = options.baseUrl ?? String(options["pathsBasePath"] ?? packageDir);
  return Object.values(options.paths ?? {})
    .flat()
    // Forward slashes on every platform, so the check below reads a Windows path (`..\\cli\\src`) the same way.
    .map((target) => relative(packageDir, resolve(base, target)).split(sep).join("/"));
}

describe("the umbrella's type-check", () => {
  it.each(["tsconfig.json", "tsconfig.dev.json"])("maps no import in %s into another package's source", (config) => {
    const outside = pathTargets(config).filter((target) => target.startsWith("..") && /(^|\/)src(\/|$)/u.test(target));

    expect(outside).toEqual([]);
  });
});
