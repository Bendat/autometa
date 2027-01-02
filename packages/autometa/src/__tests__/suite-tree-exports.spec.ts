import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** Every name (types included) a source file of this package exports, read by the compiler. */
function exportsOf(program: ts.Program, file: string): Set<string> {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(join(packageRoot, "src", file));
  const symbol = source === undefined ? undefined : checker.getSymbolAtLocation(source);
  if (symbol === undefined) throw new Error(`${file} not found`);
  return new Set(checker.getExportsOfModule(symbol).map((exported) => exported.getName()));
}

describe("the root of @autometa/autometa carries every name its suite-tree module exports", () => {
  it("leaves none out, so a type the world hands out (`Unique`, `RunInfo`) can be named from the root", () => {
    const configPath = join(packageRoot, "tsconfig.dev.json");
    const config = ts.readConfigFile(configPath, ts.sys.readFile);
    const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageRoot);
    const program = ts.createProgram({
      rootNames: [join(packageRoot, "src", "index.ts"), join(packageRoot, "src", "suite-tree.ts")],
      options: { ...parsed.options, noEmit: true },
    });
    const inRoot = exportsOf(program, "index.ts");
    const missing = [...exportsOf(program, "suite-tree.ts")].filter((name) => !inRoot.has(name)).sort();

    expect(missing).toEqual([]);
    // The type of the world's `cleanup`, for a helper that takes it.
    expect(inRoot.has("Cleanup")).toBe(true);
  }, COMPILE_TIMEOUT_MS);
});
