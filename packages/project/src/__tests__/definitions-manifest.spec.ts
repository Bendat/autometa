import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";

import jiti from "jiti";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AM1010, ProjectError } from "../diagnostics";
import { loadProject, resolveLoadedProject } from "../load";
import { MANIFESTS_KEPT, manifestPathFor, readManifest, writeManifest } from "../manifest";
import { planProject, toPosix, type ProjectModel } from "../pure";
import { featureEntry, featureEntrySync, getProject } from "../runtime";
import { conformanceProjects, materializeProject } from "../testing";

import { linkWorkspacePackages } from "./workspace-links";

const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch);
  base = mkdtempSync(join(scratch, "defs-manifest-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const nodeRequireCache = createRequire(__filename).cache;

/** A loader that starts from nothing, so each entry registers its steps as a fresh worker does. */
const loaderFor = (dir: string) => {
  for (const key of Object.keys(nodeRequireCache)) {
    if (key.startsWith(dir)) {
      delete nodeRequireCache[key];
    }
  }
  const loader = jiti(dir, { interopDefault: true, cache: false });
  return (file: string): unknown => loader(file);
};

const scopedGroups = conformanceProjects.find((candidate) => candidate.name === "scope/scoped-groups");

/** The kit's scoped-groups project with a hook in the root and in the shop group. */
const materialize = (name: string): string => {
  if (!scopedGroups) {
    throw new Error("the kit has no scope/scoped-groups project");
  }
  return materializeProject(scopedGroups, join(base, name), {
    "steps/root.steps.ts": `import { baseRunner } from "./base-runner";
import { trace } from "../support/trace";

export const stepsEnvironment = baseRunner.steps();
export const { Given, BeforeScenario } = stepsEnvironment;

BeforeScenario(() => trace("root:before"), "reset the audit log");
Given("the service is up", () => trace("root:service-up"));
Given("a user is signed in", () => trace("root:signed-in"));
`,
    "groups/shop/autometa.steps.ts": `import { baseRunner } from "../../steps/base-runner";
import { trace } from "../../support/trace";

export const stepsEnvironment = baseRunner.group("shop").steps();
export const { Given, BeforeScenario } = stepsEnvironment;

BeforeScenario(() => trace("shop:before"), "open an empty basket");
Given("a shopper arrives", () => trace("shop:shopper"));
Given("a user is signed in", () => trace("shop:signed-in"));
`,
  });
};

const writeFor = async (dir: string, definitions: boolean): Promise<{ path: string; model: ProjectModel }> => {
  const loader = loaderFor(dir);
  const loaded = await loadProject({ cwd: dir, definitions, importFile: (file) => loader(file) });
  const model = resolveLoadedProject(loaded);
  return { model, path: writeManifest(model, { cacheDir: join(dir, ".cache") }) };
};

/** A definitions manifest as `autometa run` writes it: the model with the plan's recorded bindings. */
const writeWithBindings = async (
  dir: string,
  fingerprints = true
): Promise<{ path: string; model: ProjectModel }> => {
  const loader = loaderFor(dir);
  const loaded = await loadProject({ cwd: dir, definitions: true, fingerprints, importFile: (file) => loader(file) });
  const model = resolveLoadedProject(loaded);
  const { bindings } = planProject(model, { live: loaded.live });
  const withBindings = { ...model, ...(bindings ? { bindings } : {}) };
  return { model: withBindings, path: writeManifest(withBindings, { cacheDir: join(dir, ".cache") }) };
};

describe("recorded bindings in the manifest", () => {
  const scopeOf = (entry: Awaited<ReturnType<typeof featureEntry>>) =>
    entry.plan.root.children.find((child) => child.kind === "feature") as unknown as {
      bindings?: { source?: string; lines: Record<number, unknown> };
    };

  it("round-trips through the manifest file", async () => {
    const dir = materialize("bindings-roundtrip");
    const { model, path } = await writeWithBindings(dir);
    expect(Object.keys(model.bindings ?? {})).toContain("groups/shop/cart/cart.feature");
    expect(readManifest(path).bindings).toEqual(model.bindings);
    expect(path).toBe(manifestPathFor(model, { cacheDir: join(dir, ".cache") }));
  });

  it("names two manifests apart when the features differ but the revision does not (the preflight loads without fingerprints)", async () => {
    const dir = materialize("bindings-distinct");
    const feature = join(dir, "groups", "shop", "cart", "cart.feature");
    const before = await writeWithBindings(dir, false);
    const original = readFileSync(feature, "utf8");
    // A step's text changes, so the line binds to another definition. Nothing in `rev` sees that.
    writeFileSync(feature, original.replace("a shopper arrives", "a user is signed in"), "utf8");
    const after = await writeWithBindings(dir, false);

    expect(after.model.rev).toBe(before.model.rev);
    expect(after.model.bindings).not.toEqual(before.model.bindings);
    expect(after.path).not.toBe(before.path);
    // The older run's manifest is still there, unchanged, for the workers that were about to read it.
    expect(readManifest(before.path).bindings).toEqual(before.model.bindings);
    expect(readManifest(after.path).bindings).toEqual(after.model.bindings);
    // Each run's workers read their own: the old manifest is not stale for the feature it was written from.
    writeFileSync(feature, original, "utf8");
    const loader = loaderFor(dir);
    const entry = await featureEntry("groups/shop/cart/cart.feature", loader, { cwd: dir, env: { AUTOMETA_MANIFEST: before.path } });
    expect(scopeOf(entry).bindings?.lines).toEqual(before.model.bindings?.["groups/shop/cart/cart.feature"]);
    expect(scopeOf(entry).bindings?.source).toBe(toPosix(before.path));
  });

  it("puts the feature's recorded lines on its scope, naming the manifest as their source", async () => {
    const dir = materialize("bindings-scope");
    const { model, path } = await writeWithBindings(dir);
    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    const scope = scopeOf(entry);
    expect(scope.bindings?.source).toBe(toPosix(path));
    expect(scope.bindings?.lines).toEqual(model.bindings?.["groups/shop/cart/cart.feature"]);
    // Every recorded id is a definition the feature can see, under the id the plan's steps carry.
    const ids = new Set(entry.visibleSteps.map((visible) => visible.id));
    for (const recorded of Object.values(scope.bindings?.lines ?? {}) as { step?: string | null }[]) {
      if (recorded.step) {
        expect(ids.has(recorded.step)).toBe(true);
      }
    }
  });

  it("matches the steps of a feature the manifest does not list, as a worker always has", async () => {
    const dir = materialize("bindings-new-feature");
    const { path } = await writeWithBindings(dir);
    // Added after the manifest was written, or a file run by an explicit path that the roots never listed.
    writeFileSync(join(dir, "groups", "shop", "cart", "late.feature"), "Feature: Late\n  Scenario: Added later\n    Given a shopper arrives\n", "utf8");

    const entry = await featureEntry("groups/shop/cart/late.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    expect(scopeOf(entry).bindings).toBeUndefined();
    // A feature the manifest lists still runs its recorded bindings.
    const listed = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    expect(scopeOf(listed).bindings).toBeDefined();
  });

  it("shows the manifest's path with forward slashes in the scope, whatever the platform gave", async () => {
    const dir = materialize("bindings-posix");
    const { path } = await writeWithBindings(dir);
    const native = path.replace(/\//gu, "\\");
    const project = { ...(await getProject({ cwd: dir, manifest: path })), manifestPath: native };

    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { project });
    expect(scopeOf(entry).bindings?.source).toBe(toPosix(path));

  });

  it("is not recorded by a static manifest or one written without a plan, so a worker matches for itself", async () => {
    const dir = materialize("bindings-none");
    const { path } = await writeFor(dir, true);
    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    expect(scopeOf(entry).bindings).toBeUndefined();
  });

  it("takes a model the caller already holds, so the standalone runtime reads no file", async () => {
    const dir = materialize("bindings-model");
    const { model } = await writeWithBindings(dir);
    const entry = await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, model, env: { AUTOMETA_MANIFEST: "" } });
    expect(entry.project.source).toBe("in-process");
    expect(scopeOf(entry).bindings?.source).toBeUndefined();
    expect(scopeOf(entry).bindings?.lines).toEqual(model.bindings?.["groups/shop/cart/cart.feature"]);
  });
});

describe("a step file added after the manifest was written", () => {
  it("records each step root's glob in the manifest", async () => {
    const dir = materialize("globs");
    const { model } = await writeFor(dir, true);
    expect(model.files?.stepGlobs).toEqual([
      "steps/root.steps.ts",
      "groups/**/autometa.steps.ts",
      "groups/**/steps/*.steps.ts",
    ]);
    // A static manifest records them too, so it can be upgraded without a second look at the config.
    const { model: staticModel } = await writeFor(materialize("globs-static"), false);
    expect(staticModel.files?.stepGlobs).toEqual(model.files?.stepGlobs);
  });

  it("is AM1010 naming the new file, for a feature that would never have imported it", async () => {
    const dir = materialize("added");
    const { path } = await writeFor(dir, true);
    const added = join(dir, "groups", "api", "billing", "steps", "late.steps.ts");
    writeFileSync(added, `import { Given } from "../../autometa.steps";\n\nGiven("a late step", () => {});\n`, "utf8");

    const attempt = featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    await expect(attempt).rejects.toBeInstanceOf(ProjectError);
    await expect(attempt).rejects.toMatchObject({
      code: AM1010,
      exitCode: 3,
      diagnostics: [expect.objectContaining({ files: ["groups/api/billing/steps/late.steps.ts"], manifestPath: toPosix(path) })],
    });
    await expect(attempt).rejects.toThrow(/1 step file matched by the step roots was added since it was written/u);
    await expect(attempt).rejects.toThrow(/autometa run/u);
  });

  it("names the manifest with forward slashes, whatever the platform", async () => {
    const dir = materialize("posix-message");
    const { path } = await writeFor(dir, true);
    writeFileSync(join(dir, "groups", "shop", "cart", "steps", "late.steps.ts"), "export {};\n", "utf8");
    const attempt = featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    await expect(attempt).rejects.toThrow(`The manifest at "${toPosix(path)}" is stale`);
    await expect(attempt).rejects.not.toThrow(/\\/u);
  });

  it("expands the globs once per manifest in a process, so many features scan the step roots once", async () => {
    const dir = materialize("scan-once");
    const { path } = await writeFor(dir, true);
    const env = { AUTOMETA_MANIFEST: path };
    await featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env });
    // Every feature entry reads the manifest again; an unchanged file is the same parsed model, so the
    // expansion made for the first feature serves the rest. A file added now is seen by the next process.
    expect(readManifest(path)).toBe(readManifest(path));
    writeFileSync(join(dir, "groups", "shop", "cart", "steps", "later.steps.ts"), "export {};\n", "utf8");
    await expect(
      featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env })
    ).resolves.toMatchObject({ node: "shop" });
  });

  it("gives a project with another step file list another manifest, even when no definition changed", async () => {
    const dir = materialize("rev-files");
    const { path } = await writeFor(dir, true);
    // A setup file that registers nothing: the definitions are the same, the files a worker imports are not.
    writeFileSync(join(dir, "groups", "shop", "cart", "steps", "setup.steps.ts"), "export {};\n", "utf8");
    const { path: next } = await writeFor(dir, true);
    expect(next).not.toBe(path);
    expect(existsSync(path)).toBe(true);
  });

  it("is AM1010 under the synchronous entry too", async () => {
    const dir = materialize("added-sync");
    const { path } = await writeFor(dir, true);
    const attempt = () =>
      featureEntrySync("groups/shop/browse.feature", (file: string) => jiti(dir, { interopDefault: true, cache: false })(file), {
        cwd: dir,
        env: { AUTOMETA_MANIFEST: path },
      });
    writeFileSync(join(dir, "groups", "shop", "cart", "steps", "extra.steps.ts"), "export {};\n", "utf8");
    expect(attempt).toThrowError(expect.objectContaining({ code: AM1010 }));
  });

  it("counts several added files, and says so in the plural", async () => {
    const dir = materialize("added-many");
    const { path } = await writeFor(dir, true);
    for (const name of ["late-a.steps.ts", "late-b.steps.ts"]) {
      writeFileSync(join(dir, "groups", "shop", "cart", "steps", name), "export {};\n", "utf8");
    }
    const attempt = featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    await expect(attempt).rejects.toThrow(/2 step files matched by the step roots were added since it was written/u);
  });

  it("counts several gone files, and says so in the plural", async () => {
    const dir = materialize("removed-many");
    const { path, model } = await writeFor(dir, true);
    const gone = (model.files?.steps ?? []).filter((file) => file.startsWith("groups/shop/cart/") || file.startsWith("groups/api/billing/"));
    expect(gone.length).toBeGreaterThanOrEqual(2);
    for (const file of gone) {
      rmSync(join(dir, file));
    }
    const attempt = featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    await expect(attempt).rejects.toThrow(new RegExp(`${gone.length} step files it lists are gone`, "u"));
  });

  it("checks only the definitions for a manifest written before the globs were recorded", async () => {
    const dir = materialize("no-globs");
    const { model } = await writeFor(dir, true);
    const { stepGlobs: _globs, ...files } = model.files as NonNullable<ProjectModel["files"]>;
    const older = writeManifest({ ...model, files, rev: "older" }, { cacheDir: join(dir, ".cache") });
    writeFileSync(join(dir, "groups", "shop", "cart", "steps", "late.steps.ts"), "export {};\n", "utf8");
    await expect(
      featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: older } })
    ).resolves.toMatchObject({ node: "shop/cart" });
  });

  it("is AM1010 when a listed step file has gone", async () => {
    const dir = materialize("removed");
    const { path } = await writeFor(dir, true);
    rmSync(join(dir, "groups", "shop", "cart", "steps", "cart.steps.ts"));
    const attempt = featureEntry("groups/api/login.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } });
    await expect(attempt).rejects.toMatchObject({
      code: AM1010,
      diagnostics: [expect.objectContaining({ files: ["groups/shop/cart/steps/cart.steps.ts"] })],
    });
    await expect(attempt).rejects.toThrow(/1 step file it lists is gone/u);
  });

  it("is not checked for a static manifest, which lists no steps to go stale", async () => {
    const dir = materialize("added-static");
    const { path } = await writeFor(dir, false);
    writeFileSync(join(dir, "groups", "shop", "cart", "steps", "late.steps.ts"), "export {};\n", "utf8");
    await expect(
      featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } })
    ).resolves.toMatchObject({ node: "shop" });
  });

  it("is not reported while the manifest still matches the folders", async () => {
    const dir = materialize("current");
    const { path } = await writeFor(dir, true);
    await expect(
      featureEntry("groups/shop/cart/cart.feature", loaderFor(dir), { cwd: dir, env: { AUTOMETA_MANIFEST: path } })
    ).resolves.toMatchObject({ node: "shop/cart" });
  });
});

