import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, relative, resolve } from "node:path";

import jiti from "jiti";
import { clearSecrets, redact } from "@autometa/env";
import { sharedState } from "@autometa/errors";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { AM1010, AM1011, AM1015, AM2108, AM2506, ProjectError } from "../diagnostics";
import { loadProject, resolveLoadedProject } from "../load";
import { readManifest, writeManifest } from "../manifest";
import { projectRootState } from "../project-root";
import { quarantineFindings, toPosix, type ProjectModel, type QuarantineResolution } from "../pure";
import { resetTreeRegistry } from "../tree/collect";
import { bind, clearProjectCache, featureEntry, featureEntrySync, getProject, getProjectSync } from "../runtime";
import { conformanceProjects, materializeProject } from "../testing";

import { linkWorkspacePackages } from "./workspace-links";

const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch, ["suite-tree", "project"]);
  base = mkdtempSync(join(scratch, "runtime-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const project = (name: string) => {
  const found = conformanceProjects.find((candidate) => candidate.name === name);
  if (!found) {
    throw new Error(`no kit project ${name}`);
  }
  return found;
};

const nodeRequireCache = createRequire(__filename).cache;

/**
 * A module loader that starts from nothing: it forgets what an earlier call imported from this
 * project, so each feature entry registers its steps in an empty process, as a worker does.
 */
const loaderFor = (dir: string) => {
  resetTreeRegistry();
  for (const key of Object.keys(nodeRequireCache)) {
    if (key.startsWith(dir)) {
      delete nodeRequireCache[key];
    }
  }
  const loader = jiti(dir, { interopDefault: true, cache: false });
  return (file: string): unknown => loader(file);
};

const materialize = (name: string): string => materializeProject(project(name), join(base, ...name.split("/")));

const expressionsOf = (entry: { visibleSteps: readonly { expression: string | RegExp }[] }): string[] =>
  entry.visibleSteps.map((step) => String(step.expression));

const writeFor = async (dir: string, extra: { definitions: boolean }): Promise<{ path: string; model: ProjectModel }> => {
  const loader = loaderFor(dir);
  const loaded = await loadProject({ cwd: dir, definitions: extra.definitions, importFile: (file) => loader(file) });
  const model = resolveLoadedProject(loaded);
  return { model, path: writeManifest(model, { cacheDir: join(dir, ".cache") }) };
};

describe("secrets from the environment, at the start of a worker's run (D-96 item 1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearSecrets();
  });

  it("featureEntry masks a secret-looking process.env value in whatever the host prints afterwards", async () => {
    vi.stubEnv("CAFE_SERVICE_TOKEN", "tok-live-worker-0001");
    const dir = materialize("scope/scoped-groups");
    expect(redact("boom tok-live-worker-0001")).toContain("tok-live-worker-0001");
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(redact("boom tok-live-worker-0001")).toBe("boom ‹CAFE_SERVICE_TOKEN›");
  });

  it("featureEntrySync does the same for the synchronous hosts", () => {
    vi.stubEnv("CAFE_SERVICE_TOKEN", "tok-live-worker-0002");
    const dir = materialize("scope/scoped-groups");
    clearProjectCache();
    featureEntrySync("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(redact("boom tok-live-worker-0002")).toBe("boom ‹CAFE_SERVICE_TOKEN›");
  });
});

describe("the project's root, before its step files are imported", () => {
  afterEach(() => {
    projectRootState.clear();
  });

  it("featureEntry records it before the first file loads, whatever the working folder is", async () => {
    const dir = materialize("scope/scoped-groups");
    const seen: (string | undefined)[] = [];
    const loader = loaderFor(dir);
    await featureEntry(
      "groups/shop/cart/cart.feature",
      (file) => {
        seen.push(projectRootState.read()?.root);
        return loader(file);
      },
      { cwd: dir, env: {} }
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([dir]));
  });

  it("featureEntrySync does the same for the synchronous hosts", () => {
    const dir = materialize("scope/scoped-groups");
    clearProjectCache();
    const seen: (string | undefined)[] = [];
    const loader = loaderFor(dir);
    featureEntrySync(
      "groups/shop/cart/cart.feature",
      (file) => {
        seen.push(projectRootState.read()?.root);
        return loader(file);
      },
      { cwd: dir, env: {} }
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set([dir]));
  });
});

/** A copy of a materialized project whose config also names OpenAPI specs (D-175). */
const withOpenapiSpecs = (name: string, copy: string): string => {
  const dir = join(base, copy);
  cpSync(materialize(name), dir, { recursive: true });
  const configPath = join(dir, "autometa.config.ts");
  const text = readFileSync(configPath, "utf8");
  expect(text).toContain("default: {");
  writeFileSync(configPath, text.replace("default: {", 'default: {\n    openapi: { specs: { cafe: { source: "specs/cafe.yaml" } } },'));
  return dir;
};

