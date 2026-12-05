import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { defineConfig } from "@autometa/config";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadProject, loadProjectSync, resolveLoadedProject } from "../load";
import { AM1001, AM1002, AM1004, ProjectError } from "../diagnostics";
import { expandRoots, expandRootsSync, toGlobPatterns } from "../roots";

let base: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "autometa-load-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const write = (root: string, files: Record<string, string>): string => {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, ...path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return root;
};

const CONFIG = (extra = ""): string => `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] }${extra} },
  environments: { alt: { roots: { steps: ["steps/alt"] } }, other: {} },
});
`;

const FEATURE = `@top
Feature: Loading
  Scenario: Plain
    Given a thing

  Scenario Outline: Many
    Given a <x>
    Examples:
      | x |
      | 1 |
      | 2 |
    Examples:
      | x |
      | 3 |

  Rule: A rule
    @ruled
    Scenario: Inside
      Given a thing
`;

describe("loadProject", () => {
  it("loads the config, lists the roots' files and parses the features, with no step files run", async () => {
    const root = write(join(base, "static"), {
      "autometa.config.ts": CONFIG(),
      "features/loading.feature": FEATURE,
      "steps/a.steps.ts": "throw new Error('a static load must not import step files');\n",
      "steps/b.steps.ts": "export {};\n",
      "steps/types.d.ts": "export {};\n",
      "steps/readme.md": "not code\n",
    });
    const loaded = await loadProject({ cwd: root, env: {} });

    expect(loaded.root).toBe(root);
    expect(loaded.configPath).toBe(join(root, "autometa.config.ts"));
    expect(loaded.input.files).toEqual({
      events: [],
      support: [],
      steps: ["steps/a.steps.ts", "steps/b.steps.ts"],
    });
    expect(Object.keys(loaded.input.fileHashes ?? {})).toEqual(["steps/a.steps.ts", "steps/b.steps.ts"]);
    expect(loaded.input.configFile?.hash).toMatch(/^[0-9a-f]{40}$/u);
    expect(loaded.live).toBeUndefined();
    expect(loaded.input.definitions).toBe(false);

    const [feature] = loaded.input.features;
    expect(feature?.uri).toBe("features/loading.feature");
    expect(feature?.tags).toEqual(["@top"]);
    expect(feature?.scenarios?.map((scenario) => [scenario.name, scenario.kind, scenario.examples, scenario.rule])).toEqual([
      ["Plain", "scenario", undefined, undefined],
      ["Many", "outline", 3, undefined],
      ["Inside", "scenario", undefined, "A rule"],
    ]);
    expect(feature?.scenarios?.[2]?.tags).toEqual(["@top", "@ruled"]);
    expect(loaded.parsedFeatures.get("features/loading.feature")?.name).toBe("Loading");

    const model = resolveLoadedProject(loaded, { tags: "@ruled" });
    expect(model.features[0]?.scenarios.map((scenario) => scenario.selected)).toEqual([false, false, true]);
    expect(model.config.data).toMatchObject({ runner: "vitest", roots: { steps: ["steps"] } });
  });

  it("resolves the profile from the flag, the environment variable, then the config's default, and names the others", async () => {
    const root = write(join(base, "profiles"), { "autometa.config.ts": CONFIG(), "features/f.feature": "Feature: F\n", "steps/x.ts": "" });
    expect((await loadProject({ cwd: root, env: {} })).input.profile).toEqual({
      name: "default",
      source: "default",
      available: ["default", "alt", "other"],
    });
    expect((await loadProject({ cwd: root, env: { AUTOMETA_ENVIRONMENT: "other" } })).input.profile).toMatchObject({
      name: "other",
      source: "env-var",
    });
    const flagged = await loadProject({ cwd: root, profile: "alt", env: { AUTOMETA_ENVIRONMENT: "other" } });
    expect(flagged.input.profile).toMatchObject({ name: "alt", source: "flag" });
    expect(flagged.input.files?.steps).toEqual([]);
  });

  it("lets an explicit tags option override test.tagFilter in the resolved config, as --tags does", async () => {
    const root = write(join(base, "tags-option"), {
      "autometa.config.ts": CONFIG(", test: { tagFilter: \"@configured\" }"),
      "features/f.feature": "Feature: F\n",
      "steps/x.ts": "",
    });
    const tagFilter = async (options: Parameters<typeof loadProject>[0]): Promise<unknown> =>
      ((await loadProject({ cwd: root, ...options })).input.configData as { test?: { tagFilter?: unknown } }).test?.tagFilter;

    expect(await tagFilter({ env: {} })).toBe("@configured");
    expect(await tagFilter({ env: {}, tags: " @smoke and not @slow " })).toBe("@smoke and not @slow");
    // Blank means "not given".
    expect(await tagFilter({ env: {}, tags: "  " })).toBe("@configured");
  });

  it("reports a profile chosen by the config's own selector as such", async () => {
    const root = write(join(base, "selector"), {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } },
  environments: { ci: {} },
  environment: (selector) => selector.defaultTo("ci"),
});
`,
      "features/f.feature": "Feature: F\n",
      "steps/x.ts": "",
    });
    expect((await loadProject({ cwd: root, env: {} })).input.profile).toMatchObject({ name: "ci", source: "selector" });
  });

  it("can skip parsing features and hashing, and takes a config the caller already loaded", async () => {
    const root = write(join(base, "light"), { "features/f.feature": "Feature: F\n", "steps/x.ts": "export {};\n" });
    const config = defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });
    const loaded = await loadProject({
      loaded: { config, path: join(root, "autometa.config.ts") },
      features: false,
      fingerprints: false,
    });
    expect(loaded.root).toBe(root);
    expect(loaded.input.features).toEqual([]);
    expect(loaded.input.fileHashes).toBeUndefined();
    expect(loaded.input.configFile).toEqual({ path: join(root, "autometa.config.ts") });
  });

  it("imports the files in load order and collects what they register when asked for definitions", async () => {
    const root = write(join(base, "definitions"), {
      "autometa.config.ts": CONFIG(", events: [\"events\"]"),
      "features/f.feature": "Feature: F\n",
      "events/e.ts": "export {};\n",
      "steps/a.ts": "export {};\n",
    });
    const imported: string[] = [];
    const loaded = await loadProject({
      cwd: root,
      env: {},
      definitions: true,
      importFile: (file) => {
        imported.push(file);
        return {};
      },
    });
    expect(imported).toEqual([join(root, "events", "e.ts"), join(root, "steps", "a.ts")]);
    expect(loaded.live?.steps).toEqual([]);
    expect(loaded.input.definitions).toBe(true);
    expect(loaded.input.hooks).toEqual([]);
  });

  it("imports with jiti when no importer is given", async () => {
    const root = write(join(base, "jiti"), {
      "autometa.config.ts": CONFIG(),
      "features/f.feature": "Feature: F\n",
      "steps/a.ts": "export const loaded: number = 1;\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    expect(loaded.live?.definitions).toEqual([]);
  });

  it("carries unknown-key warnings into the model and stops on a likely misspelling", async () => {
    const warned = write(join(base, "warn"), {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] }, zzzzzzzz: 1 },
});
`,
      "features/f.feature": "Feature: F\n",
    });
    const loaded = await loadProject({ cwd: warned, env: {} });
    expect(loaded.input.diagnostics?.map((diagnostic) => [diagnostic.code, diagnostic.severity])).toEqual([[AM1004, "warning"]]);
    expect(resolveLoadedProject(loaded).diagnostics.map((diagnostic) => diagnostic.code)).toContain(AM1004);

    await expect(loadProject({ cwd: warned, env: {}, strict: true })).rejects.toMatchObject({ code: AM1004 });
  });

  it("stops with AM1001 when there is no config, and with a plain error when the file exports none", async () => {
    const empty = mkdtempSync(join(base, "empty-"));
    await expect(loadProject({ cwd: empty, env: {}, config: join(empty, "missing.config.ts") })).rejects.toMatchObject({
      code: AM1001,
    });
    const odd = write(join(base, "odd"), { "autometa.config.ts": "export default { not: 'a config' };\n" });
    await expect(loadProject({ cwd: odd, env: {} })).rejects.toThrow(/does not export a Config instance/u);
  });
});

