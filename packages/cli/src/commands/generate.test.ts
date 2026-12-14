import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCliProgram } from "../index";

import { generateOpenapi, loadOpenapiRunner } from "./generate";

const CAFE = `openapi: 3.0.3
info:
  title: Cafe
  version: 1.0.0
paths:
  /menu:
    get:
      operationId: listMenu
      responses:
        '200':
          description: The menu.
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: '#/components/schemas/Item'
components:
  schemas:
    Item:
      type: object
      required: [name]
      properties:
        name:
          type: string
`;

const CONFIG = `import { defineConfig } from "@autometa/config";

export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    openapi: { specs: { cafe: { source: "specs/cafe.yaml" }, bar: { source: "specs/bar.yaml" } } },
  },
  environments: {
    staging: { openapi: { specs: { cafe: { source: "specs/cafe.staging.yaml" } } } },
  },
});
`;

/** A project inside this package, so its config can import `@autometa/config` the way a real one does. */
const makeProject = (files: Record<string, string>): string => {
  const base = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".tmp-test-projects-generate");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "generate-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
};

describe("loadOpenapiRunner", () => {
  it("loads the runner of the installed package", async () => {
    expect(typeof (await loadOpenapiRunner()).runGenerateOpenapi).toBe("function");
  });

  it.each(["ERR_MODULE_NOT_FOUND", "MODULE_NOT_FOUND"])("says how to install the package when the import fails with %s", async (code) => {
    await expect(
      loadOpenapiRunner(() => Promise.reject(Object.assign(new Error("Cannot find package"), { code })))
    ).rejects.toMatchObject({
      exitCode: 2,
      message: "AM4412: @autometa/openapi is not installed. Add it to the project: pnpm add -D @autometa/openapi",
    });
  });

  it("passes on any other failure as it is", async () => {
    const failure = new Error("syntax error in the runner");
    await expect(loadOpenapiRunner(() => Promise.reject(failure))).rejects.toBe(failure);
  });
});