describe("the config's OpenAPI specs, before the project's step files are imported (D-175)", () => {
  afterEach(() => {
    projectRootState.clear();
    clearProjectCache();
  });

  it("featureEntry records them with the root, so a client built in a step file can resolve a name", async () => {
    const dir = withOpenapiSpecs("scope/scoped-groups", "openapi-specs-async");
    const seen: unknown[] = [];
    const loader = loaderFor(dir);
    await featureEntry(
      "groups/shop/cart/cart.feature",
      (file) => {
        seen.push(projectRootState.read()?.openapiSpecs);
        return loader(file);
      },
      { cwd: dir, env: {} }
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((entry) => JSON.stringify(entry)))).toEqual(new Set([JSON.stringify({ cafe: { source: "specs/cafe.yaml" } })]));
  });

  it("featureEntrySync does the same for the synchronous hosts (Jest, Playwright)", () => {
    const dir = withOpenapiSpecs("scope/scoped-groups", "openapi-specs-sync");
    clearProjectCache();
    const seen: unknown[] = [];
    const loader = loaderFor(dir);
    featureEntrySync(
      "groups/shop/cart/cart.feature",
      (file) => {
        seen.push(projectRootState.read()?.openapiSpecs);
        return loader(file);
      },
      { cwd: dir, env: {} }
    );
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((entry) => JSON.stringify(entry)))).toEqual(new Set([JSON.stringify({ cafe: { source: "specs/cafe.yaml" } })]));
  });

  it("a project with no openapi section records the root alone", async () => {
    const dir = materialize("scope/scoped-groups");
    const seen: unknown[] = [];
    const loader = loaderFor(dir);
    await featureEntry(
      "groups/shop/cart/cart.feature",
      (file) => {
        seen.push(projectRootState.read());
        return loader(file);
      },
      { cwd: dir, env: {} }
    );
    expect(new Set(seen.map((entry) => JSON.stringify(entry)))).toEqual(new Set([JSON.stringify({ root: dir })]));
  });
});

/**
 * A copy of a materialized project whose config lists `names` in `reporting.redact`, with `dotenv` files written into
 * it. The groups config opens with its `default:` block, so `environments` (for a profile) is added as a sibling of it.
 */
const withRedactNames = (
  name: string,
  copy: string,
  names: readonly string[],
  options: { readonly dotenv?: Readonly<Record<string, string>>; readonly profile?: string } = {}
): string => {
  const dir = join(base, copy);
  cpSync(materialize(name), dir, { recursive: true });
  const configPath = join(dir, "autometa.config.ts");
  let text = readFileSync(configPath, "utf8");
  expect(text).toContain("default: {");
  text = text.replace("default: {", `default: {\n    reporting: { redact: ${JSON.stringify(names)} },`);
  if (options.profile) {
    text = text.replace("  default: {", `  environments: { ${options.profile}: {} },\n  default: {`);
  }
  writeFileSync(configPath, text);
  for (const [file, content] of Object.entries(options.dotenv ?? {})) {
    writeFileSync(join(dir, file), content);
  }
  return dir;
};

describe("reporting.redact in a worker (D-96 item 3)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearSecrets();
    clearProjectCache();
  });

  it("featureEntry registers the names the resolved config lists, though the name does not look secret", async () => {
    vi.stubEnv("CAFE_RELAY_ADDRESS", "relay-worker-value-0001");
    const dir = withRedactNames("scope/scoped-groups", "worker-redact-async", ["CAFE_RELAY_ADDRESS"]);
    expect(redact("boom relay-worker-value-0001")).toBe("boom relay-worker-value-0001");
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(redact("boom relay-worker-value-0001")).toBe("boom ‹CAFE_RELAY_ADDRESS›");
  });

  it("featureEntrySync does the same for the synchronous hosts", () => {
    vi.stubEnv("CAFE_RELAY_ADDRESS", "relay-worker-value-0002");
    const dir = withRedactNames("scope/scoped-groups", "worker-redact-sync", ["CAFE_RELAY_ADDRESS"]);
    clearProjectCache();
    featureEntrySync("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(redact("boom relay-worker-value-0002")).toBe("boom ‹CAFE_RELAY_ADDRESS›");
  });

  it("masks a name set only in .env in the project, with no process variable (the run's env pool)", async () => {
    const dir = withRedactNames("scope/scoped-groups", "worker-redact-dotenv", ["CAFE_RELAY_FILE"], {
      dotenv: { ".env": "CAFE_RELAY_FILE=relay-file-worker-1\n" },
    });
    // Computed key: the name is not declared in turbo.json, and no process variable holds it.
    const FILE_KEY = "CAFE_RELAY_FILE";
    expect(process.env[FILE_KEY]).toBeUndefined();
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(redact("boom relay-file-worker-1")).toBe("boom ‹CAFE_RELAY_FILE›");
  });

  it("masks a name set only in .env.<profile> when the feature runs under that profile", async () => {
    const dir = withRedactNames("scope/scoped-groups", "worker-redact-profile", ["CAFE_RELAY_CI"], {
      profile: "ci",
      dotenv: { ".env.ci": "CAFE_RELAY_CI=relay-ci-worker-1\n" },
    });
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {}, profile: "default" });
    expect(redact("boom relay-ci-worker-1")).toBe("boom relay-ci-worker-1");
    clearProjectCache();
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {}, profile: "ci" });
    expect(redact("boom relay-ci-worker-1")).toBe("boom ‹CAFE_RELAY_CI›");
  });

  it("registers nothing for a config that lists no names", async () => {
    vi.stubEnv("CAFE_RELAY_ADDRESS", "relay-worker-value-0003");
    const dir = materialize("scope/scoped-groups");
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(redact("boom relay-worker-value-0003")).toBe("boom relay-worker-value-0003");
  });
});

