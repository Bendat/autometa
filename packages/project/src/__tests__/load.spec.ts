import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { defineConfig } from "@autometa/config";
import { sharedState } from "@autometa/errors";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadProject, loadProjectSync, resolveLoadedProject } from "../load";
import { AM1001, AM1002, AM1004, ProjectError } from "../diagnostics";
import { MAX_EXPANSIONS, planProject } from "../pure";
import { projectRootState } from "../project-root";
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
      stepGlobs: ["steps/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"],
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

  it("gives a scenario the same id on every load of the same file, so identical runs write one manifest", async () => {
    const root = write(join(base, "stable-ids"), {
      "autometa.config.ts": CONFIG(),
      "features/loading.feature": FEATURE,
    });
    const ids = async (): Promise<string[]> =>
      resolveLoadedProject(await loadProject({ cwd: root, env: {} })).features.flatMap((feature) =>
        feature.scenarios.map((scenario) => scenario.id)
      );
    const first = await ids();
    expect(await ids()).toEqual(first);
    expect(new Set(first).size).toBe(3);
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

  it("stops at a feature that does not parse by default, and lists every one with parseErrors: collect", async () => {
    const root = write(join(base, "unparsed"), {
      "autometa.config.ts": CONFIG(),
      "features/good.feature": "Feature: Good\n\n  Scenario: Fine\n    Given a thing\n",
      "features/broken.feature": "Feature: Broken\n\n  Scenario: Fine\n    Given a thing\n  Scenrio: typo\n",
      "features/headless.feature": "Scenario: No feature line\n  Given a thing\n",
      "steps/x.ts": "export {};\n",
    });
    await expect(loadProject({ cwd: root, env: {} })).rejects.toThrow("Failed to parse gherkin content");

    const loaded = await loadProject({ cwd: root, env: {}, parseErrors: "collect" });
    expect(loaded.input.features.map((feature) => feature.uri)).toEqual(["features/good.feature"]);
    expect(loaded.unparsed?.map((feature) => feature.uri)).toEqual(["features/broken.feature", "features/headless.feature"]);
    expect(loaded.unparsed?.[0]?.errors[0]).toMatchObject({ line: 5 });
    expect(loaded.unparsed?.[0]?.errors[0]?.message.length).toBeGreaterThan(0);
    expect(loaded.parsedFeatures.has("features/broken.feature")).toBe(false);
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

  it("records the config's openapi.specs with the root before it imports a file (D-175)", async () => {
    const root = write(join(base, "specs-recorded"), {
      "autometa.config.ts": `import { defineConfig } from "@autometa/config";
export default defineConfig({
  default: {
    runner: "vitest",
    roots: { features: ["features"], steps: ["steps"] },
    openapi: { specs: { cafe: { source: "specs/cafe.yaml" }, lenient: { source: "specs/l.yaml", validate: "warn" } } },
  },
});
`,
      "features/f.feature": "Feature: F\n",
      "steps/a.ts": "export {};\n",
    });
    const seen: unknown[] = [];
    await loadProject({
      cwd: root,
      env: {},
      definitions: true,
      importFile: () => {
        seen.push(projectRootState.read());
        return {};
      },
    });
    expect(seen).toEqual([
      { root, openapiSpecs: { cafe: { source: "specs/cafe.yaml" }, lenient: { source: "specs/l.yaml", validate: "warn" } } },
    ]);
    projectRootState.clear();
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

  describe("transformSource", () => {
    const seenByStep = (): string[] => ((globalThis as { __transformSourceSeen?: string[] }).__transformSourceSeen ??= []);

    it("runs the source it returns in place of the file's own, for the default importer", async () => {
      const root = write(join(base, "transform-source"), {
        "autometa.config.ts": CONFIG(),
        "features/f.feature": "Feature: F\n",
        "steps/a.ts": 'globalThis.__transformSourceSeen = ["original"];\nexport {};\n',
      });
      const asked: string[] = [];
      await loadProject({
        cwd: root,
        env: {},
        definitions: true,
        transformSource: (file, source) => {
          asked.push(file);
          return source.replace("original", "rewritten");
        },
      });
      // jiti names the file by its real path, which is not the temporary folder's own on macOS.
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatch(/steps[\\/]a\.ts$/u);
      expect(seenByStep()).toEqual(["rewritten"]);
    });

    it("does not let jiti keep a rewritten file, because a rewrite can change while the source does not", async () => {
      // The real path of the folder: the load drops the modules it imported by it, and jiti names a module by its real path.
      const root = write(join(realpathSync(base), "transform-source-twice"), {
        "autometa.config.ts": CONFIG(),
        "features/f.feature": "Feature: F\n",
        "steps/c.ts": 'globalThis.__transformSourceSeen = ["twice"];\nexport {};\n',
      });
      const load = (word: string): Promise<unknown> =>
        loadProject({ cwd: root, env: {}, definitions: true, transformSource: (_file, source) => source.replace("twice", word) });
      await load("first");
      expect(seenByStep()).toEqual(["first"]);
      await load("second");
      expect(seenByStep()).toEqual(["second"]);
    });

    it("does not let jiti keep a file the hook left alone, because the hook may rewrite it later", async () => {
      const root = write(join(realpathSync(base), "transform-source-skipped"), {
        "autometa.config.ts": CONFIG(),
        "features/f.feature": "Feature: F\n",
        "steps/d.ts": 'globalThis.__transformSourceSeen = ["skipped"];\nexport {};\n',
      });
      const load = (transformSource: (file: string, source: string) => string | undefined): Promise<unknown> =>
        loadProject({ cwd: root, env: {}, definitions: true, transformSource });
      await load(() => undefined);
      expect(seenByStep()).toEqual(["skipped"]);
      await load((_file, source) => source.replace("skipped", "rewritten"));
      expect(seenByStep()).toEqual(["rewritten"]);
    });

    it("keeps the map a rewrite carries for the line a stack names, and drops it when the file is read plainly again", async () => {
      const root = write(join(realpathSync(base), "transform-source-map"), {
        "autometa.config.ts": CONFIG(),
        "features/f.feature": "Feature: F\n",
        "steps/e.ts": 'globalThis.__transformSourceSeen = ["mapped"];\nexport {};\n',
      });
      const registry = (): Map<string, unknown> | undefined =>
        sharedState<Map<string, unknown>>("@autometa/project/rewritten-maps", 1, "@autometa/project").read();
      const map = { version: 3, sources: ["e.ts"], names: [], mappings: "AAAA" };
      const inline = `//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}\n`;
      const load = (transformSource: (file: string, source: string) => string | undefined): Promise<unknown> =>
        loadProject({ cwd: root, env: {}, definitions: true, transformSource });
      const mappedFiles = (): string[] => [...(registry()?.keys() ?? [])].filter((file) => file.endsWith("e.ts"));

      await load((_file, source) => `${source}${inline}`);
      expect(mappedFiles()).toHaveLength(1);
      await load(() => undefined);
      expect(mappedFiles()).toEqual([]);
    });

    it("leaves a file to the importer when it returns undefined", async () => {
      const root = write(join(base, "transform-source-undefined"), {
        "autometa.config.ts": CONFIG(),
        "features/f.feature": "Feature: F\n",
        "steps/b.ts": 'const note: string = "untouched";\n(globalThis as { __transformSourceSeen?: string[] }).__transformSourceSeen = [note];\nexport {};\n',
      });
      await loadProject({ cwd: root, env: {}, definitions: true, transformSource: () => undefined });
      expect(seenByStep()).toEqual(["untouched"]);
    });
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
    // custom/c.ts is listed with the support roots and, because the steps root matches it too, with the
    // steps: a host that loads events and steps and not support still imports it.
    expect(rel(files.steps)).toEqual(["custom/c.ts", "steps/one.ts", "steps/two.mts"]);
    expect(rel(files.features)).toEqual(["features/f.feature"]);
  });

  it("keeps a step file in the steps list when a support or events root matches it too", async () => {
    const root = write(join(base, "roots-overlap"), {
      "src/steps/defs.ts": "",
      "src/steps/more.ts": "",
      "src/support/world.ts": "",
      "features/f.feature": "Feature: F\n",
    });
    const config = {
      events: ["src/steps/defs.ts"],
      roots: { features: ["features"], steps: ["src/steps"], support: ["src/support"], app: ["src"] },
    };
    for (const files of [await expandRoots(config, root), expandRootsSync(config, root)]) {
      const rel = (list: readonly string[]): string[] => list.map((file) => file.slice(root.length + 1).split("\\").join("/"));
      expect(rel(files.events)).toEqual(["src/steps/defs.ts"]);
      // The app root (src) matches every file, but a file is listed once among the roots that are not steps.
      expect(rel(files.support)).toEqual(["src/support/world.ts", "src/steps/more.ts"]);
      // The steps root lists what it matches whatever else matched the file first.
      expect(rel(files.steps)).toEqual(["src/steps/defs.ts", "src/steps/more.ts"]);
    }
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

describe("loadProject: scenario steps", () => {
  const STEPS_FEATURE = `Feature: Steps
  Background:
    Given a signed-in user

  Scenario Outline: Sizes
    When they order a <size> coffee
    And they add <shots> shots
    Then the <size> cup is full
    Examples:
      | size  | shots |
      | small | 1     |
      | large | 2     |
      | small | 3     |

  Rule: Refunds
    Background:
      Given a paid order

    Scenario: Refund
      When they ask for a refund
`;

  it("marks an outline step whose rows give more distinct texts than the model keeps, and no other", async () => {
    const rows = Array.from({ length: MAX_EXPANSIONS + 5 }, (_, position) => `      | ${position} | ${position % 2} |`).join("\n");
    const root = write(join(base, "steps-truncated"), {
      "autometa.config.ts": CONFIG(),
      "features/many.feature": `Feature: Many
  Scenario Outline: Counts
    When they order <count> coffees
    And they pay with card <flag>
    Examples:
      | count | flag |
${rows}
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const [outline] = resolveLoadedProject(loaded).features[0]?.scenarios ?? [];
    const [many, few] = outline?.steps ?? [];

    expect(many?.expansions).toHaveLength(MAX_EXPANSIONS);
    expect(many?.expansionsTruncated).toBe(true);
    // Two distinct texts fit: nothing is missing, so nothing is marked.
    expect(few?.expansions).toHaveLength(2);
    expect(few?.expansionsTruncated).toBeUndefined();
  });

  it("records which Examples blocks give each expansion, for an outline with more than one", async () => {
    const root = write(join(base, "steps-blocks"), {
      "autometa.config.ts": CONFIG(),
      "features/blocks.feature": `Feature: Blocks
  Scenario Outline: Drinks
    Given a <drink> is in the cart
    And the cart is open
    @smoke
    Examples:
      | drink  |
      | coffee |
      | tea    |
    @wip
    Examples:
      | drink  |
      | tea    |
      | mocha  |
  Scenario Outline: One block
    Given a <drink> is in the cart
    Examples:
      | drink  |
      | coffee |
      | tea    |
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const [drinks, single] = resolveLoadedProject(loaded, { tags: "@smoke" }).features[0]?.scenarios ?? [];

    expect(drinks?.steps?.[0]?.expansions).toEqual(["a coffee is in the cart", "a tea is in the cart", "a mocha is in the cart"]);
    // `tea` is in both blocks. A step with no placeholders has no expansions to place.
    expect(drinks?.steps?.[0]?.expansionBlocks).toEqual([[0], [0, 1], [1]]);
    expect(drinks?.steps?.[1]?.expansionBlocks).toBeUndefined();
    expect(drinks?.keptBlocks).toEqual([0]);
    // One block: every row runs or none does, so nothing is recorded.
    expect(single?.steps?.[0]?.expansionBlocks).toBeUndefined();
    expect(single?.keptBlocks).toBeUndefined();
  });

  it("samples a step with more distinct texts than the model keeps across the Examples blocks, so none is crowded out", async () => {
    const wip = Array.from({ length: MAX_EXPANSIONS + 3 }, (_, position) => `      | wip ${position} |`).join("\n");
    const root = write(join(base, "steps-blocks-truncated"), {
      "autometa.config.ts": CONFIG(),
      "features/blocks.feature": `Feature: Blocks
  Scenario Outline: Many
    Given a <drink> is in the cart
    @wip
    Examples:
      | drink |
${wip}
    @smoke
    Examples:
      | drink |
      | coffee |
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const [outline] = resolveLoadedProject(loaded, { tags: "@smoke" }).features[0]?.scenarios ?? [];
    const step = outline?.steps?.[0];

    expect(step?.expansionsTruncated).toBe(true);
    expect(step?.expansions).toHaveLength(MAX_EXPANSIONS);
    // The one row of the kept block is in the sample although the other block's rows come first in the file.
    const at = step?.expansions?.indexOf("a coffee is in the cart") as number;
    expect(at).toBeGreaterThanOrEqual(0);
    expect(step?.expansionBlocks?.[at]).toEqual([1]);
    expect(outline?.keptBlocks).toEqual([1]);
  });

  it("keeps a kept block's row in the sample even when another block gives the same text first", async () => {
    // Block 0 gives 26 distinct texts and the last of them is the only row of block 1.
    const wip = Array.from({ length: MAX_EXPANSIONS + 1 }, (_, position) => `      | item ${position} |`).join("\n");
    const root = write(join(base, "steps-blocks-duplicate"), {
      "autometa.config.ts": CONFIG(),
      "features/blocks.feature": `Feature: Blocks
  Scenario Outline: Many
    Given a <drink> is in the cart
    @wip
    Examples:
      | drink |
${wip}
    @smoke
    Examples:
      | drink |
      | item ${MAX_EXPANSIONS} |
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const [outline] = resolveLoadedProject(loaded, { tags: "@smoke" }).features[0]?.scenarios ?? [];
    const step = outline?.steps?.[0];

    expect(step?.expansionsTruncated).toBe(true);
    expect(step?.expansions).toHaveLength(MAX_EXPANSIONS);
    expect(step?.expansions).toContain(`a item ${MAX_EXPANSIONS} is in the cart`);
    const at = step?.expansions?.indexOf(`a item ${MAX_EXPANSIONS} is in the cart`) as number;
    expect(step?.expansionBlocks?.[at]).toEqual([0, 1]);
  });

  it("keeps a row whose text is the template's own among the expansions, when other rows differ", async () => {
    const root = write(join(base, "steps-template-row"), {
      "autometa.config.ts": CONFIG(),
      "features/literal.feature": `Feature: Literal
  Scenario Outline: Drinks
    Given a <drink> is in the cart
    And the cart is open
    Examples:
      | drink   |
      | <drink> |
      | coffee  |
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const [outline] = resolveLoadedProject(loaded).features[0]?.scenarios ?? [];

    expect(outline?.steps?.[0]?.expansions).toEqual(["a <drink> is in the cart", "a coffee is in the cart"]);
    // Every row gives this step its own text: there is nothing to expand.
    expect(outline?.steps?.[1]?.expansions).toBeUndefined();
  });

  it("carries each scenario's steps, Background first, only when definitions are loaded", async () => {
    const root = write(join(base, "steps-text"), {
      "autometa.config.ts": CONFIG(),
      "features/steps.feature": STEPS_FEATURE,
      "steps/a.steps.ts": "export {};\n",
    });
    const withDefinitions = await loadProject({ cwd: root, env: {}, definitions: true });
    const [outline, refund] = resolveLoadedProject(withDefinitions).features[0]?.scenarios ?? [];

    expect(outline?.steps?.map((step) => [step.keyword, step.written, step.text, step.background === true])).toEqual([
      ["Given", "Given", "a signed-in user", true],
      ["When", "When", "they order a <size> coffee", false],
      ["Step", "And", "they add <shots> shots", false],
      ["Then", "Then", "the <size> cup is full", false],
    ]);
    // An outline step lists each distinct text its rows give, and a step with no placeholder lists none.
    expect(outline?.steps?.[0]?.expansions).toBeUndefined();
    expect(outline?.steps?.[1]?.expansions).toEqual(["they order a small coffee", "they order a large coffee"]);
    expect(outline?.steps?.[2]?.expansions).toEqual(["they add 1 shots", "they add 2 shots", "they add 3 shots"]);
    // A Rule's Background runs after the Feature's.
    expect(refund?.steps?.map((step) => step.text)).toEqual(["a signed-in user", "a paid order", "they ask for a refund"]);
    expect(refund?.steps?.slice(0, 2).every((step) => step.background === true)).toBe(true);
    expect(refund?.steps?.[2]?.line).toBe(20);

    const staticLoad = await loadProject({ cwd: root, env: {} });
    expect(resolveLoadedProject(staticLoad).features[0]?.scenarios.every((scenario) => scenario.steps === undefined)).toBe(true);
  });

  it("gives a scenario with no steps of its own no steps, not the Background's, as the run does (D-117)", async () => {
    const root = write(join(base, "steps-empty"), {
      "autometa.config.ts": CONFIG(),
      "features/empty.feature": `Feature: Empty
  Background:
    Given a signed-in user

  Scenario: drafted

  Scenario Outline: drafted rows
    Examples:
      | row |
      | one |

  Rule: A rule
    Background:
      Given a paid order

    Scenario: drafted in a rule

    Scenario: written in a rule
      Given a refund is asked for
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const scenarios = resolveLoadedProject(loaded).features[0]?.scenarios ?? [];

    expect(scenarios.map((scenario) => [scenario.name, scenario.steps?.map((step) => step.text)])).toEqual([
      ["drafted", []],
      ["drafted rows", []],
      ["drafted in a rule", []],
      ["written in a rule", ["a signed-in user", "a paid order", "a refund is asked for"]],
    ]);
  });
});

describe("loadProject: blocks that hold nothing to run (AM2113)", () => {
  it("reports each block of a feature file that holds nothing to run, with its file and line, and none for a full feature", async () => {
    const root = write(join(base, "empty-blocks"), {
      "autometa.config.ts": CONFIG(),
      "features/drafts.feature": `Feature: Drafts
  Background:

  Scenario: drafted

  Scenario Outline: drafted rows
    Given a <size> coffee
    Examples:
      | size |

  Rule: A rule

  Rule: Refunds
    Scenario: refund
      Given a refund is asked for
`,
      "features/full.feature": `Feature: Full
  Scenario: written
    Given a thing
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const findings = planProject(resolveLoadedProject(loaded)).diagnostics.filter((entry) => entry.code === "AM2113");

    expect(findings.map((entry) => [entry.uri, entry.line, entry.message])).toEqual([
      ["features/drafts.feature", 2, "Background has no steps."],
      ["features/drafts.feature", 4, 'Scenario "drafted" has no steps, so it is skipped.'],
      ["features/drafts.feature", 6, 'Scenario Outline "drafted rows" has no example rows, so it runs nothing.'],
      ["features/drafts.feature", 11, 'Rule "A rule" has no scenarios.'],
    ]);
  });

  it("names a feature with no scenarios, and an outline with no steps but rows", async () => {
    const root = write(join(base, "empty-feature"), {
      "autometa.config.ts": CONFIG(),
      "features/none.feature": "Feature: None\n",
      "features/outline.feature": `Feature: Outline
  Scenario Outline: undone
    Examples:
      | size |
      | one  |
`,
      "steps/a.steps.ts": "export {};\n",
    });
    const loaded = await loadProject({ cwd: root, env: {}, definitions: true });
    const messages = planProject(resolveLoadedProject(loaded)).diagnostics
      .filter((entry) => entry.code === "AM2113")
      .map((entry) => entry.message);

    expect(messages).toEqual([
      'Feature "None" has no scenarios. Vitest and Jest fail a test file that has no tests.',
      'Scenario Outline "undone" has no steps, so its examples are skipped.',
    ]);
  });
});

describe("loadProject: test.exclude and the process environment", () => {
  const names = ["AUTOMETA_NO_EXCLUDE", "AUTOMETA_TAGS", "CUCUMBER_FILTER_TAGS", "AUTOMETA_ENVIRONMENT"] as const;
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of names) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of names) {
      if (saved[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = saved[name];
      }
    }
  });

  const project = (): string =>
    write(mkdtempSync(join(base, "exclude-")), {
      "autometa.config.ts": CONFIG(', test: { tagFilter: "@api", exclude: "@wip" }'),
      "features/a.feature": FEATURE,
      "steps/a.steps.ts": "export {};\n",
    });

  it("keeps the exclusion when the caller passes noExclude: false and the process says AUTOMETA_NO_EXCLUDE=1", async () => {
    const root = project();
    process.env.AUTOMETA_NO_EXCLUDE = "1";
    const loaded = await loadProject({ cwd: root, noExclude: false, definitions: false });
    expect(loaded.resolved.test?.exclude).toBe("@wip");
  });

  it("reads AUTOMETA_NO_EXCLUDE from its env option, not the process's", async () => {
    const root = project();
    process.env.AUTOMETA_NO_EXCLUDE = "1";
    const isolated = await loadProject({ cwd: root, env: {}, definitions: false });
    expect(isolated.resolved.test?.exclude).toBe("@wip");
    const dropped = await loadProject({ cwd: root, env: { AUTOMETA_NO_EXCLUDE: "1" }, definitions: false });
    expect(dropped.resolved.test?.exclude).toBeUndefined();
  });

  it("reads the tag variables from its env option, not the process's", async () => {
    const root = project();
    process.env.AUTOMETA_TAGS = "@smoke";
    const isolated = await loadProject({ cwd: root, env: {}, definitions: false });
    expect(isolated.resolved.test?.tagFilter).toBe("@api");
    const given = await loadProject({ cwd: root, env: { AUTOMETA_TAGS: "@slow" }, definitions: false });
    expect(given.resolved.test?.tagFilter).toBe("@slow");
  });

  it("reads the environment variable from its env option, not the process's", async () => {
    const root = project();
    process.env.AUTOMETA_ENVIRONMENT = "alt";
    const isolated = await loadProject({ cwd: root, env: {}, definitions: false });
    expect(isolated.resolved.roots.steps).toEqual(["steps"]);
    const given = await loadProject({ cwd: root, env: { AUTOMETA_ENVIRONMENT: "alt" }, definitions: false });
    expect(given.resolved.roots.steps).toEqual(["steps/alt"]);
  });
});