describe("autometa generate openapi", () => {
  let dir: string;

  beforeEach(() => {
    dir = makeProject({
      "autometa.config.ts": CONFIG,
      "specs/cafe.yaml": CAFE,
      "specs/cafe.staging.yaml": CAFE.replace("name:\n          type: string", "name:\n          type: string\n        size:\n          type: string"),
      "specs/bar.yaml": CAFE.replace("Cafe", "Bar").replace("listMenu", "listDrinks"),
    });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", ".tmp-test-projects-generate"), { recursive: true, force: true });
  });

  it("generates every configured spec under src/generated/openapi/<name>", async () => {
    const outcome = await generateOpenapi({ cwd: dir });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stdout).toEqual([
      "cafe: specs/cafe.yaml -> src/generated/openapi/cafe: 4 written",
      "bar: specs/bar.yaml -> src/generated/openapi/bar: 4 written",
    ]);
    expect(outcome.stderr).toEqual([]);
    expect(readdirSync(join(dir, "src/generated/openapi/cafe")).sort()).toEqual(["index.ts", "schemas.ts", "spec.ts", "types.ts"]);
    expect(readFileSync(join(dir, "src/generated/openapi/cafe/types.ts"), "utf8")).toContain("export type ListMenuResponse200 = Item[];");
  });

  describe("the package the generated code imports from", () => {
    const importsOf = (name: string): string[] =>
      ["spec.ts", "schemas.ts"].map((file) => /from "(@autometa\/[^"]+)";/.exec(readFileSync(join(dir, "src/generated/openapi", name, file), "utf8"))?.[1] ?? "");

    /** What `@autometa/autometa` looks like in a project's node_modules: an exports-only package with an `./openapi` subpath. */
    const installUmbrella = (): void => {
      const root = join(dir, "node_modules/@autometa/autometa");
      mkdirSync(root, { recursive: true });
      writeFileSync(
        join(root, "package.json"),
        JSON.stringify({ name: "@autometa/autometa", version: "0.0.0", exports: { "./openapi": { require: "./openapi.cjs", default: "./openapi.js" } } })
      );
    };

    it("is @autometa/openapi in a project that does not have @autometa/autometa", async () => {
      await generateOpenapi({ cwd: dir });
      expect(importsOf("cafe")).toEqual(["@autometa/openapi", "@autometa/openapi"]);
      expect((await generateOpenapi({ cwd: dir, check: true })).exitCode).toBe(0);
    });

    it("is @autometa/autometa/openapi in a project that has it, and --check compares with that", async () => {
      installUmbrella();
      await generateOpenapi({ cwd: dir });
      expect(importsOf("cafe")).toEqual(["@autometa/autometa/openapi", "@autometa/autometa/openapi"]);
      expect((await generateOpenapi({ cwd: dir, check: true })).exitCode).toBe(0);
    });

    it("is @autometa/openapi when the installed @autometa/autometa has no ./openapi export", async () => {
      const root = join(dir, "node_modules/@autometa/autometa");
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@autometa/autometa", exports: { ".": "./index.js" } }));
      await generateOpenapi({ cwd: dir });
      expect(importsOf("cafe")).toEqual(["@autometa/openapi", "@autometa/openapi"]);
    });

    it("makes --check report drift when the project gained or lost @autometa/autometa since the files were written", async () => {
      await generateOpenapi({ cwd: dir });
      installUmbrella();
      expect((await generateOpenapi({ cwd: dir, check: true })).exitCode).toBe(1);
    });

    it("looks from the project root, not from where the command runs", async () => {
      installUmbrella();
      mkdirSync(join(dir, "sub"));
      await generateOpenapi({ cwd: join(dir, "sub"), configPath: join(dir, "autometa.config.ts") });
      expect(importsOf("cafe")).toEqual(["@autometa/autometa/openapi", "@autometa/autometa/openapi"]);
    });
  });

  it("prints a config warning (AM1004) on stderr, for a key that is ignored", async () => {
    writeFileSync(join(dir, "autometa.config.ts"), CONFIG.replace('runner: "vitest",', 'runner: "vitest",\n    experimental: true,'));
    const outcome = await generateOpenapi({ cwd: dir });
    expect(outcome.exitCode).toBe(0);
    expect(outcome.stderr[0]).toMatch(/^AM1004 warning: Unknown config key .*experimental/);
  });

  it("names the code and the config file when an environment adds a spec without a source (AM4416)", async () => {
    writeFileSync(
      join(dir, "autometa.config.ts"),
      CONFIG.replace('cafe: { source: "specs/cafe.staging.yaml" }', 'extra: { validate: "warn" }')
    );
    await expect(generateOpenapi({ cwd: dir, environment: "staging" })).rejects.toMatchObject({
      exitCode: 2,
      code: "AM4416",
      message: expect.stringMatching(/^AM4416: openapi\.specs\.extra has no "source".*\(config file: .*autometa\.config\.ts\)$/),
    });
  });

  it("generates only the specs named", async () => {
    const outcome = await generateOpenapi({ cwd: dir, specs: ["bar"] });
    expect(outcome.stdout).toEqual(["bar: specs/bar.yaml -> src/generated/openapi/bar: 4 written"]);
    expect(existsSync(join(dir, "src/generated/openapi/cafe"))).toBe(false);
  });

  it("reads the spec the environment names", async () => {
    await generateOpenapi({ cwd: dir, specs: ["cafe"], environment: "staging" });
    expect(readFileSync(join(dir, "src/generated/openapi/cafe/types.ts"), "utf8")).toContain("size?: string;");
  });

  it("with --check, passes when up to date and exits 1 with a finding per file when not", async () => {
    await generateOpenapi({ cwd: dir });
    expect(await generateOpenapi({ cwd: dir, check: true })).toEqual({
      exitCode: 0,
      stdout: ["cafe: src/generated/openapi/cafe is up to date", "bar: src/generated/openapi/bar is up to date"],
      stderr: [],
    });

    writeFileSync(join(dir, "specs/bar.yaml"), readFileSync(join(dir, "specs/bar.yaml"), "utf8").replace("type: string", "type: integer"));
    const drifted = await generateOpenapi({ cwd: dir, check: true });
    expect(drifted.exitCode).toBe(1);
    expect(drifted.stdout).toEqual(["cafe: src/generated/openapi/cafe is up to date"]);
    expect(drifted.stderr).toHaveLength(4);
    expect(drifted.stderr[0]).toBe(
      'AM4410 src/generated/openapi/bar/index.ts This generated file is out of date with the spec. Run "pnpm exec autometa generate openapi" to update it.'
    );
  });

  it("names the specs there are when one is not configured", async () => {
    await expect(generateOpenapi({ cwd: dir, specs: ["pub"] })).rejects.toMatchObject({
      exitCode: 2,
      message: 'AM4411 No OpenAPI spec named "pub" in the config. Configured: cafe, bar.',
    });
  });

  it("is a usage error when the config has no openapi section", async () => {
    writeFileSync(join(dir, "autometa.config.ts"), CONFIG.replace(/openapi:.*\n/, ""));
    await expect(generateOpenapi({ cwd: dir })).rejects.toMatchObject({ exitCode: 2 });
  });

  describe("as a command", () => {
    let out: string[];
    let err: string[];
    let previousExitCode: typeof process.exitCode;

    beforeEach(() => {
      out = [];
      err = [];
      previousExitCode = process.exitCode;
      vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void out.push(args.join(" ")));
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void err.push(args.join(" ")));
      vi.spyOn(process, "cwd").mockReturnValue(dir);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      process.exitCode = previousExitCode;
    });

    const run = async (...args: string[]) => {
      const program = await createCliProgram();
      await program.parseAsync(["node", "autometa", "generate", "openapi", ...args]);
    };

    it("prints what it did and leaves the exit code at 0", async () => {
      process.exitCode = undefined;
      await run("cafe");
      expect(out).toEqual(["cafe: specs/cafe.yaml -> src/generated/openapi/cafe: 4 written"]);
      expect(process.exitCode).toBe(0);
    });

    it("exits 1 on drift under --check, printing the findings on stderr", async () => {
      await run();
      writeFileSync(join(dir, "specs/cafe.yaml"), CAFE.replace("listMenu", "listItems"));
      await run("--check");
      expect(process.exitCode).toBe(1);
      expect(err.length).toBeGreaterThan(0);
      expect(err.every((line) => line.startsWith("AM4410 src/generated/openapi/cafe/"))).toBe(true);
    });

    it("exits 2 with the spec's problems, all of them", async () => {
      writeFileSync(join(dir, "specs/bar.yaml"), "openapi: 3.0.3\ninfo: {title: Bar}\npaths: {}\n");
      await run("bar");
      expect(process.exitCode).toBe(2);
      expect(err.join("\n")).toContain('AM4404 specs/bar.yaml:2:1 info is missing the required property "version"');
    });

    it("passes -c and -e on to the config", async () => {
      writeFileSync(join(dir, "other.config.ts"), CONFIG.replace("specs/cafe.yaml", "specs/cafe.staging.yaml"));
      await run("-c", "other.config.ts", "cafe");
      expect(readFileSync(join(dir, "src/generated/openapi/cafe/types.ts"), "utf8")).toContain("size?: string;");
      rmSync(join(dir, "src"), { recursive: true });
      await run("-e", "staging", "cafe");
      expect(readFileSync(join(dir, "src/generated/openapi/cafe/types.ts"), "utf8")).toContain("size?: string;");
    });

    it.each([
      ["a different case", 'Cafe: { source: "specs/cafe.yaml" }'],
      ["a trailing dot", '"cafe.": { source: "specs/cafe.yaml" }'],
    ])("exits 2 with AM4417 and the config file when two spec names differ only by %s", async (_label, extra) => {
      writeFileSync(join(dir, "autometa.config.ts"), CONFIG.replace('bar: { source: "specs/bar.yaml" }', extra));
      await run();
      expect(process.exitCode).toBe(2);
      const text = err.join("\n");
      expect(text).toContain("AM4417 error: The OpenAPI specs");
      expect(text).toContain("autometa.config.ts");
      expect(text).toContain("error-codes#am4417");
      expect(text).not.toContain("ZodError");
      expect(existsSync(join(dir, "src/generated/openapi"))).toBe(false);
    });

    it("exits 2 with AM4417 for `list` as well", async () => {
      writeFileSync(join(dir, "autometa.config.ts"), CONFIG.replace('bar: { source: "specs/bar.yaml" }', 'Cafe: { source: "specs/cafe.yaml" }'));
      const program = await createCliProgram();
      await program.parseAsync(["node", "autometa", "list"]);
      expect(process.exitCode).toBe(2);
      expect(err.join("\n")).toContain("AM4417");
    });

    it("reports a config that throws while loading as AM1002 with exit code 3", async () => {
      writeFileSync(join(dir, "autometa.config.ts"), "throw new Error('broken config');\n");
      await run();
      expect(process.exitCode).toBe(3);
      expect(err.join("\n")).toContain("AM1002");
      expect(err.join("\n")).toContain("broken config");
    });
  });
});