describe("featureEntry", () => {
  it("imports only the files the feature's node can see under stepScoping scoped", async () => {
    const dir = materialize("scope/scoped-groups");
    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });

    expect(entry.node).toBe("shop/cart");
    expect(entry.nodeOrigin).toBe("path");
    expect(entry.project.source).toBe("in-process");
    expect(entry.files.map((file) => relative(dir, file).split("\\").join("/"))).toEqual([
      "groups/shop/cart/cart.steps.ts",
      "groups/shop/cart/node.ts",
      "groups/shop/node.ts",
      "groups/shop/shop.steps.ts",
      "suite.ts",
    ]);
    expect(expressionsOf(entry)).toEqual([
      "the cart has an item",
      "a shopper arrives",
      "a user is signed in",
      "the service is up",
      "a user is signed in",
    ]);
    expect(entry.visibleStepIds).toHaveLength(5);
    // The feature's scopes see exactly the visible steps.
    expect(entry.plan.root.children.at(-1)?.steps).toEqual([...entry.visibleSteps]);
    expect([...entry.plan.stepsById.values()]).toEqual(expect.arrayContaining([...entry.visibleSteps]));
    expect(entry.plan.stepsById.size).toBe(entry.visibleSteps.length);
  });

  it("imports every step file under stepScoping global and still runs in the feature's group environment", async () => {
    const dir = materialize("scope/global-groups");
    const entry = await featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: {} });

    // The root and each of the four nodes, with the file that holds each one's steps.
    expect(entry.files).toHaveLength(9);
    // The shop node's own steps first, then the root's it inherits, then the steps of the nodes below and beside it:
    // under global scoping a feature sees all of them.
    expect(expressionsOf(entry)).toEqual([
      "a shopper arrives",
      "a user is signed in",
      "the service is up",
      "a user is signed in",
      "an api admin signs in",
      "a user is signed in",
      "an invoice is due",
      "the cart has an item",
    ]);
  });

  it("reports a suite tree's definitions where the author called them, not where the executor registered them", async () => {
    const dir = materialize("behaviour/tree-world");
    const entry = await featureEntry("features/world.feature", loaderFor(dir), { cwd: dir, env: {} });

    const steps = new Map(entry.visibleSteps.map((step) => [String(step.expression), step] as const));
    const [small, refill] = [steps.get("a {size} cup"), [...steps.values()].find((step) => String(step.expression).includes("refill"))];
    expect(small?.source?.file).toBe(toPosix(join(dir, "suite.ts")));
    expect(small?.source?.line).toBeGreaterThan(0);
    expect(refill?.source?.file).toBe(toPosix(join(dir, "groups", "orders", "orders.steps.ts")));
    expect(refill?.source?.line).toBe(4);
    const hooks = [...entry.plan.hooksById.values()].filter((hook) => hook.source?.file === toPosix(join(dir, "suite.ts")));
    // The process hooks (BeforeAll, AfterAll) register as feature hooks, so each of those joins the BeforeFeature and
    // AfterFeature of the file.
    expect(hooks.map((hook) => hook.type).sort()).toEqual([
      "afterFeature", "afterFeature", "afterScenario",
      "beforeFeature", "beforeFeature", "beforeScenario",
    ]);
    for (const step of entry.visibleSteps) {
      expect(step.source?.file?.startsWith(toPosix(dir))).toBe(true);
    }
    // The tree registry is process-wide: leave nothing of this project for the tests after.
    resetTreeRegistry();
  });

  it("places a root feature in a module by its @scope tag", async () => {
    const dir = materialize("scope/scoped-groups");
    const entry = await featureEntry("features/hoisted.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(entry.node).toBe("api/billing");
    expect(entry.nodeOrigin).toBe("scope-tag");
  });

  it("accepts an absolute feature path and uses the text it is given", async () => {
    const dir = materialize("scope/scoped-groups");
    const entry = await featureEntry(join(dir, "features", "smoke.feature"), loaderFor(dir), {
      cwd: dir,
      env: {},
      source: "Feature: Given text\n  Scenario: S\n    Given the service is up\n",
    });
    expect(entry.uri).toBe("features/smoke.feature");
    expect(entry.feature.name).toBe("Given text");
    expect(entry.feature.uri).toBe("features/smoke.feature");
  });

  it("can skip the support roots, as the Vitest adapter does", async () => {
    const dir = materialize("resolution/support-root");
    const withSupport = await featureEntry("features/support.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(expressionsOf(withSupport).sort()).toEqual(["a step from the steps root", "a step from the support root"]);

    const without = await featureEntry("features/support.feature", loaderFor(dir), {
      cwd: dir,
      env: {},
      roots: ["events", "steps"],
    });
    expect(expressionsOf(without)).toEqual(["a step from the steps root"]);
  });

  it("imports a step file that a support root matches too, when only events and steps are loaded", async () => {
    const dir = materialize("resolution/support-root");
    // The support root now also matches the steps root's own files, as an `app: ["src"]` root does.
    writeFileSync(
      join(dir, "autometa.config.ts"),
      readFileSync(join(dir, "autometa.config.ts"), "utf8").replace('support: ["support-steps"]', 'support: ["steps", "support-steps"]')
    );
    const entry = await featureEntry("features/support.feature", loaderFor(dir), { cwd: dir, env: {}, roots: ["events", "steps"] });
    expect(entry.files.map((file) => relative(dir, file).split("\\").join("/"))).toContain("steps/root.steps.ts");
    expect(expressionsOf(entry)).toEqual(["a step from the steps root"]);
  });

  it("stops with the placement error for a directory that names an undeclared group", async () => {
    const dir = materialize("scope/hoisted-directory");
    await expect(
      featureEntry("features/ghost/ghost.feature", loaderFor(dir), { cwd: dir, env: {} })
    ).rejects.toMatchObject({ code: "AM2108" });
  });

  it("stops with AM2108 when a @scope tag names a group that is not declared", async () => {
    const dir = materialize("scope/scoped-groups");
    await expect(
      featureEntry("features/smoke.feature", loaderFor(dir), {
        cwd: dir,
        env: {},
        source: "@scope(missing)\nFeature: F\n  Scenario: S\n    Given the service is up\n",
      })
    ).rejects.toMatchObject({ code: "AM2108", diagnostics: [expect.objectContaining({ node: "missing" })] });
  });
});

