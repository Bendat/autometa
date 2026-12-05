import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

import jiti from "jiti";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadProject, resolveLoadedProject } from "../load";
import { planProject } from "../pure";
import { checkModel, checkPlan, conformanceProjects, materializeProject, summarizeModel } from "../testing";

import { linkWorkspacePackages } from "./workspace-links";

/** The kit's model-level check: `resolveProject` on every project must equal what the project states. */
const scratch = resolve(__dirname, "..", "..", ".conformance");
let base: string;

beforeAll(() => {
  mkdirSync(scratch, { recursive: true });
  linkWorkspacePackages(scratch);
  base = mkdtempSync(join(scratch, "model-"));
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const envOf = (extra: Readonly<Record<string, string>> | undefined): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.AUTOMETA_ENVIRONMENT;
  return { ...env, ...extra };
};

describe.each(conformanceProjects.map((project) => [project.name, project] as const))("%s", (_name, project) => {
  const directory = (): string => materializeProject(project, join(base, ...project.name.split("/")));

  it("resolves to the placements the project states, from a static load", async () => {
    const loaded = await loadProject({ cwd: directory(), env: envOf(project.env), definitions: false });
    const model = resolveLoadedProject(loaded);
    expect(checkModel(project, model)).toEqual([]);
    expect(model.definitions).toBe(false);
  });

  it("resolves to the placements and the visible steps the project states, with definitions", async () => {
    const dir = directory();
    const loader = jiti(dir, { interopDefault: true });
    const loaded = await loadProject({
      cwd: dir,
      env: envOf(project.env),
      definitions: true,
      importFile: (file) => loader(file),
    });
    const model = resolveLoadedProject(loaded);
    expect(checkModel(project, model)).toEqual([]);
    expect(model.definitions).toBe(true);
    // The model is data: it survives a JSON round trip unchanged.
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
    expect(summarizeModel(model).diagnostics).toEqual([...(project.expect.model.diagnostics ?? [])].sort());
  });

  it("plans to what the project states, with the live table and without it", async () => {
    const dir = directory();
    const loader = jiti(dir, { interopDefault: true });
    const loaded = await loadProject({
      cwd: dir,
      env: envOf(project.env),
      definitions: true,
      importFile: (file) => loader(file),
    });
    const model = resolveLoadedProject(loaded);
    // Every kit project uses only the standard parameter types, so the approximate plan agrees with the exact one.
    expect(checkPlan(project, model, planProject(model, { live: loaded.live }))).toEqual([]);
    expect(checkPlan(project, model, planProject(model))).toEqual([]);
  });
});