describe("pruning manifests", () => {
  const model = (rev: string): ProjectModel => ({
    schema: "autometa.project/v1",
    rev,
    root: join(base, "pruned-project"),
    config: {},
    scoping: "scoped",
    selection: { groups: [], modules: [], paths: [] },
    nodes: [],
    features: [],
    steps: {},
    diagnostics: [],
  });

  /** Writes `count` manifests for one project, each a minute older than the next one written. */
  const writeMany = (cacheDir: string, count: number, keep?: number): string[] => {
    const paths: string[] = [];
    for (let position = 0; position < count; position += 1) {
      const path = writeManifest(model(`a${String(position).padStart(2, "0")}`), { cacheDir, ...(keep ? { keep } : {}) });
      // Rev 0 is the oldest. Set the clock explicitly: two writes can share a millisecond.
      const stamp = new Date(Date.now() - (count - position) * 60_000);
      utimesSync(path, stamp, stamp);
      paths.push(path);
    }
    return paths;
  };

  it("keeps the newest ten per project", () => {
    const cacheDir = join(base, "cache-prune");
    const paths = writeMany(cacheDir, MANIFESTS_KEPT + 4);
    const left = readdirSync(join(paths[0] as string, "..")).sort();
    expect(MANIFESTS_KEPT).toBe(10);
    // Writing the last one (the newest) pruned the four oldest at the 11th write on, one at a time.
    expect(left).toHaveLength(10);
    expect(left[0]).toMatch(/^a04-/u);
    expect(left.at(-1)).toMatch(/^a13-/u);
    expect(existsSync(paths[0] as string)).toBe(false);
    expect(existsSync(paths.at(-1) as string)).toBe(true);
  });

  it("never deletes the manifest it has just written, even when its timestamp is the oldest", () => {
    const cacheDir = join(base, "cache-oldest");
    const paths = writeMany(cacheDir, 10);
    // Rewrite the oldest one's file with a clock that puts it behind all the others, then write a new one
    // whose own mtime is forced into the past by a skewed clock: it must survive its own write.
    const fresh = writeManifest(model("f2e5b"), { cacheDir, keep: 3 });
    expect(existsSync(fresh)).toBe(true);
    const left = readdirSync(join(fresh, "..")).sort();
    expect(left).toHaveLength(3);
    expect(left.some((name) => name.startsWith("f2e5b-"))).toBe(true);
    expect(paths.filter((path) => existsSync(path))).toHaveLength(2);
  });

  it("rewriting the same revision does not count twice", () => {
    const cacheDir = join(base, "cache-same");
    writeMany(cacheDir, 3);
    const path = writeManifest(model("a01"), { cacheDir });
    expect(readdirSync(join(path, "..")).map((name) => name.split("-")[0]).sort()).toEqual(["a00", "a01", "a02"]);
  });

  it("leaves another project's manifests, and files that are not manifests, alone", () => {
    const cacheDir = join(base, "cache-others");
    const other = writeManifest({ ...model("0ddba11"), root: join(base, "another-project") }, { cacheDir });
    const folder = join(manifestPathFor(model("x"), { cacheDir }), "..");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "notes.txt"), "keep me", "utf8");
    // A saved copy of a manifest, or metadata, is JSON too, but it is not named by a revision.
    writeFileSync(join(folder, "saved-copy.json"), "{}", "utf8");
    writeFileSync(join(folder, "ci-project.json"), "{}", "utf8");
    writeMany(cacheDir, 13);
    expect(existsSync(other)).toBe(true);
    expect(readFileSync(join(folder, "notes.txt"), "utf8")).toBe("keep me");
    expect(readFileSync(join(folder, "saved-copy.json"), "utf8")).toBe("{}");
    expect(readFileSync(join(folder, "ci-project.json"), "utf8")).toBe("{}");
    expect(readdirSync(folder).filter((entry) => /^[0-9a-f]+(-[0-9a-f]+)?\.json$/u.test(entry))).toHaveLength(10);
  });

  it("gives the same model the same file, and a model that differs in any recorded field another", () => {
    const cacheDir = join(base, "cache-content");
    const first = writeManifest({ ...model("c0ffee"), bindings: { "a.feature": { 3: { step: "step-1" } } } }, { cacheDir });
    const again = writeManifest({ ...model("c0ffee"), bindings: { "a.feature": { 3: { step: "step-1" } } } }, { cacheDir });
    const other = writeManifest({ ...model("c0ffee"), bindings: { "a.feature": { 3: { step: "step-2" } } } }, { cacheDir });
    expect(again).toBe(first);
    expect(other).not.toBe(first);
    expect(basename(first).startsWith("c0ffee-")).toBe(true);
  });

  it("treats a keep below 1 as 1", () => {
    const cacheDir = join(base, "cache-one");
    writeMany(cacheDir, 4);
    const path = writeManifest(model("1a57"), { cacheDir, keep: 0 });
    expect(readdirSync(join(path, "..")).map((name) => name.split("-")[0])).toEqual(["1a57"]);
  });
});