describe("featureEntry options for a host that has already done some of the work", () => {
  it("uses the project it is given instead of looking one up", async () => {
    const dir = materialize("scope/scoped-groups");
    const handle = await getProject({ cwd: dir, env: {} });
    // `cwd` and `env` point nowhere: a lookup would fail, so the given project must be the one used.
    const entry = await featureEntry("groups/shop/browse.feature", loaderFor(dir), {
      project: handle,
      cwd: join(base, "nowhere"),
      env: {},
    });
    expect(entry.project).toBe(handle);
    expect(entry.node).toBe("shop");
  });

  it("resolves from a config the caller has loaded, without searching for it or running it again", async () => {
    const dir = materialize("resolution/named-config");
    const configPath = join(dir, "autometa.e2e.config.ts");
    const loaded = await loadProject({ cwd: dir, env: {} });
    const config = jiti(dir, { interopDefault: true, cache: false })(configPath) as { default?: unknown };
    const handle = await getProject({
      cwd: join(base, "elsewhere"),
      env: {},
      loaded: { config: (config.default ?? config) as never, path: configPath },
    });
    expect(handle.source).toBe("in-process");
    expect(handle.root).toBe(dir);
    expect(handle.model.files).toEqual(loaded.input.files);
  });

  describe("when no file declared a node", () => {
    const registry = sharedState<unknown>("@autometa/suite-tree/registry", 2, "@autometa/suite-tree");
    let held: unknown;
    beforeEach(() => {
      held = registry.read();
      registry.clear();
    });
    afterEach(() => {
      if (held === undefined) {
        registry.clear();
      } else {
        registry.set(held);
      }
    });

    it("builds the feature's environment with the executor the host passes: no steps, no hooks", async () => {
      const dir = materialize("resolution/named-config");
      const environment = {
        getPlan: () => ({ root: { children: [] }, stepsById: new Map(), hooksById: new Map(), scopesById: new Map() }),
      };
      const executor = { createEnvironment: () => ({ environment, steps: [], hooks: [] }) } as never;
      const empty = await featureEntry("features/named.feature", () => ({}), { cwd: dir, env: {}, executor });
      expect(empty.environment).toBe(environment);
      expect(empty.visibleSteps).toEqual([]);
    });

    it("hands the host the caller names to the executor, and nothing when the caller names none (D-109)", async () => {
      const dir = materialize("resolution/named-config");
      const environment = {
        getPlan: () => ({ root: { children: [] }, stepsById: new Map(), hooksById: new Map(), scopesById: new Map() }),
      };
      const seen: unknown[] = [];
      const executor = {
        createEnvironment: (request: { host?: unknown }) => {
          seen.push(request.host);
          return { environment, steps: [], hooks: [] };
        },
      } as never;
      await featureEntry("features/named.feature", () => ({}), { cwd: dir, env: {}, executor });
      await featureEntry("features/named.feature", () => ({}), { cwd: dir, env: {}, executor, host: { name: "Vitest", wholeRun: false } });
      await featureEntry("features/named.feature", () => ({}), { cwd: dir, env: {}, executor, host: { name: "the standalone runtime", wholeRun: true } });
      expect(seen).toEqual([undefined, { name: "Vitest", wholeRun: false }, { name: "the standalone runtime", wholeRun: true }]);
      // The request has no `host` key at all when the caller names none: an older suite-tree sees the request it always did.
      const keys: string[][] = [];
      const inspecting = { createEnvironment: (request: object) => (keys.push(Object.keys(request)), { environment, steps: [], hooks: [] }) } as never;
      await featureEntry("features/named.feature", () => ({}), { cwd: dir, env: {}, executor: inspecting });
      expect(keys[0]).not.toContain("host");
    });

    it("stops with AM2506 naming the feature when nothing in the process can build an environment", async () => {
      const dir = materialize("resolution/named-config");
      const failure = await featureEntry("features/named.feature", () => ({}), { cwd: dir, env: {} }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ProjectError);
      expect((failure as ProjectError).diagnostics).toEqual([
        expect.objectContaining({ code: AM2506, uri: "features/named.feature" }),
      ]);
    });
  });
});