describe("loadProjectSync", () => {
  it("builds the same input as loadProject for a static load, without a promise", async () => {
    const root = write(join(base, "sync"), {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({ default: { runner: "vitest", roots: { features: ["features"], steps: ["steps"] } } });
`,
      "features/f.feature": "Feature: F\n  Scenario: S\n    Given a step\n",
      "steps/a.steps.ts": "export {};\n",
    });
    const options = { cwd: root, env: {}, features: false, fingerprints: false } as const;
    const sync = loadProjectSync(options);
    const async = await loadProject(options);
    expect(sync.input).toEqual(async.input);
    expect(sync.input.files?.steps).toEqual(["steps/a.steps.ts"]);
    expect(sync.input.definitions).toBe(false);
    expect(sync.root).toBe(root);
    expect(sync.parsedFeatures.size).toBe(0);
  });

  it("parses features and fingerprints when asked, as loadProject does", async () => {
    const root = join(base, "sync");
    const sync = loadProjectSync({ cwd: root, env: {} });
    const async = await loadProject({ cwd: root, env: {} });
    // Scenario ids come from the parser and differ between parses; nothing else may.
    const withoutIds = (input: typeof sync.input) => ({
      ...input,
      features: input.features.map((feature) => ({
        ...feature,
        scenarios: (feature.scenarios ?? []).map(({ id: _id, ...rest }) => rest),
      })),
    });
    expect(withoutIds(sync.input)).toEqual(withoutIds(async.input));
    expect([...sync.parsedFeatures.keys()]).toEqual(["features/f.feature"]);
  });

  it("raises the same errors: AM1001 without a config", () => {
    const empty = write(join(base, "sync-empty"), { "readme.txt": "" });
    expect(() => loadProjectSync({ cwd: empty, env: {} })).toThrowError(expect.objectContaining({ code: AM1001 }));
  });
});

describe("expandRoots", () => {
  it("lists events, then the support roots in the CLI's order, then other roots, then steps, each file once", async () => {
    const root = write(join(base, "roots"), {
      "events/e.ts": "",
      "p/param.ts": "",
      "s/support.ts": "",
      "h/hooks.ts": "",
      "a/app.ts": "",
      "custom/c.ts": "",
      "steps/one.ts": "",
      "steps/two.mts": "",
      "steps/skip.d.ts": "",
      "features/f.feature": "Feature: F\n",
      "features/notes.txt": "",
    });
    const files = await expandRoots(
      {
        events: ["events"],
        roots: {
          features: ["features"],
          steps: ["steps", "custom"],
          support: ["s"],
          app: ["a"],
          hooks: ["h"],
          parameterTypes: ["p"],
          custom: ["custom"],
          empty: undefined,
        },
      },
      root
    );
    const rel = (list: readonly string[]): string[] => list.map((file) => file.slice(root.length + 1).split("\\").join("/"));
    expect(rel(files.events)).toEqual(["events/e.ts"]);
    expect(rel(files.support)).toEqual(["p/param.ts", "s/support.ts", "h/hooks.ts", "a/app.ts", "custom/c.ts"]);
    // custom/c.ts was listed with the support roots, so the steps root does not list it again.
    expect(rel(files.steps)).toEqual(["steps/one.ts", "steps/two.mts"]);
    expect(rel(files.features)).toEqual(["features/f.feature"]);
  });

  it("lists the same files, in the same order, with the synchronous form", async () => {
    const root = write(join(base, "roots-sync"), {
      "events/e.ts": "",
      "s/support.ts": "",
      "custom/c.ts": "",
      "steps/one.ts": "",
      "steps/nested/two.ts": "",
      "features/f.feature": "Feature: F\n",
    });
    const config = {
      events: ["events"],
      roots: { features: ["features"], steps: ["steps", "custom"], support: ["s"], custom: ["custom"] },
    };
    expect(expandRootsSync(config, root)).toEqual(await expandRoots(config, root));
    expect(expandRootsSync({}, root)).toEqual({ events: [], support: [], steps: [], features: [] });
  });

  it("turns a folder into a glob and leaves a glob or a file alone", () => {
    expect(toGlobPatterns(["steps", "steps/", ".", "src/**/*.steps.ts", "one.ts", "  ", "/abs"], "**/*.ts")).toEqual([
      "steps/**/*.ts",
      "**/*.ts",
      "src/**/*.steps.ts",
      "one.ts",
      "/abs/**/*.ts",
    ]);
  });
});

describe("a config file that throws while loading (AM1002)", () => {
  const THROWING = `throw new Error("ORDERS_API_URL is not set");\n`;

  it("loadProject raises AM1002 with the config path and the original error as the cause", async () => {
    const root = write(mkdtempSync(join(base, "throws-")), { "autometa.config.ts": THROWING });
    const failure = await loadProject({ cwd: root, env: {} }).then(
      () => undefined,
      (error: unknown) => error
    );
    expect(failure).toBeInstanceOf(ProjectError);
    const error = failure as ProjectError;
    expect(error.code).toBe(AM1002);
    expect(error.exitCode).toBe(3);
    expect(error.message).toContain(`The config file "${join(root, "autometa.config.ts")}" threw while loading: ORDERS_API_URL is not set`);
    expect((error.cause as Error).message).toBe("ORDERS_API_URL is not set");
    expect(error.diagnostics[0]?.configPath).toBe(join(root, "autometa.config.ts"));
  });

  it("loadProjectSync raises the same error", () => {
    const root = write(mkdtempSync(join(base, "throws-sync-")), { "autometa.config.ts": THROWING });
    let failure: unknown;
    try {
      loadProjectSync({ cwd: root, env: {} });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(ProjectError);
    expect(failure).toMatchObject({ code: AM1002, exitCode: 3 });
  });

  it("does not wrap a config that is loaded but wrong: a missing export stays a plain error", () => {
    const root = write(mkdtempSync(join(base, "no-export-")), { "autometa.config.ts": "export default {};\n" });
    expect(() => loadProjectSync({ cwd: root, env: {} })).toThrow(/does not export a Config instance/);
    try {
      loadProjectSync({ cwd: root, env: {} });
    } catch (error) {
      expect(error).not.toBeInstanceOf(ProjectError);
    }
  });

  it("does not wrap an error that already carries an AM code (no double wrap), even from another copy of the class", () => {
    const root = write(mkdtempSync(join(base, "nested-")), {
      "autometa.config.ts": `const inner = new Error("AM1004 error: inner");
inner.code = "AM1004";
throw inner;\n`,
    });
    let failure: unknown;
    try {
      loadProjectSync({ cwd: root, env: {} });
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({ code: "AM1004", message: "AM1004 error: inner" });
    expect(failure).not.toBeInstanceOf(ProjectError);
  });
});
