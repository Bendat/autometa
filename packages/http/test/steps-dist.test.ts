import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { afterAll, describe, expect, it } from "vitest";

/**
 * Where a mapped step is, read from the built files, as a project loads them (K3). The package registers the steps of a
 * mapping on the project's behalf, and the build splits shared code into `dist/chunk-*.js`; neither the step's own
 * `source` nor the location a failure prints may be a line of `@autometa/http`, whichever file of the build ran and
 * wherever the package is installed (the workspace's `packages/http`, or a project's `node_modules/@autometa/http`).
 * Skipped where the package was not built (CI builds before it tests).
 */
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(packageRoot, "dist");
const built =
  existsSync(join(dist, "steps", "index.js")) && existsSync(join(dist, "steps", "index.cjs")) && existsSync(join(dist, "index.js"));

const scratch: string[] = [];
afterAll(() => {
  for (const dir of scratch) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** The project's `node_modules`: the package's own dependencies linked in (the same copies the build loads), and, when asked, a copy of the build. */
function install(project: string, copy: boolean): void {
  const modules = join(packageRoot, "node_modules");
  mkdirSync(join(project, "node_modules"), { recursive: true });
  for (const entry of readdirSync(modules).filter((name) => !name.startsWith("."))) {
    if (entry.startsWith("@")) {
      mkdirSync(join(project, "node_modules", entry), { recursive: true });
      for (const inner of readdirSync(join(modules, entry))) {
        symlinkSync(realpathSync(join(modules, entry, inner)), join(project, "node_modules", entry, inner), "junction");
      }
    } else {
      symlinkSync(realpathSync(join(modules, entry)), join(project, "node_modules", entry), "junction");
    }
  }
  if (copy) {
    const installed = join(project, "node_modules", "@autometa", "http");
    mkdirSync(installed, { recursive: true });
    cpSync(dist, join(installed, "dist"), { recursive: true });
    cpSync(join(packageRoot, "package.json"), join(installed, "package.json"));
  }
}

type Format = "esm" | "cjs";

/** The mapping file, which is the project's, and what a child process reports having loaded it. */
function mapping(format: Format, steps: string): string {
  const imports =
    format === "esm"
      ? `import * as steps from ${JSON.stringify(steps)};\nimport * as suiteTree from "@autometa/suite-tree";`
      : `const steps = require(${JSON.stringify(steps)});\nconst suiteTree = require("@autometa/suite-tree");`;
  return [
    imports,
    "const attempt = (actions) => {",
    "  try {",
    '    return steps.defineHttpSteps("cafe-mapped", {',
    '      responses: { order: "Place Order" },',
    "      actions,",
    '      checks: { "the order was placed": { response: "order", status: 201 } },',
    "    });",
    "  } catch (error) {",
    "    return error;",
    "  }",
    "};",
    'const good = attempt({ "I place an order": { request: "POST /orders", storeAs: "order" } });',
    'const bad = attempt({ "I place an order": { request: "POST /orders", storeAs: "oder" } });',
    "console.log(JSON.stringify({",
    "  sources: suiteTree.readPack(good).steps.map((step) => step.source),",
    "  location: bad.location,",
    "  code: bad.code,",
    "}));",
    "",
  ].join("\n");
}

interface Report {
  readonly sources: readonly { readonly file?: string; readonly line?: number }[];
  readonly location: string | undefined;
  readonly code: string;
}

function run(project: string, format: Format, steps: string): Report {
  const file = join(project, "app", format === "esm" ? "mapping.mjs" : "mapping.cjs");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(join(project, "app", "package.json"), JSON.stringify({ name: "cafe-app", private: true }));
  writeFileSync(file, mapping(format, steps));
  const output = execFileSync(process.execPath, [file], { encoding: "utf8", cwd: join(project, "app") });
  return JSON.parse(output.trim().split("\n").pop() as string) as Report;
}

const posix = (path: string): string => path.replace(/\\/g, "/");

const installs = [
  ["the workspace's build", false],
  ["a copy installed in node_modules", true],
] as const;

describe.skipIf(!built).each(["esm", "cjs"] as const)("a mapped step in the built %s files", (format) => {
  const entry = (): string =>
    format === "esm" ? pathToFileURL(join(dist, "steps", "index.js")).href : join(dist, "steps", "index.cjs");

  /** Loads the build the way `copy` says, in a project folder of its own, and runs the mapping file against it. */
  function load(copy: boolean): { readonly report: Report; readonly file: string } {
    const project = realpathSync(mkdtempSync(join(tmpdir(), "autometa-steps-dist-")));
    scratch.push(project);
    install(project, copy);
    const report = run(project, format, copy ? "@autometa/http/steps" : entry());
    return { report, file: join(project, "app", format === "esm" ? "mapping.mjs" : "mapping.cjs") };
  }

  it.each(installs)("names the mapping file in a failure of the definition, from %s", (_name, copy) => {
    const { report, file } = load(copy);
    expect(report.code).toBe("AM4501");
    // The child runs in the project's folder, which is where a project's paths are shown from.
    expect(report.location).toBe(`${posix(basename(file))}:${report.sources[0]?.line}`);
  });

  it.each(installs)("locates each step in the mapping file, from %s", (_name, copy) => {
    const { report, file } = load(copy);
    expect(report.sources).toHaveLength(2);
    for (const source of report.sources) {
      expect(posix(source.file ?? "")).toBe(posix(file));
      expect(source.line).toBeGreaterThan(0);
    }
  });
});