describe("featureEntry: the quarantine file", () => {
  afterEach(() => {
    clearProjectCache();
  });

  it("lists the entries that hold in the feature, the same from a manifest as from an in-process load", async () => {
    const dir = materialize("scope/scoped-groups");
    const uri = "groups/shop/cart/cart.feature";
    const first = resolveLoadedProject(await loadProject({ cwd: dir, env: {} })).features.find((feature) => feature.uri === uri)?.scenarios[0];
    expect(first).toBeDefined();
    const base = { reason: "The cart service answers 500", owner: "shop-team", since: "2026-12-01" };
    writeFileSync(
      join(dir, "autometa.quarantine.json"),
      JSON.stringify({
        version: 1,
        entries: [
          { ...base, feature: uri, scenario: first?.name },
          { ...base, feature: "groups/shop/cart/gone.feature", scenario: "Gone" },
        ],
      })
    );
    clearProjectCache();
    const { path, model } = await writeFor(dir, { definitions: false });
    expect(model.quarantine?.entries.map((entry) => entry.state)).toEqual(["active", "unmatched"]);

    const inProcess = await featureEntry(uri, loaderFor(dir), { cwd: dir, env: {} });
    const manifest = await featureEntry(uri, loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    expect(inProcess.quarantine).toEqual([{ index: 0, line: first?.line, entry: { ...base, feature: uri, scenario: first?.name } }]);
    expect(manifest.project.source).toBe("manifest");
    expect(manifest.quarantine).toEqual(inProcess.quarantine);

    const other = await featureEntry("groups/api/billing/invoice.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(other.quarantine).toEqual([]);
  });

  it("is empty for a project with no quarantine file", async () => {
    const dir = materialize("scope/scoped-groups");
    rmSync(join(dir, "autometa.quarantine.json"), { force: true });
    clearProjectCache();
    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    expect(entry.quarantine).toEqual([]);
  });
});

describe("getProject: the quarantine file follows the feature files", () => {
  const uri = "groups/shop/cart/cart.feature";
  const base = { reason: "The cart service answers 500", owner: "shop-team", since: "2026-12-01" };

  /** A project whose quarantine file holds one entry, for the first scenario of the cart feature. */
  const quarantined = async (): Promise<{ dir: string; first: { name: string; line: number } }> => {
    const dir = materialize("scope/scoped-groups");
    const first = resolveLoadedProject(await loadProject({ cwd: dir, env: {} })).features.find((feature) => feature.uri === uri)?.scenarios[0];
    expect(first).toBeDefined();
    writeFileSync(
      join(dir, "autometa.quarantine.json"),
      JSON.stringify({ version: 1, entries: [{ ...base, feature: uri, scenario: first?.name }] })
    );
    clearProjectCache();
    return { dir, first: { name: first?.name as string, line: first?.line as number } };
  };

  const states = (handle: { model: ProjectModel }): string[] => (handle.model.quarantine?.entries ?? []).map((entry) => entry.state);

  afterEach(() => {
    clearProjectCache();
  });

  it("stops holding an entry when its expiry day ends, in a process that stays up past midnight UTC", async () => {
    const { dir, first } = await quarantined();
    writeFileSync(
      join(dir, "autometa.quarantine.json"),
      JSON.stringify({ version: 1, entries: [{ ...base, expires: "2027-03-01", feature: uri, scenario: first.name }] })
    );
    clearProjectCache();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2027-03-01T23:59:00Z"));
      expect(states(await getProject({ cwd: dir, env: {} }))).toEqual(["active"]);
      expect(states(getProjectSync({ cwd: dir, env: {} }))).toEqual(["active"]);

      vi.setSystemTime(new Date("2027-03-02T00:01:00Z"));
      expect(states(await getProject({ cwd: dir, env: {} }))).toEqual(["expired"]);
      expect(states(getProjectSync({ cwd: dir, env: {} }))).toEqual(["expired"]);
      expect((await featureEntry(uri, loaderFor(dir), { cwd: dir, env: {} })).quarantine).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the project while no feature changes", async () => {
    const { dir } = await quarantined();
    const first = await getProject({ cwd: dir, env: {} });
    expect(await getProject({ cwd: dir, env: {} })).toBe(first);
    expect(getProjectSync({ cwd: dir, env: {} })).toBe(first);
    expect(states(first)).toEqual(["active"]);
  });

  it("stops matching an entry when its scenario is renamed, with the config and the quarantine file unchanged", async () => {
    const { dir, first } = await quarantined();
    const before = await getProject({ cwd: dir, env: {} });
    expect(states(before)).toEqual(["active"]);
    expect((await featureEntry(uri, loaderFor(dir), { cwd: dir, env: {} })).quarantine.map((hold) => hold.line)).toEqual([first.line]);

    const file = join(dir, uri);
    writeFileSync(file, readFileSync(file, "utf8").replace(`Scenario: ${first.name}`, `Scenario: ${first.name} renamed`));

    const after = await getProject({ cwd: dir, env: {} });
    expect(after).not.toBe(before);
    expect(states(after)).toEqual(["unmatched"]);
    expect((await featureEntry(uri, loaderFor(dir), { cwd: dir, env: {} })).quarantine).toEqual([]);
    // The finding the plan reports for an entry that names nothing is there for the renamed scenario.
    expect(quarantineFindings(after.model.quarantine as QuarantineResolution).map((finding) => finding.code)).toEqual(["AM7003"]);
  });

  it("moves an entry to the new line when lines are inserted above its scenario", async () => {
    const { dir, first } = await quarantined();
    expect((await getProject({ cwd: dir, env: {} })).model.quarantine?.entries[0]?.matches[0]?.line).toBe(first.line);

    const file = join(dir, uri);
    writeFileSync(file, readFileSync(file, "utf8").replace(/\n(\s*)(@[^\n]*\n\s*)?Scenario: /, (found) => `\n\n\n${found.slice(1)}`));

    const after = await getProject({ cwd: dir, env: {} });
    const matches = after.model.quarantine?.entries[0]?.matches;
    expect(matches?.[0]?.line).toBe(first.line + 2);
    const entry = await featureEntry(uri, loaderFor(dir), { cwd: dir, env: {} });
    expect(entry.quarantine.map((hold) => hold.line)).toEqual([first.line + 2]);
  });

  it("matches an entry once a feature that did not parse when the project loaded is repaired", async () => {
    const { dir } = await quarantined();
    const file = join(dir, uri);
    const repaired = readFileSync(file, "utf8");
    // Broken before the first load: the load skips the file, and the entry has nothing to match.
    writeFileSync(file, `${repaired}\n  Scenario Outline\n    nonsense @@\n`);
    utimesSync(file, new Date("2026-01-01T00:00:00Z"), new Date("2026-01-01T00:00:00Z"));
    clearProjectCache();
    expect(states(await getProject({ cwd: dir, env: {} }))).toEqual(["unmatched"]);

    // Repaired in place, with no clear of the cache (a watching host sees an edit, not an add or a removal).
    writeFileSync(file, repaired);
    utimesSync(file, new Date("2026-01-02T00:00:00Z"), new Date("2026-01-02T00:00:00Z"));
    expect(states(await getProject({ cwd: dir, env: {} }))).toEqual(["active"]);

    writeFileSync(file, `${repaired}\n  Scenario Outline\n    nonsense @@\n`);
    utimesSync(file, new Date("2026-01-03T00:00:00Z"), new Date("2026-01-03T00:00:00Z"));
    clearProjectCache();
    expect(states(getProjectSync({ cwd: dir, env: {} }))).toEqual(["unmatched"]);
    writeFileSync(file, repaired);
    utimesSync(file, new Date("2026-01-04T00:00:00Z"), new Date("2026-01-04T00:00:00Z"));
    expect(states(getProjectSync({ cwd: dir, env: {} }))).toEqual(["active"]);
  });

  it("does the same through getProjectSync", async () => {
    const { dir, first } = await quarantined();
    expect(states(getProjectSync({ cwd: dir, env: {} }))).toEqual(["active"]);
    const file = join(dir, uri);
    writeFileSync(file, readFileSync(file, "utf8").replace(`Scenario: ${first.name}`, `Scenario: ${first.name} renamed`));
    expect(states(getProjectSync({ cwd: dir, env: {} }))).toEqual(["unmatched"]);
  });
});

describe("the manifest", () => {
  it("gives the same placement and the same visible steps as resolving in-process", async () => {
    const dir = materialize("scope/scoped-groups");
    const { path } = await writeFor(dir, { definitions: false });
    const withManifest = await featureEntry("groups/api/billing/invoice.feature", loaderFor(dir), {
      cwd: dir,
      env: { AUTOMETA_MANIFEST: path },
    });
    const without = await featureEntry("groups/api/billing/invoice.feature", loaderFor(dir), { cwd: dir, env: {} });

    expect(withManifest.project.source).toBe("manifest");
    expect(withManifest.project.manifestPath).toBe(path);
    expect(without.project.source).toBe("in-process");
    expect(withManifest.node).toBe(without.node);
    expect(withManifest.visibleStepIds).toEqual(without.visibleStepIds);
    expect(withManifest.files).toEqual(without.files);
    expect(withManifest.config).toEqual(without.config);
  });

  it("checks a manifest written with definitions against what the worker registered", async () => {
    const dir = materialize("scope/scoped-groups");
    const { path, model } = await writeFor(dir, { definitions: true });
    expect(model.definitions).toBe(true);

    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), {
      cwd: dir,
      env: { AUTOMETA_MANIFEST: path },
    });
    // The ids a worker derives are the ones the model holds.
    for (const id of entry.visibleStepIds) {
      expect(model.steps[id]).toBeDefined();
    }
    expect(entry.visibleStepIds).toEqual(model.nodes.find((node) => node.id === "shop/cart")?.visible.steps);
  });

  it("reports AM1010 naming the file when a step file changed after the manifest was written", async () => {
    const dir = materialize("scope/scoped-groups");
    const { path } = await writeFor(dir, { definitions: true });

    const file = join(dir, "groups", "shop", "cart", "cart.steps.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace("the cart has an item", "the cart holds an item"), "utf8");

    const attempt = featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), {
      cwd: dir,
      env: { AUTOMETA_MANIFEST: path },
    });
    await expect(attempt).rejects.toBeInstanceOf(ProjectError);
    await expect(attempt).rejects.toMatchObject({
      code: AM1010,
      exitCode: 3,
      diagnostics: [expect.objectContaining({ files: ["groups/shop/cart/cart.steps.ts"], manifestPath: toPosix(path) })],
    });
    await expect(attempt).rejects.toThrow(/autometa run/u);
  });

  it("does not compare files the worker did not import", async () => {
    const dir = materialize("scope/scoped-groups");
    const { path } = await writeFor(dir, { definitions: true });
    // The api group's file changes, but a shop feature never imports it.
    const file = join(dir, "groups", "api", "billing", "billing.steps.ts");
    writeFileSync(file, readFileSync(file, "utf8").replace("an invoice is due", "an invoice is overdue"), "utf8");

    await expect(
      featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } })
    ).resolves.toMatchObject({ node: "shop" });
  });

  it("reports AM1011 for a file that is missing, is not JSON, or names another schema", async () => {
    const dir = materialize("resolution/named-config");
    const missing = join(dir, "nope.json");
    await expect(getProject({ cwd: dir, env: { AUTOMETA_MANIFEST: missing } })).rejects.toMatchObject({
      code: AM1011,
      exitCode: 3,
    });

    const garbage = join(dir, "garbage.json");
    writeFileSync(garbage, "{ not json", "utf8");
    await expect(getProject({ cwd: dir, env: { AUTOMETA_MANIFEST: garbage } })).rejects.toThrow(/not valid JSON/u);

    const other = join(dir, "other.json");
    writeFileSync(other, JSON.stringify({ schema: "autometa.project/v9" }), "utf8");
    await expect(getProject({ cwd: dir, env: { AUTOMETA_MANIFEST: other } })).rejects.toThrow(
      /uses schema "autometa\.project\/v9"/u
    );
    expect(() => readManifest(other)).toThrow(ProjectError);
  });

  it("writes one file per manifest, named by rev and a hash of its text, and reads it back unchanged", async () => {
    const dir = materialize("resolution/named-config");
    const { path, model } = await writeFor(dir, { definitions: false });
    expect(basename(path)).toMatch(new RegExp(`^${model.rev}-[0-9a-f]{16}\\.json$`, "u"));
    expect(readManifest(path)).toEqual(model);
    expect(writeManifest(model, { cacheDir: join(dir, ".cache") })).toBe(path);
  });
});

