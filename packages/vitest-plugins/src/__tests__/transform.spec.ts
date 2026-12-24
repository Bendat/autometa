import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { conformanceProjects, materializeProject } from "@autometa/project/testing";

import { autometa } from "../index";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = join(here, "fixtures", "discovery");
const scratch = join(here, "..", "..", ".conformance", "transform");
const FEATURE = "Feature: Deep\n  Scenario: S\n    Given a step\n";

type Hooks = {
  configResolved(config: { root: string }): Promise<void>;
  transform(code: string, id: string): Promise<{ code?: string } | undefined> | { code?: string } | undefined;
};

async function transformFrom(viteRoot: string, featurePath: string): Promise<string> {
  const plugin = autometa() as unknown as Hooks;
  await plugin.configResolved({ root: viteRoot });
  const out = await plugin.transform(FEATURE, featurePath);
  return out?.code ?? "";
}

const project = (name: string): (typeof conformanceProjects)[number] => {
  const found = conformanceProjects.find((candidate) => candidate.name === name);
  if (!found) throw new Error(`no conformance project ${name}`);
  return found;
};

describe("vitest plugin transform", () => {
  const saved = { config: process.env.AUTOMETA_CONFIG, env: process.env.AUTOMETA_ENVIRONMENT, manifest: process.env.AUTOMETA_MANIFEST };

  beforeEach(() => {
    delete process.env.AUTOMETA_CONFIG;
    delete process.env.AUTOMETA_ENVIRONMENT;
    delete process.env.AUTOMETA_MANIFEST;
  });

  afterEach(() => {
    const restore = (name: string, value: string | undefined): void => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore("AUTOMETA_CONFIG", saved.config);
    restore("AUTOMETA_ENVIRONMENT", saved.env);
    restore("AUTOMETA_MANIFEST", saved.manifest);
  });

  describe("config above the Vite root", () => {
    const root = join(fixtures, "above-root");
    const viteRoot = join(root, "tests");
    const feature = join(viteRoot, "features", "root.feature");

    it("finds the config above the Vite root and names the files its roots hold", async () => {
      const code = await transformFrom(viteRoot, feature);
      expect(code).toContain("loadFeature");
      expect(code).toContain("../../steps/root.steps.ts");
      expect(code).toContain("../../events/root.events.ts");
    });

    it("hands Vite one lazy import per file, relative to the feature, and no glob", async () => {
      const code = await transformFrom(viteRoot, feature);
      expect(code).not.toContain("import.meta.glob");
      const imports = code.split("\n").filter((line) => line.includes(": () => import("));
      expect(imports).toHaveLength(2);
      for (const line of imports) {
        expect(line).toMatch(/\("\.\.\/\.\.\/[^"]+"\)/u);
      }
    });

    it("imports the host and the plugin's own runtime and no other package, so a project need not list them (D-119)", async () => {
      const code = await transformFrom(viteRoot, feature);
      const specifiers = [...code.matchAll(/^\s*import\s.*\sfrom\s+("[^"]+"|'[^']+')/gmu)].map((match) =>
        (match[1] ?? "").slice(1, -1).replace(/\\/gu, "/")
      );
      const [host, ...rest] = specifiers;
      expect(host).toBe("vitest");
      expect(rest).toHaveLength(1);
      expect(rest[0]).toMatch(/^(\/|[A-Za-z]:\/)/u);
      expect(rest[0]).toMatch(/\/runtime\.[cm]?[jt]s$/u);
      expect(code).not.toMatch(/@autometa\/(vitest-executor|runner)['"]/u);
    });

    it("passes the feature's text and absolute path, so the uri is the project's, not Vite's", async () => {
      const code = await transformFrom(viteRoot, feature);
      expect(code).toContain(JSON.stringify(FEATURE));
      expect(code).toContain(JSON.stringify(feature.replace(/\\/gu, "/")));
    });

    it("is transformed by a Vite server with the lazy imports intact", async () => {
      const server = await createServer({
        root: viteRoot,
        configFile: false,
        logLevel: "silent",
        plugins: [autometa()],
        server: { middlewareMode: true, hmr: false, watch: null },
        optimizeDeps: { noDiscovery: true },
      });
      try {
        const result = await server.transformRequest("/features/root.feature");
        const code = result?.code ?? "";
        expect(code).toContain("steps/root.steps.ts");
        expect(code).toContain("events/root.events.ts");
      } finally {
        await server.close();
      }
    });
  });

  describe("config discovery", () => {
    it("uses the config named by AUTOMETA_CONFIG instead of searching", async () => {
      const dir = materializeProject(project("resolution/named-config"), join(scratch, "named"));
      process.env.AUTOMETA_CONFIG = join(dir, "autometa.e2e.config.ts");
      const code = await transformFrom(join(dir, "features"), join(dir, "features", "named.feature"));
      expect(code).toContain("named.steps.ts");
    });

    it("fails with AM1001 when AUTOMETA_CONFIG names a missing file", async () => {
      process.env.AUTOMETA_CONFIG = join(fixtures, "missing.config.ts");
      await expect(transformFrom(join(fixtures, "app", "deep"), join(fixtures, "app", "deep", "deep.feature"))).rejects.toThrow(/AM1001/);
    });
  });

  describe("profile", () => {
    const dir = join(scratch, "profile");

    it("loads the default profile's step roots, then the one AUTOMETA_ENVIRONMENT names", async () => {
      materializeProject(project("resolution/profile-env-var"), dir);
      const feature = join(dir, "features", "profile.feature");
      const base = await transformFrom(dir, feature);
      process.env.AUTOMETA_ENVIRONMENT = "alt";
      const alt = await transformFrom(dir, feature);
      expect(base).not.toEqual(alt);
      expect(alt).toContain("alt");
    });
  });

  describe("strings written into the generated module", () => {
    // Strings that would end a script element or a line if written into the generated source as they are.
    const hostile = "</script><script>alert(1)</script>\u2028\u2029\"'`${x}";
    const feature = `Feature: ${hostile}\n  Scenario: S\n    Given a step\n`;

    const generate = async (dir: string, featurePath: string): Promise<string> => {
      const plugin = autometa() as unknown as Hooks;
      await plugin.configResolved({ root: dir });
      return (await plugin.transform(feature, featurePath))?.code ?? "";
    };
    const literal = (code: string, key: string): unknown =>
      JSON.parse(new RegExp(`^\\s*${key}: (".*"),$`, "mu").exec(code)?.[1] ?? "null");

    it("keeps the feature's text and path inside their literals, with the same values", async () => {
      const dir = materializeProject(project("resolution/named-config"), join(scratch, "hostile-feature"));
      const featurePath = join(dir, "features", "a<b\u2028c.feature").replace(/\\/gu, "/");
      const code = await generate(dir, featurePath);
      expect(code).not.toMatch(/[<\u2028\u2029]/u);
      expect(literal(code, "source")).toBe(feature);
      expect(literal(code, "feature")).toBe(featurePath);
    });

    it("keeps a step file's path inside its loader's literals", async () => {
      const dir = materializeProject(project("resolution/named-config"), join(scratch, "hostile-step"));
      // Windows refuses `<` in a name.
      const name = process.platform === "win32" ? "a\u2028b.steps.ts" : "a<b\u2028c.steps.ts";
      writeFileSync(join(dir, "steps", name), "export {};\n");
      const code = await generate(dir, join(dir, "features", "named.feature"));
      expect(code).toContain("steps.ts");
      expect(code).not.toMatch(/[<\u2028\u2029]/u);
      const line = code.split("\n").find((candidate) => candidate.includes("\\u2028c") || candidate.includes("\\u2028b"));
      const [, key, specifier] = /^\s*(".*"): \(\) => import\((".*")\)/u.exec(line ?? "") ?? [];
      expect(JSON.parse(key ?? "null")).toBe(join(dir, "steps", name).replace(/\\/gu, "/"));
      expect(JSON.parse(specifier ?? "null")).toBe(`../steps/${name}`);
    });
  });

  it("ignores files that are not features", async () => {
    const dir = materializeProject(project("resolution/named-config"), join(scratch, "ignore"));
    const plugin = autometa() as unknown as Hooks;
    await plugin.configResolved({ root: dir });
    expect(await plugin.transform("export {}", join(dir, "steps", "named.steps.ts"))).toBeUndefined();
  });

  it("stops with AM1011 when AUTOMETA_MANIFEST names a file that is not there", async () => {
    const dir = materializeProject(project("resolution/named-config"), join(scratch, "badmanifest"));
    process.env.AUTOMETA_MANIFEST = join(dir, "no-such-manifest.json");
    const plugin = autometa() as unknown as Hooks;
    await expect(plugin.configResolved({ root: dir })).rejects.toThrow(/AM1011/);
  });

  afterEach(() => {
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(dirname(scratch), { recursive: true });
  });
});