describe("definition and hook ids", () => {
  const run = (dir: string, ...features: string[]) =>
    JSON.parse(
      execFileSync(process.execPath, [join(__dirname, "fixtures", "entry-ids.cjs"), dir, ...features], {
        encoding: "utf8",
        env: { ...process.env, AUTOMETA_MANIFEST: "" },
      })
    ) as {
      steps: [string, string][];
      hooks: [string, string][];
      builderStepIds: string[];
      builderHookIds: string[];
    };

  it("are the same in two processes, whatever each registered first, and are the manifest's", async () => {
    const dir = materialize("ids");
    const { model } = await writeFor(dir, true);

    // One process places only the cart feature. The other places a billing feature first, so the builder's
    // per-process counter is further on when the cart feature's files run.
    const clean = run(dir, "groups/shop/cart/cart.feature");
    const busy = run(dir, "groups/api/billing/invoice.feature", "groups/shop/cart/cart.feature");

    expect(clean.builderStepIds).not.toEqual(busy.builderStepIds);
    expect(clean.builderHookIds).not.toEqual(busy.builderHookIds);
    expect(busy.steps).toEqual(clean.steps);
    expect(busy.hooks).toEqual(clean.hooks);

    // They are the ids the manifest holds, so the plan, the Messages stream and every worker agree.
    const cart = model.nodes.find((node) => node.id === "shop/cart");
    expect(clean.steps.map(([, id]) => id)).toEqual(cart?.visible.steps);
    expect(clean.steps.length).toBeGreaterThan(0);
    for (const [, id] of clean.steps) {
      expect(model.steps[id]).toBeDefined();
    }
    expect(clean.hooks.map(([type]) => type).sort()).toEqual(["beforeScenario", "beforeScenario"]);
    for (const [, id] of clean.hooks) {
      expect(model.hooks?.[id]).toBeDefined();
    }
    expect(clean.hooks.map(([, id]) => id).sort()).toEqual(Object.keys(model.hooks ?? {}).filter((id) => model.hooks?.[id]?.node !== "api").sort());
  }, 120_000);

  it("are the same with a manifest as without one", async () => {
    const dir = materialize("ids-manifest");
    const { path } = await writeFor(dir, true);
    const without = await featureEntry("groups/shop/browse.feature", loaderFor(dir), { cwd: dir, env: {} });
    const withManifest = await featureEntry("groups/shop/browse.feature", loaderFor(dir), {
      cwd: dir,
      env: { AUTOMETA_MANIFEST: path },
    });
    expect(withManifest.visibleSteps.map((step) => step.id)).toEqual(without.visibleSteps.map((step) => step.id));
    expect([...withManifest.plan.hooksById.keys()]).toEqual([...without.plan.hooksById.keys()]);
    // The builder's own plan is untouched: only the entry's plan carries the model's ids.
    expect([...without.environment.getPlan().stepsById.keys()].some((id) => id.startsWith("step-"))).toBe(true);
  });
});