describe("getProject", () => {
  it("resolves in-process under AUTOMETA_ENVIRONMENT and keeps the result until the config changes", async () => {
    const dir = materialize("resolution/profile-env-var");
    const first = await getProject({ cwd: dir, env: { AUTOMETA_ENVIRONMENT: "alt" } });
    expect(first.source).toBe("in-process");
    expect(first.model.profile).toEqual({ name: "alt", source: "env-var", available: ["default", "alt"] });
    expect(first.model.files?.steps).toEqual(["steps/alt.steps.ts", "steps/suite.ts"]);
    expect(await getProject({ cwd: dir, env: { AUTOMETA_ENVIRONMENT: "alt" } })).toBe(first);

    const other = await getProject({ cwd: dir, env: {} });
    expect(other.model.profile?.name).toBe("default");
    expect(other.model.files?.steps).toEqual(["steps/default.steps.ts", "steps/suite.ts"]);
  });

  it("lists the roots again after clearProjectCache, so a file added while watching is seen", async () => {
    const dir = materialize("resolution/named-config");
    const first = await getProject({ cwd: dir, env: {} });
    const before = first.model.files?.steps ?? [];
    writeFileSync(join(dir, "steps", "extra.steps.ts"), "export {};\n");
    expect(await getProject({ cwd: dir, env: {} })).toBe(first);
    clearProjectCache();
    const again = await getProject({ cwd: dir, env: {} });
    expect(again).not.toBe(first);
    expect(again.model.files?.steps).toEqual([...before, "steps/extra.steps.ts"].sort());
  });

  it("does not let a load that started before clearProjectCache put its result back", async () => {
    const dir = materialize("resolution/named-config");
    const options = { cwd: dir, env: {} };
    // The load starts, lists the roots, and is cleared while it is still running.
    const stale = getProject(options);
    clearProjectCache();
    await stale;
    // A step file added after the clear is seen by the next call: nothing stale was kept.
    writeFileSync(join(dir, "steps", "added.steps.ts"), "export {};\n");
    const next = await getProject(options);
    expect(next).not.toBe(await stale);
    expect(next.model.files?.steps).toContain("steps/added.steps.ts");
    expect(await getProject(options)).toBe(next);
  });

  it("keeps two config instances for one path apart, in the async and the sync form", async () => {
    const dir = materialize("resolution/named-config");
    const configPath = join(dir, "autometa.e2e.config.ts");
    const config = jiti(dir, { interopDefault: true, cache: false })(configPath) as { default?: unknown };
    const first = (config.default ?? config) as never;
    // A host that rebuilds its config (a watching one) hands in a new object for the same file.
    const second = Object.create(first) as never;
    expect(second).not.toBe(first);
    const common = { cwd: dir, env: {} };
    const a = await getProject({ ...common, loaded: { config: first, path: configPath } });
    const b = await getProject({ ...common, loaded: { config: second, path: configPath } });
    expect(b).not.toBe(a);
    // The same instance is still cached.
    expect(await getProject({ ...common, loaded: { config: first, path: configPath } })).toBe(a);
    expect(getProjectSync({ ...common, loaded: { config: first, path: configPath } })).toBe(a);
    expect(getProjectSync({ ...common, loaded: { config: second, path: configPath } })).toBe(b);
  });

  it("names a named config's folder as the project root", async () => {
    const dir = materialize("resolution/named-config");
    const handle = await getProject({ cwd: join(dir, "features"), env: {} });
    expect(handle.root).toBe(dir);
  });
});

