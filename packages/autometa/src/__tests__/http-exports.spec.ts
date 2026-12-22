import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { HTTPError as packageHTTPError } from "@autometa/http";
import * as httpPackage from "@autometa/http";
import * as httpRunner from "@autometa/http/runner";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import * as root from "../index";
import * as http from "../http";

import { COMPILE_TIMEOUT_MS } from "../../../../shared-configs/test-timeouts";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Names the root does not take from HTTP, with the reason. `StatusCode` is also a type of `@autometa/status-codes`,
 * which the root has always exported under that name; the HTTP one is `HttpStatusCode` in the root.
 */
const HTTP_NAMES_RENAMED_IN_ROOT: Readonly<Record<string, string>> = { StatusCode: "HttpStatusCode" };

/** Every name (types included) a module exports, read by the compiler from the source. */
function exportedNames(program: ts.Program, symbolOf: (checker: ts.TypeChecker) => ts.Symbol | undefined): string[] {
  const checker = program.getTypeChecker();
  const symbol = symbolOf(checker);
  if (symbol === undefined) throw new Error("module not found");
  return checker.getExportsOfModule(symbol).map((exported) => exported.getName());
}

function createProgram(): ts.Program {
  const configPath = join(packageRoot, "tsconfig.dev.json");
  const config = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, packageRoot);
  return ts.createProgram({
    rootNames: [join(packageRoot, "src", "index.ts"), join(packageRoot, "src", "http.ts")],
    options: { ...parsed.options, noEmit: true },
  });
}

describe("the root of @autometa/autometa carries everything @autometa/http and @autometa/http/runner export", () => {
  it("has every value, and it is the same value", () => {
    const rootValues = root as Record<string, unknown>;
    const missing: string[] = [];
    const different: string[] = [];
    for (const source of [httpPackage, httpRunner] as Array<Record<string, unknown>>) {
      for (const [name, value] of Object.entries(source)) {
        if (!(name in rootValues)) missing.push(name);
        else if (rootValues[name] !== value) different.push(name);
      }
    }
    expect({ missing, different }).toEqual({ missing: [], different: [] });
  });

  it("has every type as well, found by the compiler (a name both packages export would be dropped without a word)", () => {
    const program = createProgram();
    const fromPackages = new Set<string>();
    const httpSource = program.getSourceFile(join(packageRoot, "src", "http.ts"));
    for (const statement of httpSource?.statements ?? []) {
      if (!ts.isExportDeclaration(statement)) continue;
      const specifier = statement.moduleSpecifier;
      if (specifier === undefined) continue;
      for (const name of exportedNames(program, (checker) => checker.getSymbolAtLocation(specifier))) {
        fromPackages.add(name);
      }
    }
    const inRoot = new Set(
      exportedNames(program, (checker) => {
        const source = program.getSourceFile(join(packageRoot, "src", "index.ts"));
        return source === undefined ? undefined : checker.getSymbolAtLocation(source);
      })
    );
    const inHttpModule = new Set(
      exportedNames(program, (checker) => {
        const source = httpSource;
        return source === undefined ? undefined : checker.getSymbolAtLocation(source);
      })
    );

    expect(fromPackages.size).toBeGreaterThan(100);
    const missingFromRoot = [...fromPackages].filter((name) => !inRoot.has(HTTP_NAMES_RENAMED_IN_ROOT[name] ?? name));
    const missingFromHttpModule = [...fromPackages].filter((name) => !inHttpModule.has(name));
    expect({ missingFromRoot, missingFromHttpModule }).toEqual({ missingFromRoot: [], missingFromHttpModule: [] });
  }, COMPILE_TIMEOUT_MS);
});

/**
 * The bundle is where a root export can go missing without a type error: a bundler drops `export *` that passes through
 * a file whose own exports are all `export *`. These load the built files in plain Node, so they run when the package is
 * built (`pnpm build`) and are skipped when it is not.
 */
describe.skipIf(!existsSync(join(packageRoot, "dist", "index.cjs")))("the built root carries the HTTP surface", () => {
  const names = ["HTTP", "HTTPError", "httpClient", "httpMatchers", "capturePlugin", "createFetchTransport", "scenarioExchanges"];
  // The code is fixed text; the module to load and the names arrive as arguments, so no path is ever written into code
  // (a Windows path is not a URL `import()` accepts, and a path with a quote in it would break the code).
  const probe = (code: string, target: string): string => {
    const result = spawnSync(process.execPath, ["-e", code, target, JSON.stringify(names)], {
      cwd: packageRoot,
      encoding: "utf8",
    });
    expect(result.stderr).toBe("");
    return result.stdout.trim();
  };
  const report = "console.log(JSON.stringify(JSON.parse(process.argv[2]).filter((n) => typeof m[n] === 'undefined')))";

  it("exports them from the ES module build", () => {
    const target = pathToFileURL(join(packageRoot, "dist", "index.js")).href;
    expect(probe(`import(process.argv[1]).then((m) => { ${report} })`, target)).toBe("[]");
  });

  it("exports them from the CommonJS build", () => {
    expect(probe(`const m = require(process.argv[1]); ${report}`, join(packageRoot, "dist", "index.cjs"))).toBe("[]");
  });
});

describe("@autometa/autometa/http keeps the HTTP module", () => {
  it("exports the client, its errors, its matchers and its capture plugin", () => {
    expect(typeof http.HTTP).toBe("function");
    expect(typeof http.httpClient).toBe("function");
    expect(typeof http.capturePlugin).toBe("function");
    expect(http.httpMatchers).toBeDefined();
    expect(typeof http.HTTPError).toBe("function");
  });

  it("re-exports the same error classes as @autometa/http, so `instanceof` agrees across both imports", () => {
    expect(http.HTTPError).toBe(packageHTTPError);
    expect(Object.getPrototypeOf(http.HTTPTransportError.prototype)).toBe(http.HTTPError.prototype);
  });

  it("a client built by the subpath's httpClient is HTTP, and its failures are HTTPError", async () => {
    // Nothing listens on port 1, so the call fails at once.
    const fixture = http.httpClient({ baseUrl: "http://127.0.0.1:1" }) as unknown as { factory(world: object): http.HTTP };
    const client = fixture.factory({ cleanup: { add: () => undefined } });
    expect(client).toBeInstanceOf(http.HTTP);
    await expect(client.route("probe").get()).rejects.toBeInstanceOf(http.HTTPError);
    await expect(client.route("probe").get()).rejects.toBeInstanceOf(http.HTTPTransportError);
  });
});

describe("the HTTP matchers through @autometa/autometa/http", () => {
  it("exports httpMatchers beside httpClient, for a tree that opts in with ...httpMatchers", () => {
    expect(Object.keys(http.httpMatchers)).toEqual(["toHaveStatus", "toHaveHeader", "toBeCacheable", "toHaveCorrelationId"]);
  });
});