describe("the synchronous entry", () => {
  const syncLoaderFor = (dir: string) => {
    const load = loaderFor(dir);
    return (file: string): unknown => load(file);
  };

  it("gives the same entry as featureEntry for the same feature", async () => {
    const dir = materialize("scope/scoped-groups");
    const wanted = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: {} });
    clearProjectCache();
    const entry = featureEntrySync("groups/shop/cart/cart.feature", syncLoaderFor(dir), { cwd: dir, env: {} });

    expect(entry.uri).toBe(wanted.uri);
    expect(entry.node).toBe(wanted.node);
    expect(entry.nodeOrigin).toBe(wanted.nodeOrigin);
    expect(entry.files).toEqual(wanted.files);
    expect(expressionsOf(entry)).toEqual(expressionsOf(wanted));
    expect(entry.visibleStepIds).toEqual(wanted.visibleStepIds);
    expect(entry.project.model.rev).toBe(wanted.project.model.rev);
  });

  it("stops with the same errors", () => {
    const dir = materialize("scope/scoped-groups");
    expect(() =>
      featureEntrySync("features/smoke.feature", syncLoaderFor(dir), {
        cwd: dir,
        env: {},
        source: "@scope(missing)\nFeature: F\n  Scenario: S\n    Given the service is up\n",
      })
    ).toThrowError(expect.objectContaining({ code: AM2108 }));
  });

  it("refuses a loader that returns a promise, instead of collecting nothing", () => {
    const dir = materialize("scope/scoped-groups");
    expect(() =>
      featureEntrySync("groups/shop/cart/cart.feature", () => Promise.resolve({}), { cwd: dir, env: {} })
    ).toThrow(/returned a promise/u);
  });

  it("gives the promise error a stable code (AM1015) and names the file", () => {
    const dir = materialize("scope/scoped-groups");
    let thrown: unknown;
    try {
      featureEntrySync("groups/shop/cart/cart.feature", () => Promise.resolve({}), { cwd: dir, env: {} });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ProjectError);
    expect(thrown).toMatchObject({ code: AM1015, exitCode: 3 });
    expect((thrown as ProjectError).diagnostics[0]?.file).toMatch(/\.ts$/u);
    expect((thrown as ProjectError).message).toContain("use featureEntry where the host can wait");
  });

  it("reads a manifest, and checks it, as the asynchronous entry does", async () => {
    const dir = materialize("scope/scoped-groups");
    const { path } = await writeFor(dir, { definitions: true });
    const entry = featureEntrySync("groups/shop/cart/cart.feature", syncLoaderFor(dir), {
      cwd: dir,
      env: { AUTOMETA_MANIFEST: path },
    });
    expect(entry.project.source).toBe("manifest");
    expect(entry.project.manifestPath).toBe(path);

    writeFileSync(
      join(dir, "suite.ts"),
      readFileSync(join(dir, "suite.ts"), "utf8").replace("the service is up", "the service is running")
    );
    expect(() =>
      featureEntrySync("groups/shop/cart/cart.feature", syncLoaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } })
    ).toThrowError(expect.objectContaining({ code: AM1010 }));
  });
});

describe("getProjectSync", () => {
  it("shares its cache with getProject, so a worker resolves once whichever it calls", async () => {
    const dir = materialize("resolution/profile-env-var");
    const first = getProjectSync({ cwd: dir, env: { AUTOMETA_ENVIRONMENT: "alt" } });
    expect(first.source).toBe("in-process");
    expect(first.model.files?.steps).toEqual(["steps/alt.steps.ts", "steps/suite.ts"]);
    expect(getProjectSync({ cwd: dir, env: { AUTOMETA_ENVIRONMENT: "alt" } })).toBe(first);
    expect(await getProject({ cwd: dir, env: { AUTOMETA_ENVIRONMENT: "alt" } })).toBe(first);
    clearProjectCache();
    expect(getProjectSync({ cwd: dir, env: { AUTOMETA_ENVIRONMENT: "alt" } })).not.toBe(first);
  });

  it("reads the manifest the environment names and raises AM1011 for one that is missing", async () => {
    const dir = materialize("resolution/named-config");
    const { path } = await writeFor(dir, { definitions: false });
    expect(getProjectSync({ cwd: dir, env: { AUTOMETA_MANIFEST: path } }).source).toBe("manifest");
    expect(() => getProjectSync({ cwd: dir, env: { AUTOMETA_MANIFEST: join(dir, "nope.json") } })).toThrowError(
      expect.objectContaining({ code: AM1011 })
    );
  });
});

describe("bind", () => {
  const model = { definitions: false, steps: {}, nodes: [] } as unknown as ProjectModel;

  it("builds the lookup without comparing when the model has no definitions", () => {
    const bound = bind(model, [{ id: "a", node: "root", definition: 1 }]);
    expect(bound.get("a")).toBe(1);
    expect(bound.get("b")).toBeUndefined();
    expect(bound.ids).toEqual(["a"]);
  });

  it("names the files of definitions that are missing and extra", () => {
    const withDefinitions = {
      definitions: true,
      steps: {
        gone: { id: "gone", source: { file: "steps/a.ts" } },
        kept: { id: "kept", source: { file: "steps/a.ts" } },
        elsewhere: { id: "elsewhere", source: { file: "steps/b.ts" } },
      },
    } as unknown as ProjectModel;
    expect(() =>
      bind(
        withDefinitions,
        [
          { id: "kept", node: "root", file: "steps/a.ts", definition: 0 },
          { id: "new", node: "root", file: "steps/c.ts", definition: 0 },
        ],
        { loadedFiles: new Set(["steps/a.ts", "steps/c.ts"]) }
      )
    ).toThrowError(/steps\/a\.ts, steps\/c\.ts/u);
  });

  describe("the steps of a step pack", () => {
    // A pack file under the step roots, attached to two groups. A worker for a `shop` feature imports shop's node file
    // and loads the pack's file as a step file, but never imports bar's node, so bar's copy is not registered.
    const twoGroups = {
      definitions: true,
      steps: {
        "shop:order": { id: "shop:order", node: "shop", pack: "order-steps", source: { file: "packs/order.ts" } },
        "bar:order": { id: "bar:order", node: "bar", pack: "order-steps", source: { file: "packs/order.ts" } },
        own: { id: "own", node: "shop", source: { file: "groups/shop/shop.steps.ts" } },
      },
    } as unknown as ProjectModel;
    const loadedFiles = new Set(["packs/order.ts", "groups/shop/shop.steps.ts"]);

    it("does not call a manifest stale because a group that attaches the pack was not imported", () => {
      const bound = bind(
        twoGroups,
        [
          { id: "shop:order", node: "shop", file: "packs/order.ts", definition: 1 },
          { id: "own", node: "shop", file: "groups/shop/shop.steps.ts", definition: 2 },
        ],
        { loadedFiles }
      );
      expect(bound.get("shop:order")).toBe(1);
    });

    it("still compares the steps a node wrote itself", () => {
      expect(() =>
        bind(twoGroups, [{ id: "shop:order", node: "shop", file: "packs/order.ts", definition: 1 }], { loadedFiles })
      ).toThrowError(/groups\/shop\/shop\.steps\.ts/u);
    });
  });
});
